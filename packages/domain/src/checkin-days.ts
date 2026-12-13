import { SLOTS, SLOT_OPEN_STEP, SLOT_STEPS } from '@english-coach/contracts';
import type { CheckinRecord, PlanDate, Slot } from '@english-coach/contracts';
import { addDays } from './taipei-date.ts';

/** ARCHITECTURE §4.8.3: a slot on one day is done, entered (opened only) or none. */
export type SlotDayStatus = 'done' | 'entered' | 'none';

/** Looks only at the given events of one day; events of other slots are ignored. */
export function slotDayStatus(slot: Slot, dayEvents: readonly CheckinRecord[]): SlotDayStatus {
  const mine = dayEvents.filter((e) => e.slot === slot);
  const steps: readonly string[] = SLOT_STEPS[slot];
  const done = steps.every((step) => mine.some((e) => e.step === step && e.status === 'completed'));
  if (done) return 'done';
  const opened = mine.some((e) => e.step === SLOT_OPEN_STEP && e.status === 'opened');
  return opened ? 'entered' : 'none';
}

/** A day counts (Q-21, AC-26) when all three slots were opened. */
export function dayAllOpened(dayEvents: readonly CheckinRecord[]): boolean {
  return SLOTS.every((slot) => dayEvents.some((e) => e.slot === slot && e.status === 'opened'));
}

function countingDays(events: readonly CheckinRecord[]): Set<PlanDate> {
  const byDay = new Map<PlanDate, CheckinRecord[]>();
  for (const e of events) {
    const list = byDay.get(e.planDate);
    if (list === undefined) byDay.set(e.planDate, [e]);
    else list.push(e);
  }
  const days = new Set<PlanDate>();
  for (const [date, list] of byDay) if (dayAllOpened(list)) days.add(date);
  return days;
}

/** Consecutive counting days back from yesterday; today adds 1 when it counts, and not counting yet does not break it. */
export function streakDays(events: readonly CheckinRecord[], today: PlanDate): number {
  const days = countingDays(events);
  let streak = days.has(today) ? 1 : 0;
  let cursor = today;
  for (;;) {
    const prev = addDays(cursor, -1);
    if (!prev.ok || !days.has(prev.value)) return streak;
    streak += 1;
    cursor = prev.value;
  }
}

/** Number of `done` days per slot in the 7 days starting at `weekStart` (Monday). */
export function weeklyCompletedDays(
  events: readonly CheckinRecord[],
  weekStart: PlanDate,
): Readonly<Record<Slot, number>> {
  const result: Record<Slot, number> = { morning: 0, noon: 0, evening: 0 };
  for (let i = 0; i < 7; i += 1) {
    const day = addDays(weekStart, i);
    if (!day.ok) continue;
    const dayEvents = events.filter((e) => e.planDate === day.value);
    for (const slot of SLOTS) if (slotDayStatus(slot, dayEvents) === 'done') result[slot] += 1;
  }
  return result;
}
