import { SLOTS } from '@english-coach/contracts';
import type { CheckinRecord, PlanDate, Slot } from '@english-coach/contracts';
import type { SlotDayStatus } from '@english-coach/domain';
import { LoadError } from '../../ui/LoadState';
import { CheckIcon, StepSkippedIcon } from '../../ui/icons';
import { monthGrid } from './calendar';
import type { CalendarDay, MonthRef } from './calendar';
import { CALENDAR, mdLabel, monthButtonLabel, monthTitle, slotSpoken } from './labels';
import styles from './RecordsPage.module.css';

export type CalendarBody =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly title: string; readonly note: string | null; readonly onRetry: () => void }
  | { readonly kind: 'ok'; readonly events: readonly CheckinRecord[]; readonly noonCounts: ReadonlyMap<PlanDate, number> };

function Chevron({ direction }: { readonly direction: 'prev' | 'next' }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={direction === 'prev' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
    </svg>
  );
}

const BAR_CLASS: Readonly<Record<SlotDayStatus, string>> = { done: 'barDone', entered: 'barEntered', none: 'barNone' };

/** 一條（早／中／晚）：標示（勾或跳過圖示）＋條。整條 `aria-hidden`，讀屏文字在格子裡。 */
function SlotBar({ status }: { readonly status: SlotDayStatus }) {
  return (
    <span className={styles['slotRow']} aria-hidden="true">
      <span className={styles['mark']}>{status === 'done' ? <CheckIcon /> : status === 'entered' ? <StepSkippedIcon /> : null}</span>
      <span className={[styles['bar'], styles[BAR_CLASS[status]]].join(' ')} />
    </span>
  );
}

function spokenFor(day: CalendarDay, noonZero: boolean): string {
  const head = `${day.isToday ? '今天 ' : ''}${mdLabel(day.date)}`;
  if (day.slots === null) return head;
  const parts = SLOTS.map((slot: Slot) => slotSpoken(slot, day.slots?.status[slot] ?? 'none', day.slots?.skipped[slot] ?? false, noonZero));
  return `${head}：${parts.join('；')}`;
}

function Cell({ day, noonZero }: { readonly day: CalendarDay | null; readonly noonZero: boolean }) {
  if (day === null) return <td className={styles['cellEmpty']} />;
  return (
    <td className={[styles['cell'], day.isToday ? styles['cellToday'] : ''].join(' ')}>
      <span className={styles['hidden']}>{spokenFor(day, noonZero)}</span>
      <span className={day.slots === null ? [styles['dayNum'], styles['dayFaint']].join(' ') : styles['dayNum']} aria-hidden="true">
        {day.day}
      </span>
      {day.slots === null ? null : SLOTS.map((slot) => <SlotBar key={slot} status={day.slots?.status[slot] ?? 'none'} />)}
    </td>
  );
}

function Weekdays() {
  return (
    <thead>
      <tr>
        {CALENDAR.weekdays.map((w) => (
          <th key={w} scope="col" className={styles['weekday']}>
            {w}
          </th>
        ))}
      </tr>
    </thead>
  );
}

function SkeletonTable() {
  return (
    <table className={styles['table']} aria-hidden="true">
      <Weekdays />
      <tbody>
        {Array.from({ length: 5 }, (_, week) => (
          <tr key={week}>
            {Array.from({ length: 7 }, (_, col) => (
              <td key={col} className={styles['cellSkel']} />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Legend() {
  return (
    <ul className={styles['legend']}>
      {CALENDAR.legend.map((item) => (
        <li key={item.kind} className={styles['legendItem']}>
          {item.kind === 'today' ? (
            <span className={styles['legendToday']} aria-hidden="true" />
          ) : (
            <>
              <span className={styles['mark']} aria-hidden="true">
                {item.kind === 'done' ? <CheckIcon /> : item.kind === 'entered' ? <StepSkippedIcon /> : null}
              </span>
              <span className={[styles['bar'], styles['legendBar'], styles[BAR_CLASS[item.kind]]].join(' ')} aria-hidden="true" />
            </>
          )}
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** 打卡日曆：標題與上／下個月按鈕照常，內容依 `body` 換成骨架、失敗列或月曆（`dashboard.md` §2、§4）。 */
export function MonthCalendar({
  month,
  today,
  firstDay,
  body,
  canPrev,
  canNext,
  onPrev,
  onNext,
}: {
  readonly month: MonthRef;
  readonly today: PlanDate;
  readonly firstDay: PlanDate | null;
  readonly body: CalendarBody;
  readonly canPrev: boolean;
  readonly canNext: boolean;
  readonly onPrev: () => void;
  readonly onNext: () => void;
}) {
  const prev = { year: month.month === 1 ? month.year - 1 : month.year, month: month.month === 1 ? 12 : month.month - 1 };
  const next = { year: month.month === 12 ? month.year + 1 : month.year, month: month.month === 12 ? 1 : month.month + 1 };
  return (
    <section className={styles['card']} aria-labelledby="records-calendar-title">
      <div className={styles['calHead']}>
        <h2 id="records-calendar-title" className={styles['calTitle']}>
          {monthTitle(month.year, month.month)}
        </h2>
        <div className={styles['calButtons']}>
          <button type="button" className={styles['iconButton']} aria-label={monthButtonLabel('prev', prev.year, prev.month)} disabled={!canPrev} onClick={onPrev}>
            <Chevron direction="prev" />
          </button>
          <button type="button" className={styles['iconButton']} aria-label={monthButtonLabel('next', next.year, next.month)} disabled={!canNext} onClick={onNext}>
            <Chevron direction="next" />
          </button>
        </div>
      </div>
      {body.kind === 'loading' ? (
        <SkeletonTable />
      ) : body.kind === 'error' ? (
        <LoadError title={body.title} note={body.note} onRetry={body.onRetry} />
      ) : (
        <>
          <table className={styles['table']}>
            <caption className={styles['hidden']}>{monthTitle(month.year, month.month)}</caption>
            <Weekdays />
            <tbody>
              {monthGrid(month, today, firstDay, body.events).map((week, i) => (
                <tr key={i}>
                  {week.map((day, j) => (
                    <Cell key={day === null ? `empty-${String(j)}` : day.date} day={day} noonZero={day !== null && body.noonCounts.get(day.date) === 0} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <Legend />
        </>
      )}
    </section>
  );
}
