import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { AppError, CheckinRecord, PlanDate } from '@english-coach/contracts';
import { addDays, dayAllOpened, daysBetween, streakDays } from '@english-coach/domain';
import { useApi } from '../../api';
import type { ApiClient } from '../../api';
import { LoadError, SkelLine, SkelValue } from '../../ui/LoadState';
import styles from './StatsRail.module.css';

/** 畫面文字（`home.md` §6、DESIGN §8）。 */
export const STATS_TEXT = {
  streakLabel: '連續',
  masteredLabel: 'Mastered 語塊',
  loadingHidden: '正在載入連續天數和 Mastered。',
  bothFailedTitle: '連續天數和 Mastered 沒有載入',
  streakFailedTitle: '連續天數沒有載入',
  masteredFailedTitle: 'Mastered 沒有載入',
  onlineNote: '今天的練習照常可以做。',
  offlineNote: '連上網路後再按「重新載入」。',
} as const;

/** M2 量尺：0～60，刻度 15（第 4 週）、60（第 12 週）（PRD §3 M2、DESIGN §8）。 */
export const M2_MAX = 60;
export const M2_TICKS = [
  { value: 15, week: '第 4 週' },
  { value: 60, week: '第 12 週' },
] as const;
/** 首頁為了 streak 從今天往回，一次讀這麼多天（TechLead 決定 3：避開 PostgREST 的筆數上限）。 */
export const STREAK_SEGMENT_DAYS = 60;
const MAX_SEGMENTS = 100;
const BAR_DAYS = 7;

type Source<T> = { readonly kind: 'loading' } | { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'error'; readonly error: AppError };
type StreakValue = {
  readonly days: number;
  /** 最近 7 個台北日（舊→新，最後一個是今天）算不算數。 */
  readonly bar: readonly { readonly date: PlanDate; readonly counted: boolean }[];
};
type Loaded<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: AppError };

function eventsOf(events: readonly CheckinRecord[], date: PlanDate): readonly CheckinRecord[] {
  return events.filter((e) => e.planDate === date);
}

/** 從今天往回以 60 天為一段讀，遇到不算數的一天就停。 */
async function loadStreak(client: ApiClient, today: PlanDate): Promise<Loaded<StreakValue>> {
  let events: readonly CheckinRecord[] = [];
  let to = today;
  for (let segment = 0; segment < MAX_SEGMENTS; segment += 1) {
    const from = addDays(to, -(STREAK_SEGMENT_DAYS - 1));
    if (!from.ok) break;
    const rows = await client.listCheckinsBetween(from.value, to);
    if (!rows.ok) return { ok: false, error: rows.error };
    events = [...events, ...rows.value];
    const covered = daysBetween(from.value, today) + 1;
    const todayCounts = dayAllOpened(eventsOf(events, today));
    const reachedStart = streakDays(events, today) >= (todayCounts ? covered : covered - 1);
    if (!reachedStart) break;
    const next = addDays(from.value, -1);
    if (!next.ok) break;
    to = next.value;
  }
  const bar: { date: PlanDate; counted: boolean }[] = [];
  for (let back = BAR_DAYS - 1; back >= 0; back -= 1) {
    const day = addDays(today, -back);
    if (day.ok) bar.push({ date: day.value, counted: dayAllOpened(eventsOf(events, day.value)) });
  }
  return { ok: true, value: { days: streakDays(events, today), bar } };
}

/** 網路狀態：訂閱 `online`／`offline`，失敗列顯示中也會即時換句。 */
function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/** 一個來源：載入、失敗、重讀（只重讀這個來源）。 */
function useSource<T>(load: () => Promise<Loaded<T>>): {
  readonly state: Source<T>;
  readonly retry: () => void;
} {
  const [state, setState] = useState<Source<T>>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setState({ kind: 'loading' });
    let cancelled = false;
    void load().then((r) => {
      if (!cancelled) setState(r.ok ? { kind: 'ok', value: r.value } : { kind: 'error', error: r.error });
    });
    return () => {
      cancelled = true;
    };
  }, [load, attempt]);
  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);
  return { state, retry };
}

function StreakCell({ value }: { readonly value: StreakValue }) {
  const filled = value.bar.filter((d) => d.counted).length;
  return (
    <>
      <p className={styles['value']}>
        <span className={styles['num']}>{value.days}</span>
        <span className={styles['unit']}>天</span>
      </p>
      <div className={styles['spark']} role="img" aria-label={`連續 ${String(value.days)} 天；最近 7 天有 ${String(filled)} 天三段都打開`}>
        {value.bar.map((d, i) => (
          <span
            key={d.date}
            className={[styles['bar'], d.counted ? styles['barOn'] : '', i === BAR_DAYS - 1 ? styles['barToday'] : ''].join(' ')}
          />
        ))}
      </div>
    </>
  );
}

function MasteredCell({ count }: { readonly count: number }) {
  const hit = M2_TICKS.map((t) => `${String(t.value)} 個（${t.week}）${count >= t.value ? '已達成' : '還沒到'}`).join('、');
  const fill = Math.min(count, M2_MAX) / M2_MAX;
  return (
    <>
      <p className={styles['value']}>
        <span className={styles['num']}>{count}</span>
        <span className={styles['unit']}>個</span>
      </p>
      <div className={styles['m2']} role="img" aria-label={`Mastered ${String(count)} 個；M2 刻度：${hit}`}>
        <span className={styles['m2Fill']} style={{ width: `${String(Math.round(fill * 100))}%` }} />
        {M2_TICKS.map((t) => (
          <span
            key={t.value}
            className={[styles['tick'], count >= t.value ? styles['tickHit'] : ''].join(' ')}
            style={{ left: `${String(Math.round((t.value / M2_MAX) * 100))}%` }}
            data-tick={t.value}
          />
        ))}
      </div>
      <p className={styles['scale']} aria-hidden="true">
        <span>0</span>
        {M2_TICKS.map((t) => (
          <span key={t.value}>
            {t.value}
            <span className={styles['week']}> {t.week}</span>
          </span>
        ))}
      </p>
    </>
  );
}

/** 首頁統計兩格：連續（streak＋7 天長條）與 Mastered（個數＋M2 量尺）；各自載入、各自失敗（`home.md` §6）。 */
export function StatsRail({ planDate }: { readonly planDate: PlanDate | null }) {
  const { client } = useApi();
  const loadStreakFor = useCallback(
    (): Promise<Loaded<StreakValue>> =>
      planDate === null ? Promise.resolve({ ok: false, error: { kind: 'internal', message: 'no plan date' } }) : loadStreak(client, planDate),
    [client, planDate],
  );
  const loadMastered = useCallback(async (): Promise<Loaded<number>> => {
    const r = await client.countCardsByState();
    return r.ok ? { ok: true, value: r.value.mastered } : { ok: false, error: r.error };
  }, [client]);
  const streak = useSource(loadStreakFor);
  const mastered = useSource(loadMastered);
  const retryBoth = useCallback(() => {
    streak.retry();
    mastered.retry();
  }, [streak, mastered]);

  const online = useSyncExternalStore(subscribeOnline, () => window.navigator.onLine);
  const note = online ? STATS_TEXT.onlineNote : STATS_TEXT.offlineNote;
  const busy = streak.state.kind === 'loading' || mastered.state.kind === 'loading';

  if (streak.state.kind === 'error' && mastered.state.kind === 'error') {
    return (
      <section className={[styles['rail'], styles['railSingle']].join(' ')} aria-label="連續與 Mastered">
        <LoadError title={STATS_TEXT.bothFailedTitle} note={note} onRetry={retryBoth} />
      </section>
    );
  }

  return (
    <section className={styles['rail']} aria-label="連續與 Mastered" aria-busy={busy}>
      {busy ? <span className={styles['hidden']}>{STATS_TEXT.loadingHidden}</span> : null}
      <div className={styles['cell']}>
        <h2 className={styles['label']}>{STATS_TEXT.streakLabel}</h2>
        {streak.state.kind === 'ok' ? (
          <StreakCell value={streak.state.value} />
        ) : streak.state.kind === 'error' ? (
          <LoadError title={STATS_TEXT.streakFailedTitle} note={online ? null : STATS_TEXT.offlineNote} onRetry={streak.retry} />
        ) : (
          <>
            <SkelValue />
            <SkelLine />
          </>
        )}
      </div>
      <div className={styles['cell']}>
        <h2 className={styles['label']}>{STATS_TEXT.masteredLabel}</h2>
        {mastered.state.kind === 'ok' ? (
          <MasteredCell count={mastered.state.value} />
        ) : mastered.state.kind === 'error' ? (
          <LoadError title={STATS_TEXT.masteredFailedTitle} note={online ? null : STATS_TEXT.offlineNote} onRetry={mastered.retry} />
        ) : (
          <>
            <SkelValue />
            <SkelLine />
          </>
        )}
      </div>
    </section>
  );
}
