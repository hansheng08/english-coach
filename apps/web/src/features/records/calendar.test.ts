import { PlanDateSchema, SLOT_OPEN_STEP } from '@english-coach/contracts';
import type { CheckinRecord, CheckinStatus, PlanDate, Slot } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { latestUnfinishedDay, monthGrid, monthOf, monthRange, shiftMonth, weekdayIndex } from './calendar';

const d = (s: string): PlanDate => PlanDateSchema.parse(s);
const rec = (date: string, slot: Slot, step: string, status: CheckinStatus): CheckinRecord => ({
  planDate: d(date),
  slot,
  step,
  status,
  recordedAt: `${date}T08:00:00+08:00`,
});
const opened = (date: string, slot: Slot): CheckinRecord => rec(date, slot, SLOT_OPEN_STEP, 'opened');

function cellOf(weeks: ReturnType<typeof monthGrid>, date: string) {
  const cell = weeks.flat().find((c) => c?.date === date);
  if (cell === undefined || cell === null) throw new Error(`no cell for ${date}`);
  return cell;
}

describe('monthGrid', () => {
  it('(AC-T44-12) (TC-17) lays out December 2026 Monday first with bars only from firstDay to today', () => {
    const weeks = monthGrid({ year: 2026, month: 12 }, d('2026-12-08'), d('2026-12-03'), []);
    expect(weeks).toHaveLength(5);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    // 12/1 is a Tuesday: the Monday cell before it is empty.
    expect(weeks[0]?.[0]).toBeNull();
    expect(weeks[0]?.[1]?.date).toBe('2026-12-01');
    expect(weekdayIndex(d('2026-12-01'))).toBe(1);
    expect(weekdayIndex(d('2026-12-06'))).toBe(6);
    for (const date of ['2026-12-01', '2026-12-02', '2026-12-09', '2026-12-31']) expect(cellOf(weeks, date).slots).toBeNull();
    for (const date of ['2026-12-03', '2026-12-07', '2026-12-08']) expect(cellOf(weeks, date).slots).not.toBeNull();
    expect(weeks.flat().filter((c) => c?.isToday === true).map((c) => c?.date)).toEqual(['2026-12-08']);
  });

  it('(AC-T44-12) (TC-17) without any history only today has bars', () => {
    const weeks = monthGrid({ year: 2026, month: 12 }, d('2026-12-08'), null, []);
    expect(weeks.flat().filter((c) => c !== null && c.slots !== null).map((c) => c?.date)).toEqual(['2026-12-08']);
  });

  it('(AC-T44-12) (TC-18) shows done, entered and none for one day by slot', () => {
    const events = [
      opened('2026-12-05', 'morning'),
      rec('2026-12-05', 'morning', 'reading', 'completed'),
      rec('2026-12-05', 'morning', 'shadowing', 'completed'),
      opened('2026-12-05', 'noon'),
    ];
    const cell = cellOf(monthGrid({ year: 2026, month: 12 }, d('2026-12-08'), d('2026-12-01'), events), '2026-12-05');
    expect(cell.slots?.status).toEqual({ morning: 'done', noon: 'entered', evening: 'none' });
    expect(cell.slots?.skipped).toEqual({ morning: false, noon: false, evening: false });
  });

  it('(AC-T44-12) (TC-19) a step skipped first and completed later still makes the slot done', () => {
    const events = [
      opened('2026-12-05', 'morning'),
      rec('2026-12-05', 'morning', 'reading', 'skipped'),
      rec('2026-12-05', 'morning', 'reading', 'completed'),
      rec('2026-12-05', 'morning', 'shadowing', 'completed'),
      opened('2026-12-05', 'evening'),
      rec('2026-12-05', 'evening', 'first_answer', 'skipped'),
    ];
    const cell = cellOf(monthGrid({ year: 2026, month: 12 }, d('2026-12-08'), d('2026-12-01'), events), '2026-12-05');
    expect(cell.slots?.status.morning).toBe('done');
    expect(cell.slots?.status.evening).toBe('entered');
    expect(cell.slots?.skipped.evening).toBe(true);
  });
});

describe('month helpers', () => {
  it('(AC-T44-13) (TC-20) shifts months across year boundaries and gives the first and last day', () => {
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(monthOf(d('2026-02-14'))).toEqual({ year: 2026, month: 2 });
    expect(monthRange({ year: 2028, month: 2 })).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('(AC-T44-14) (TC-22) the latest unfinished day skips fully done days and stops at firstDay', () => {
    const doneDay = (date: string): CheckinRecord[] => [
      opened(date, 'morning'),
      rec(date, 'morning', 'reading', 'completed'),
      rec(date, 'morning', 'shadowing', 'completed'),
      opened(date, 'noon'),
      rec(date, 'noon', 'cards', 'completed'),
      opened(date, 'evening'),
      rec(date, 'evening', 'first_answer', 'completed'),
      rec(date, 'evening', 'rewrite_shadow', 'completed'),
      rec(date, 'evening', 'no_script', 'completed'),
    ];
    const events = [...doneDay('2026-12-07'), ...doneDay('2026-12-06'), opened('2026-12-05', 'morning')];
    expect(latestUnfinishedDay(d('2026-12-08'), d('2026-12-01'), events)).toBe('2026-12-05');
    expect(latestUnfinishedDay(d('2026-12-08'), d('2026-12-06'), events)).toBeNull();
    expect(latestUnfinishedDay(d('2026-12-08'), null, events)).toBeNull();
  });
});
