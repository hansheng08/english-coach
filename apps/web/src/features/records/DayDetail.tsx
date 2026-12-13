import { SLOTS, SLOT_STEPS } from '@english-coach/contracts';
import type { CheckinRecord, PlanDate, Slot } from '@english-coach/contracts';
import type { SlotDayStatus } from '@english-coach/domain';
import { CheckIcon, StepSkippedIcon, StepTodoIcon } from '../../ui/icons';
import { daySlots, weekdayIndex } from './calendar';
import { CALENDAR, DETAIL, SLOT_NAMES, STEP_NAMES, mdLabel } from './labels';
import styles from './RecordsPage.module.css';

/** 當天明細的一張：哪一天、那天的事件、中午排了幾張（讀不到＝`null`）。 */
export type DetailEntry = {
  readonly date: PlanDate;
  readonly isToday: boolean;
  readonly events: readonly CheckinRecord[];
  readonly noonCount: number | null;
};

function stepNames(slot: Slot, events: readonly CheckinRecord[], status: 'completed' | 'skipped'): string {
  const steps: readonly string[] = SLOT_STEPS[slot];
  return steps
    .map((step, i) => ({ step, name: STEP_NAMES[slot][i] ?? step }))
    .filter(({ step }) => events.some((e) => e.slot === slot && e.step === step && e.status === status))
    .map(({ name }) => name)
    .join('、');
}

function label(slot: Slot, status: SlotDayStatus, skipped: boolean): string {
  if (status === 'done') return DETAIL.labels.done;
  if (status === 'none') return DETAIL.labels.none;
  if (skipped) return DETAIL.labels.skipped;
  return slot === 'noon' ? DETAIL.labels.enteredNoon : DETAIL.labels.entered;
}

function description(slot: Slot, status: SlotDayStatus, entry: DetailEntry, eveningStart: string): string {
  const events = entry.events.filter((e) => e.slot === slot);
  if (slot === 'noon') {
    if (status === 'done') {
      const count = entry.noonCount;
      if (count === null) return DETAIL.cardsUnknown;
      return count === 0 ? `${DETAIL.cards(0, 0)}・${DETAIL.zeroCards}` : DETAIL.cards(count, count);
    }
    return status === 'entered' ? DETAIL.cardsEntered : '';
  }
  if (status === 'none') return entry.isToday && slot === 'evening' ? DETAIL.eveningNotStarted(eveningStart) : '';
  const done = stepNames(slot, events, 'completed');
  const skipped = stepNames(slot, events, 'skipped');
  return [done === '' ? null : DETAIL.doneSteps(done), skipped === '' ? null : DETAIL.skippedSteps(skipped)].filter((s): s is string => s !== null).join('；');
}

function StatusShape({ status }: { readonly status: SlotDayStatus }) {
  return (
    <span className={styles['shape']} aria-hidden="true">
      {status === 'done' ? <CheckIcon /> : status === 'entered' ? <StepSkippedIcon /> : <StepTodoIcon />}
    </span>
  );
}

function Lock() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

const WEEKDAY_NAMES = CALENDAR.weekdays;

function heading(entry: DetailEntry): string {
  const weekday = WEEKDAY_NAMES[weekdayIndex(entry.date)] ?? '';
  return `${entry.isToday ? `${DETAIL.today} ` : ''}${mdLabel(entry.date)}（週${weekday}）`;
}

function DetailCard({ entry, eveningStart, notOpenId, showLog }: { readonly entry: DetailEntry; readonly eveningStart: string; readonly notOpenId: string; readonly showLog: boolean }) {
  const slots = daySlots(entry.date, entry.events);
  return (
    <article className={styles['detailCard']} aria-label={heading(entry)}>
      {entry.isToday ? null : <p className={styles['detailCaption']}>{DETAIL.latest}</p>}
      <h3 className={styles['detailHead']}>{heading(entry)}</h3>
      <ul className={styles['detailList']}>
        {SLOTS.map((slot) => {
          const status = slots.status[slot];
          const text = description(slot, status, entry, eveningStart);
          return (
            <li key={slot} className={styles['detailRow']}>
              <StatusShape status={status} />
              <span className={styles['detailBody']}>
                <span className={styles['detailSlot']}>
                  {SLOT_NAMES[slot]}
                  <span className={styles['detailTag']}>{label(slot, status, slots.skipped[slot])}</span>
                </span>
                {text === '' ? null : <span className={styles['detailText']}>{text}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      {showLog ? (
        <button type="button" className={styles['disabledButton']} aria-disabled="true" aria-describedby={notOpenId}>
          <Lock />
          {DETAIL.viewLog}
        </button>
      ) : null}
    </article>
  );
}

/** 當天明細：今天一張，加上最近一次沒全部完成的那天一張（`dashboard.md` §3）。 */
export function DayDetail({ entries, eveningStart, notOpenId }: { readonly entries: readonly DetailEntry[]; readonly eveningStart: string; readonly notOpenId: string }) {
  return (
    <section className={styles['card']} aria-labelledby="records-detail-title">
      <h2 id="records-detail-title" className={styles['cardTitle']}>
        {DETAIL.title}
      </h2>
      {entries.map((entry) => (
        <DetailCard key={entry.date} entry={entry} eveningStart={eveningStart} notOpenId={notOpenId} showLog={!entry.isToday} />
      ))}
    </section>
  );
}
