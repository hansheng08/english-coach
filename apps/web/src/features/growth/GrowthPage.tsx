import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { AppError, WeeklyMetric } from '@english-coach/contracts';
import { useApi } from '../../api';
import { LoadError, SkelLine } from '../../ui/LoadState';
import { LineChart, EMPTY_CELL } from './LineChart';
import type { TableColumn } from './LineChart';
import { niceMax } from './chart';
import styles from './Growth.module.css';

const DESKTOP_QUERY = '(min-width: 900px)';
const M2_TARGETS = [
  { value: 15, week: 4 },
  { value: 60, week: 12 },
] as const;
const M4_TARGET_PERCENT = 60;

type Load =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly rows: readonly WeeklyMetric[] }
  | { readonly kind: 'error'; readonly error: AppError };

/** 電腦（≥ 900px）與手機各用一個 viewBox；測試環境沒有 `matchMedia` 時當成手機。 */
function useWide(): boolean {
  const read = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia(DESKTOP_QUERY).matches;
  const [wide, setWide] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(DESKTOP_QUERY);
    const onChange = (): void => {
      setWide(query.matches);
    };
    onChange();
    query.addEventListener('change', onChange);
    return () => {
      query.removeEventListener('change', onChange);
    };
  }, []);
  return wide;
}

/** 次數：整數或一位小數。 */
const count = (n: number): string => String(Number(n.toFixed(1)));
/** 百分比不進位（10／16 = 62.5% 寫 62%，同 growth.md 的假資料）。 */
const percent = (rate: number): string => `${String(Math.floor(rate * 100 + 1e-9))}%`;
const orEmpty = (n: number | null, fmt: (v: number) => string): string => (n === null ? EMPTY_CELL : fmt(n));

function RecordsNav() {
  return (
    <nav aria-label="紀錄" className={styles['subnav']}>
      <ul className={styles['subnavList']}>
        <li>
          <Link to="/records" className={styles['subnavItem']}>
            儀表板
          </Link>
        </li>
        <li>
          <Link to="/records/growth" className={[styles['subnavItem'], styles['subnavCurrent']].join(' ')} aria-current="page">
            成長曲線
          </Link>
        </li>
        <li>
          <Link to="/records/log" className={styles['subnavItem']}>
            練習紀錄
          </Link>
        </li>
      </ul>
    </nav>
  );
}

function Charts({ rows, wide }: { readonly rows: readonly WeeklyMetric[]; readonly wide: boolean }) {
  const first = rows[0];
  const last = rows[rows.length - 1];
  const masteredMax = niceMax(Math.max(0, ...rows.map((r) => r.masteredCumulative)), 4, 60);
  const pauseMax = niceMax(Math.ceil(Math.max(0, ...rows.flatMap((r) => r.pauseFillerCountAvg ?? []))), 4, 4);
  const masteredColumns: readonly TableColumn[] = [
    { header: '累積', cell: (r) => String(r.masteredCumulative) },
    { header: '當週新增', cell: (r) => String(r.masteredNew) },
  ];
  const pauseColumns: readonly TableColumn[] = [
    { header: '停頓＋贅詞（每次平均）', cell: (r) => orEmpty(r.pauseFillerCountAvg, count) },
    { header: '每分鐘停頓＋贅詞', cell: (r) => orEmpty(r.pauseFillerPerMinute, count) },
  ];
  const rateColumns: readonly TableColumn[] = [
    { header: '講出率', cell: (r) => orEmpty(r.noScriptChunkSpokenRate, percent) },
    { header: '講出／目標', cell: (r) => (r.noScriptChunkTargets === 0 ? EMPTY_CELL : `${String(r.noScriptChunkSpoken)}／${String(r.noScriptChunkTargets)}`) },
  ];
  return (
    <div className={styles['charts']}>
      <LineChart
        id="growth-mastered"
        title="Mastered 語塊（累積）"
        headline={last === undefined ? EMPTY_CELL : `${String(last.masteredCumulative)} 個`}
        definition="已經記牢（Mastered）的語塊累計個數。虛線是目標：第 4 週 15 個、第 12 週 60 個。"
        ariaLabel={`近 12 週 Mastered 累積：從 ${String(first?.masteredCumulative ?? 0)} 到 ${String(last?.masteredCumulative ?? 0)}；第 4 週目標 15、第 12 週目標 60`}
        rows={rows}
        pick={(r) => r.masteredCumulative}
        yMax={masteredMax}
        intervals={4}
        format={String}
        references={M2_TARGETS.map((t) => ({ value: t.value, label: String(t.value) }))}
        columns={masteredColumns}
        wide={wide}
        size="full"
      />
      <LineChart
        id="growth-pause"
        title="晚上首答：停頓＋贅詞"
        headline={last === undefined ? EMPTY_CELL : orEmpty(last.pauseFillerCountAvg, (n) => `${count(n)} 次`)}
        definition="每次首答的停頓（超過 2 秒）加贅詞次數，取當週平均；越低越好。"
        ariaLabel={`近 12 週首答停頓＋贅詞（每次平均，越低越好）：第一週 ${orEmpty(first?.pauseFillerCountAvg ?? null, (n) => `${count(n)} 次`)}，本週 ${orEmpty(last?.pauseFillerCountAvg ?? null, (n) => `${count(n)} 次`)}`}
        rows={rows}
        pick={(r) => r.pauseFillerCountAvg}
        yMax={pauseMax}
        intervals={4}
        format={String}
        references={[]}
        columns={pauseColumns}
        wide={wide}
        size="half"
      />
      <LineChart
        id="growth-rate"
        title="無稿重答：目標語塊講出率"
        headline={last === undefined ? EMPTY_CELL : orEmpty(last.noScriptChunkSpokenRate, percent)}
        definition="無稿重答時，目標語塊完整講出的比率，取當週合計；虛線是目標 60%。"
        ariaLabel={`近 12 週無稿重答講出率：第一週 ${orEmpty(first?.noScriptChunkSpokenRate ?? null, percent)}，本週 ${orEmpty(last?.noScriptChunkSpokenRate ?? null, percent)}；目標 ${String(M4_TARGET_PERCENT)}%`}
        rows={rows}
        pick={(r) => (r.noScriptChunkSpokenRate === null ? null : r.noScriptChunkSpokenRate * 100)}
        yMax={100}
        intervals={4}
        format={(v) => `${String(v)}%`}
        references={[{ value: M4_TARGET_PERCENT, label: `${String(M4_TARGET_PERCENT)}%` }]}
        columns={rateColumns}
        wide={wide}
        size="half"
      />
    </div>
  );
}

export function GrowthPage() {
  const { client } = useApi();
  const wide = useWide();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoad({ kind: 'loading' });
    void client.listWeeklyMetrics().then((r) => {
      if (!cancelled) setLoad(r.ok ? { kind: 'ready', rows: r.value } : { kind: 'error', error: r.error });
    });
    return () => {
      cancelled = true;
    };
  }, [client, attempt]);
  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);
  return (
    <div className={styles['page']}>
      <main className={styles['main']} aria-busy={load.kind === 'loading'}>
        <h1 className={styles['title']}>學習紀錄</h1>
        <RecordsNav />
        {load.kind === 'loading' ? (
          <div className={styles['card']}>
            <span className={styles['hidden']}>正在載入成長曲線。</span>
            <SkelLine />
            <SkelLine />
            <SkelLine />
          </div>
        ) : load.kind === 'error' ? (
          <div className={styles['card']}>
            <LoadError title="成長曲線讀不到" note="資料還在，請再試一次。" onRetry={retry} />
          </div>
        ) : load.rows.length === 0 ? (
          <p className={styles['empty']}>還沒有每週的數字，練習幾天之後就會出現。</p>
        ) : (
          <Charts rows={load.rows} wide={wide} />
        )}
      </main>
    </div>
  );
}
