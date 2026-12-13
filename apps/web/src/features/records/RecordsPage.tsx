import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { CARD_STATES, SlotStartSchema } from '@english-coach/contracts';
import type { AppError, CardState, CheckinRecord, PlanDate } from '@english-coach/contracts';
import { addDays, dayAllOpened, daysBetween, streakDays, toTaipeiPlanDate } from '@english-coach/domain';
import { useApi } from '../../api';
import type { ApiClient } from '../../api';
import { HalfIcon } from '../../ui/icons';
import { LoadError, SkelLine } from '../../ui/LoadState';
import { compareMonth, latestUnfinishedDay, monthOf, monthRange, shiftMonth } from './calendar';
import type { MonthRef } from './calendar';
import { DayDetail } from './DayDetail';
import type { DetailEntry } from './DayDetail';
import { FAILED, LOADING_HIDDEN, MASTERED, NAV_LABEL, PAGE_TITLE, STATES_LABEL, STATE_NAMES, STREAK, SUBNAV, DETAIL, statesTotal } from './labels';
import { MonthCalendar } from './MonthCalendar';
import type { CalendarBody } from './MonthCalendar';
import styles from './RecordsPage.module.css';

const DEFAULT_SLOT_START = SlotStartSchema.parse({});
/** 為了 streak 從今天往回，一次讀這麼多天（和首頁同一套分段讀法，避開 PostgREST 的筆數上限）。 */
const STREAK_SEGMENT_DAYS = 60;
const MAX_SEGMENTS = 100;
/** M2 量尺：0～60，刻度 15（第 4 週）、60（第 12 週）。 */
const M2_MAX = 60;
const M2_TICKS = [
  { value: 15, week: '第 4 週' },
  { value: 60, week: '第 12 週' },
] as const;
const NOT_OPEN_ID = 'records-not-open';

type Loaded<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: AppError };
type Source<T> = { readonly kind: 'loading' } | { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'error'; readonly error: AppError };

/** 一個來源：載入、失敗、重讀（只重讀這個來源）。 */
function useSource<T>(load: () => Promise<Loaded<T>>): { readonly state: Source<T>; readonly retry: () => void } {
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

type EventsBase = {
  readonly streak: number;
  readonly firstDay: PlanDate | null;
  readonly entries: readonly DetailEntry[];
  readonly eveningStart: string;
};

const eventsOf = (events: readonly CheckinRecord[], date: PlanDate): readonly CheckinRecord[] => events.filter((e) => e.planDate === date);

/** 從今天往回以 60 天為一段讀，遇到不算數的一天就停。 */
async function loadEvents(client: ApiClient, today: PlanDate): Promise<Loaded<{ readonly events: readonly CheckinRecord[]; readonly streak: number }>> {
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
    if (streakDays(events, today) < (todayCounts ? covered : covered - 1)) break;
    const next = addDays(from.value, -1);
    if (!next.ok) break;
    to = next.value;
  }
  return { ok: true, value: { events, streak: streakDays(events, today) } };
}

async function noonCountOf(client: ApiClient, date: PlanDate): Promise<number | null> {
  const r = await client.noonCardCounts(date, date);
  return r.ok ? (r.value.get(date) ?? null) : null;
}

/** 打卡事件這個來源：第一天、連續天數、當天明細兩張（含晚上開始時間）。 */
async function loadEventsBase(client: ApiClient, today: PlanDate): Promise<Loaded<EventsBase>> {
  const first = await client.firstCheckinDate();
  if (!first.ok) return { ok: false, error: first.error };
  const loaded = await loadEvents(client, today);
  if (!loaded.ok) return loaded;
  const settings = await client.getSettings();
  const eveningStart = settings.ok ? settings.value.slotStart.evening : DEFAULT_SLOT_START.evening;
  const days: { readonly date: PlanDate; readonly isToday: boolean }[] = [{ date: today, isToday: true }];
  const latest = latestUnfinishedDay(today, first.value, loaded.value.events);
  if (latest !== null) days.push({ date: latest, isToday: false });
  const entries: DetailEntry[] = [];
  for (const day of days) {
    entries.push({ date: day.date, isToday: day.isToday, events: eventsOf(loaded.value.events, day.date), noonCount: await noonCountOf(client, day.date) });
  }
  return { ok: true, value: { streak: loaded.value.streak, firstDay: first.value, entries, eveningStart } };
}

type MonthData = { readonly events: readonly CheckinRecord[]; readonly noonCounts: ReadonlyMap<PlanDate, number> };

async function loadMonth(client: ApiClient, month: MonthRef): Promise<Loaded<MonthData>> {
  const range = monthRange(month);
  if (range === null) return { ok: false, error: { kind: 'internal', message: 'invalid month' } };
  const rows = await client.listCheckinsBetween(range.from, range.to);
  if (!rows.ok) return { ok: false, error: rows.error };
  const counts = await client.noonCardCounts(range.from, range.to);
  return { ok: true, value: { events: rows.value, noonCounts: counts.ok ? counts.value : new Map() } };
}

const SHAPE_PROPS = { width: 20, height: 20, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false } as const;

function StateShape({ state }: { readonly state: CardState }) {
  switch (state) {
    case 'collected':
      return (
        <svg {...SHAPE_PROPS} fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="8" />
        </svg>
      );
    case 'learning':
      return <HalfIcon />;
    case 'reviewing':
      return (
        <svg {...SHAPE_PROPS} fill="currentColor" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="8" />
        </svg>
      );
    case 'mastered':
      return (
        <svg {...SHAPE_PROPS} className={styles['gold']} fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          <path d="M12 3l9 9-9 9-9-9z" />
        </svg>
      );
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

function MasteredBody({ count }: { readonly count: number }) {
  const hit = M2_TICKS.map((t) => `${String(t.value)} 個（${t.week}）${count >= t.value ? '已達成' : '還沒到'}`).join('、');
  const fill = Math.min(count, M2_MAX) / M2_MAX;
  return (
    <>
      <p className={styles['value']}>
        <span className={styles['numDisplay']}>{count}</span>
        <span className={styles['unit']}>{MASTERED.unit}</span>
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

function Card({ labelledBy, children }: { readonly labelledBy: string; readonly children: ReactNode }) {
  return (
    <section className={styles['card']} aria-labelledby={labelledBy}>
      {children}
    </section>
  );
}

function SubNav() {
  return (
    <>
      <nav aria-label={NAV_LABEL} className={styles['subnav']}>
        <ul className={styles['subnavList']}>
          <li>
            <Link to="/records" className={[styles['subnavItem'], styles['subnavCurrent']].join(' ')} aria-current="page">
              {SUBNAV.dashboard}
            </Link>
          </li>
          {[SUBNAV.growth, SUBNAV.log].map((name) => (
            <li key={name}>
              <button type="button" className={[styles['subnavItem'], styles['subnavDisabled']].join(' ')} aria-disabled="true" aria-describedby={NOT_OPEN_ID}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <rect x="5" y="11" width="14" height="9" rx="2" />
                  <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                </svg>
                {name}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <p id={NOT_OPEN_ID} className={styles['notOpen']}>
        {SUBNAV.notOpen}
      </p>
    </>
  );
}

function Dashboard({ today }: { readonly today: PlanDate }) {
  const { client } = useApi();
  const loadCards = useCallback(async (): Promise<Loaded<Readonly<Record<CardState, number>>>> => {
    const r = await client.countCardsByState();
    return r.ok ? { ok: true, value: r.value } : { ok: false, error: r.error };
  }, [client]);
  const loadBase = useCallback(() => loadEventsBase(client, today), [client, today]);
  const cards = useSource(loadCards);
  const base = useSource(loadBase);

  const thisMonth = useMemo(() => monthOf(today), [today]);
  const [month, setMonth] = useState<MonthRef>(thisMonth);
  const loadMonthFor = useCallback(() => loadMonth(client, month), [client, month]);
  const monthSource = useSource(loadMonthFor);
  // 打卡事件整份重讀時，這個月也跟著重讀。
  const { retry: retryBase } = base;
  const { retry: retryMonth } = monthSource;
  const retryEvents = useCallback(() => {
    retryBase();
    retryMonth();
  }, [retryBase, retryMonth]);

  const firstDay = base.state.kind === 'ok' ? base.state.value.firstDay : null;
  const earliest = firstDay === null ? thisMonth : monthOf(firstDay);
  const canPrev = base.state.kind === 'ok' && compareMonth(month, earliest) > 0;
  const canNext = compareMonth(month, thisMonth) < 0;

  const busy = cards.state.kind === 'loading' || base.state.kind === 'loading';
  const counts = cards.state.kind === 'ok' ? cards.state.value : null;
  const total = counts === null ? 0 : CARD_STATES.reduce((sum, s) => sum + counts[s], 0);

  const calendarBody: CalendarBody =
    base.state.kind === 'error'
      ? { kind: 'error', title: FAILED.eventsTitle, note: FAILED.eventsNote, onRetry: retryEvents }
      : base.state.kind === 'loading' || monthSource.state.kind === 'loading'
        ? { kind: 'loading' }
        : monthSource.state.kind === 'error'
          ? { kind: 'error', title: FAILED.monthTitle, note: null, onRetry: retryMonth }
          : { kind: 'ok', events: monthSource.state.value.events, noonCounts: monthSource.state.value.noonCounts };

  return (
    <main className={styles['main']} aria-busy={busy}>
      {busy ? <span className={styles['hidden']}>{LOADING_HIDDEN}</span> : null}
      <h1 className={styles['title']}>{PAGE_TITLE}</h1>
      <SubNav />
      <div className={styles['grid']}>
        <div className={styles['left']}>
          <Card labelledBy="records-mastered-title">
            <h2 id="records-mastered-title" className={styles['cardTitle']}>
              {MASTERED.label}
            </h2>
            {cards.state.kind === 'ok' ? (
              <MasteredBody count={cards.state.value.mastered} />
            ) : cards.state.kind === 'error' ? (
              <LoadError title={FAILED.cardsTitle} note={null} onRetry={cards.retry} />
            ) : (
              <>
                <span className={styles['skelMastered']} aria-hidden="true" />
                <SkelLine />
              </>
            )}
          </Card>
          <Card labelledBy="records-streak-title">
            <h2 id="records-streak-title" className={styles['cardTitle']}>
              {STREAK.label}
            </h2>
            {base.state.kind === 'ok' ? (
              <>
                <p className={styles['value']}>
                  <span className={styles['numStreak']}>{base.state.value.streak}</span>
                  <span className={styles['unit']}>{STREAK.unit}</span>
                </p>
                <p className={styles['note']}>{STREAK.note}</p>
              </>
            ) : base.state.kind === 'error' ? (
              <>
                <p className={styles['value']}>
                  <span className={styles['numStreak']} aria-hidden="true">
                    {STREAK.missing}
                  </span>
                  <span className={styles['hidden']}>{STREAK.missingSpoken}</span>
                </p>
                <p className={styles['note']}>{FAILED.streakNote}</p>
              </>
            ) : (
              <>
                <span className={styles['skelStreak']} aria-hidden="true" />
                <SkelLine />
              </>
            )}
          </Card>
          <Card labelledBy="records-states-title">
            <div className={styles['statesHead']}>
              <h2 id="records-states-title" className={styles['cardTitle']}>
                {STATES_LABEL}
              </h2>
              {cards.state.kind === 'ok' ? <span className={styles['total']}>{statesTotal(total)}</span> : null}
            </div>
            {cards.state.kind === 'error' ? (
              <p className={styles['note']}>
                <span className={styles['numStreak']} aria-hidden="true">
                  {STREAK.missing}
                </span>
                <span className={styles['hidden']}>{STREAK.missingSpoken}</span> {FAILED.statesNote}
              </p>
            ) : (
              <ul className={styles['states']}>
                {CARD_STATES.map((state) => (
                  <li key={state} className={styles['stateCell']}>
                    <span className={styles['stateName']}>
                      <StateShape state={state} />
                      {STATE_NAMES[state]}
                    </span>
                    {cards.state.kind === 'ok' ? <span className={styles['stateCount']}>{cards.state.value[state]}</span> : <span className={styles['skelCount']} aria-hidden="true" />}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className={styles['mid']}>
          <MonthCalendar
            month={month}
            today={today}
            firstDay={firstDay}
            body={calendarBody}
            canPrev={canPrev}
            canNext={canNext}
            onPrev={() => {
              setMonth((m) => shiftMonth(m, -1));
            }}
            onNext={() => {
              setMonth((m) => shiftMonth(m, 1));
            }}
          />
        </div>
        <div className={styles['right']}>
          {base.state.kind === 'ok' ? (
            <DayDetail entries={base.state.value.entries} eveningStart={base.state.value.eveningStart} notOpenId={NOT_OPEN_ID} />
          ) : (
            <Card labelledBy="records-detail-title">
              <h2 id="records-detail-title" className={styles['cardTitle']}>
                {DETAIL.title}
              </h2>
              {base.state.kind === 'error' ? (
                <p className={styles['note']}>{FAILED.detailNote}</p>
              ) : (
                <>
                  <SkelLine />
                  <SkelLine />
                  <SkelLine />
                </>
              )}
            </Card>
          )}
        </div>
      </div>
    </main>
  );
}

export function RecordsPage() {
  const today = useMemo(() => {
    const r = toTaipeiPlanDate(new Date());
    return r.ok ? r.value : null;
  }, []);
  return <div className={styles['page']}>{today === null ? null : <Dashboard today={today} />}</div>;
}
