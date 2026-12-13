import { PlanDateSchema, SLOT_OPEN_STEP, SLOT_STEPS } from '@english-coach/contracts';
import type { CheckinRecord, CheckinStatus, PlanDate, Slot } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { dayAllOpened, slotDayStatus, streakDays, weeklyCompletedDays } from './checkin-days.ts';
import { addDays } from './taipei-date.ts';

const d = (text: string): PlanDate => PlanDateSchema.parse(text);
const rec = (planDate: string, slot: Slot, step: string, status: CheckinStatus): CheckinRecord => ({
  planDate: d(planDate),
  slot,
  step,
  status,
  recordedAt: `${planDate}T08:00:00+08:00`,
});
const opened = (date: string, slot: Slot): CheckinRecord => rec(date, slot, SLOT_OPEN_STEP, 'opened');
/** 三段都打開的一天。 */
const countingDay = (date: string): CheckinRecord[] => [opened(date, 'morning'), opened(date, 'noon'), opened(date, 'evening')];
const completeAll = (date: string, slot: Slot): CheckinRecord[] => SLOT_STEPS[slot].map((step) => rec(date, slot, step, 'completed'));
const back = (from: string, n: number): string => {
  const r = addDays(d(from), -n);
  if (!r.ok) throw new Error('date out of range');
  return r.value;
};
const run = (from: string, count: number): CheckinRecord[] => Array.from({ length: count }, (_, i) => countingDay(back(from, i))).flat();

describe('slotDayStatus', () => {
  it('(AC-T44-1) (TC-1) every step completed is done, with or without an opened event', () => {
    const steps = completeAll('2026-12-10', 'morning');
    expect(slotDayStatus('morning', steps)).toBe('done');
    expect(slotDayStatus('morning', [opened('2026-12-10', 'morning'), ...steps])).toBe('done');
  });

  it('(AC-T44-1) (TC-2) opened with a skipped step is entered; skipped then completed counts as done', () => {
    expect(slotDayStatus('morning', [opened('2026-12-10', 'morning'), rec('2026-12-10', 'morning', 'reading', 'skipped')])).toBe('entered');
    const later = [
      rec('2026-12-10', 'morning', 'reading', 'skipped'),
      rec('2026-12-10', 'morning', 'shadowing', 'skipped'),
      rec('2026-12-10', 'morning', 'reading', 'completed'),
      rec('2026-12-10', 'morning', 'shadowing', 'completed'),
    ];
    expect(slotDayStatus('morning', later)).toBe('done');
  });

  it('(AC-T44-1) (TC-3) only skipped events, or events of another slot, are none', () => {
    expect(slotDayStatus('morning', [rec('2026-12-10', 'morning', 'reading', 'skipped')])).toBe('none');
    expect(slotDayStatus('morning', [...completeAll('2026-12-10', 'noon'), opened('2026-12-10', 'evening')])).toBe('none');
    expect(slotDayStatus('evening', [])).toBe('none');
  });

  it('(AC-T44-1) (TC-4) noon with zero cards (opened plus cards completed) is done', () => {
    expect(slotDayStatus('noon', [opened('2026-12-10', 'noon'), rec('2026-12-10', 'noon', 'cards', 'completed')])).toBe('done');
  });
});

describe('dayAllOpened', () => {
  it('(AC-T44-2) (TC-5) counts only when all three slots were opened, whatever else happened', () => {
    expect(dayAllOpened(countingDay('2026-12-10'))).toBe(true);
    expect(dayAllOpened([opened('2026-12-10', 'morning'), opened('2026-12-10', 'noon')])).toBe(false);
    const skippedAll = [...countingDay('2026-12-10'), ...Object.entries(SLOT_STEPS).flatMap(([slot, steps]) => steps.map((s) => rec('2026-12-10', slot as Slot, s, 'skipped')))];
    expect(dayAllOpened(skippedAll)).toBe(true);
    expect(dayAllOpened([...completeAll('2026-12-10', 'morning'), ...completeAll('2026-12-10', 'noon'), ...completeAll('2026-12-10', 'evening')])).toBe(false);
  });
});

describe('streakDays', () => {
  const today = d('2026-12-10');

  it('(AC-T44-3) (TC-6) counts back from yesterday and breaks on a gap; today adds one only when it counts', () => {
    const events = run('2026-12-09', 5); // 12-09 .. 12-05
    events.push(...countingDay('2026-12-03')); // 12-04 is missing
    expect(streakDays(events, today)).toBe(5);
    expect(streakDays([...events, ...countingDay('2026-12-10')], today)).toBe(6);
    expect(streakDays([...events, opened('2026-12-10', 'morning')], today)).toBe(5);
  });

  it('(AC-T44-3) (TC-7) works across month, year and leap day; zero without yesterday or today', () => {
    expect(streakDays(run('2026-12-31', 4), d('2027-01-02'))).toBe(0);
    expect(streakDays(run('2027-01-01', 5), d('2027-01-02'))).toBe(5);
    expect(streakDays(run('2028-03-01', 3), d('2028-03-02'))).toBe(3); // 03-01, 02-29, 02-28
    expect(streakDays([...run('2028-03-01', 3), ...countingDay('2028-03-02')], d('2028-03-02'))).toBe(4);
    expect(streakDays(run('2026-12-08', 3), today)).toBe(0); // yesterday is missing and today does not count
    expect(streakDays([], today)).toBe(0);
  });
});

describe('weeklyCompletedDays', () => {
  it('(AC-T44-4) (TC-8) counts done days per slot in the Monday-to-Sunday week and ignores the next week', () => {
    const week = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
    const events = [
      ...week.slice(0, 3).flatMap((date) => completeAll(date, 'morning')),
      ...week.flatMap((date) => [opened(date, 'noon'), ...completeAll(date, 'noon')]),
      ...week.map((date) => opened(date, 'evening')), // entered only, not done
      ...completeAll('2026-12-14', 'morning'), // next Monday
      ...completeAll('2026-12-06', 'evening'), // previous Sunday
    ];
    expect(weeklyCompletedDays(events, d('2026-12-07'))).toEqual({ morning: 3, noon: 7, evening: 0 });
  });
});
