import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { AppError, PlanDate } from '@english-coach/contracts';
import { addDays, toTaipeiPlanDate } from '@english-coach/domain';
import { useApi } from '../../api';
import type { PracticeLogDay, PracticeLogRow } from '../../api/client';
import { StepDoneIcon, StepSkippedIcon } from '../../ui/icons';
import { LoadError, SkelLine } from '../../ui/LoadState';
import { dayTitle, rowAnswerId, rowLabel, rowNumber, rowSummary, rowTextOnly, SKIPPED_TEXT, TEXT_ONLY_TAG } from './log-format';
import styles from './PracticeLog.module.css';

/** 一次載入這麼多天；「載入更早的紀錄」每次再載這麼多天（TechLead 回答 ④）。 */
export const LOG_WINDOW_DAYS = 30;

type State = {
  readonly days: readonly PracticeLogDay[];
  /** 已載入的最早一天。 */
  readonly oldest: PlanDate;
  readonly hasMore: boolean;
};

type Load =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly state: State }
  | { readonly kind: 'error'; readonly error: AppError };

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
          <Link to="/records/growth" className={styles['subnavItem']}>
            成長曲線
          </Link>
        </li>
        <li>
          <Link to="/records/log" className={[styles['subnavItem'], styles['subnavCurrent']].join(' ')} aria-current="page">
            練習紀錄
          </Link>
        </li>
      </ul>
    </nav>
  );
}

function RowBody({ row }: { readonly row: PracticeLogRow }) {
  const skipped = row.status === 'skipped';
  const summary = skipped ? SKIPPED_TEXT : rowSummary(row);
  const number = skipped ? null : rowNumber(row);
  const textOnly = rowTextOnly(row);
  return (
    <>
      <span className={styles['icon']} aria-hidden="true">
        {skipped ? <StepSkippedIcon /> : <StepDoneIcon />}
      </span>
      <span className={styles['text']}>
        <span className={[styles['label'], skipped ? styles['skipped'] : ''].join(' ')}>
          {rowLabel(row)}
          {textOnly ? <span className={styles['tag']}>{TEXT_ONLY_TAG}</span> : null}
        </span>
        {summary === null ? null : <span className={[styles['summary'], skipped ? styles['skipped'] : ''].join(' ')}>{summary}</span>}
      </span>
      {number === null ? null : <span className={styles['number']}>{number}</span>}
    </>
  );
}

function LogRow({ row }: { readonly row: PracticeLogRow }) {
  const answerId = rowAnswerId(row);
  return (
    <li className={styles['rowItem']}>
      {answerId === null ? (
        <div className={styles['row']}>
          <RowBody row={row} />
        </div>
      ) : (
        <Link to={`/records/log/${answerId}`} className={[styles['row'], styles['rowLink']].join(' ')}>
          <RowBody row={row} />
          <span className={styles['chevron']} aria-hidden="true">
            ›
          </span>
        </Link>
      )}
    </li>
  );
}

function DayCard({ day }: { readonly day: PracticeLogDay }) {
  const titleId = `log-day-${day.planDate}`;
  return (
    <section className={styles['card']} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles['cardTitle']}>
        {dayTitle(day.planDate)}
      </h2>
      <ul className={styles['rows']}>
        {day.rows.map((row) => (
          <LogRow key={row.step} row={row} />
        ))}
      </ul>
    </section>
  );
}

export function PracticeLogPage() {
  const { client } = useApi();
  const today = useMemo(() => {
    const r = toTaipeiPlanDate(new Date());
    return r.ok ? r.value : null;
  }, []);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [more, setMore] = useState<'idle' | 'busy' | 'failed'>('idle');
  const [attempt, setAttempt] = useState(0);

  /** 讀 `[from, to]`，並用本人最早的打卡日判斷更早還有沒有。 */
  const fetchWindow = useCallback(
    async (to: PlanDate): Promise<{ readonly days: readonly PracticeLogDay[]; readonly from: PlanDate; readonly hasMore: boolean } | AppError> => {
      const from = addDays(to, -(LOG_WINDOW_DAYS - 1));
      if (!from.ok) return { kind: 'internal', message: 'plan date is out of range' };
      const rows = await client.listPracticeLog(from.value, to);
      if (!rows.ok) return rows.error;
      const first = await client.firstCheckinDate();
      const hasMore = first.ok ? first.value !== null && first.value < from.value : rows.value.length > 0;
      return { days: rows.value, from: from.value, hasMore };
    },
    [client],
  );

  useEffect(() => {
    if (today === null) return undefined;
    let cancelled = false;
    setLoad({ kind: 'loading' });
    void fetchWindow(today).then((r) => {
      if (cancelled) return;
      setLoad('days' in r ? { kind: 'ready', state: { days: r.days, oldest: r.from, hasMore: r.hasMore } } : { kind: 'error', error: r });
    });
    return () => {
      cancelled = true;
    };
  }, [fetchWindow, today, attempt]);

  const loadEarlier = useCallback(
    (state: State) => {
      const to = addDays(state.oldest, -1);
      if (!to.ok) return;
      setMore('busy');
      void fetchWindow(to.value).then((r) => {
        if ('days' in r) {
          setLoad({ kind: 'ready', state: { days: [...state.days, ...r.days], oldest: r.from, hasMore: r.hasMore } });
          setMore('idle');
        } else {
          setMore('failed');
        }
      });
    },
    [fetchWindow],
  );

  return (
    <div className={styles['page']}>
      <main className={styles['main']} aria-busy={load.kind === 'loading'}>
        <h1 className={styles['title']}>學習紀錄</h1>
        <RecordsNav />
        <div className={styles['layout']}>
          <div className={styles['list']}>
            {load.kind === 'loading' ? (
              <div className={styles['card']}>
                <span className={styles['hidden']}>正在載入練習紀錄。</span>
                <SkelLine />
                <SkelLine />
                <SkelLine />
              </div>
            ) : load.kind === 'error' ? (
              <div className={styles['card']}>
                <LoadError
                  title="練習紀錄讀不到"
                  note="資料還在，請再試一次。"
                  onRetry={() => {
                    setAttempt((n) => n + 1);
                  }}
                />
              </div>
            ) : (
              <>
                {load.state.days.length === 0 ? <p className={styles['empty']}>這段時間還沒有練習紀錄。</p> : null}
                {load.state.days.map((day) => (
                  <DayCard key={day.planDate} day={day} />
                ))}
                {more === 'failed' ? (
                  <p className={styles['empty']} role="status">
                    更早的紀錄讀不到，請再試一次。
                  </p>
                ) : null}
                {load.state.hasMore ? (
                  <button
                    type="button"
                    className={styles['more']}
                    disabled={more === 'busy'}
                    onClick={() => {
                      loadEarlier(load.state);
                    }}
                  >
                    {more === 'busy' ? '載入中…' : '載入更早的紀錄'}
                  </button>
                ) : null}
              </>
            )}
          </div>
          <aside className={styles['aside']} aria-label="說明">
            <p className={styles['asideText']}>每次練習都能查題目、逐字稿、診斷、分數和錄音。錄音保存 90 天，之後只剩文字。</p>
          </aside>
        </div>
      </main>
    </div>
  );
}
