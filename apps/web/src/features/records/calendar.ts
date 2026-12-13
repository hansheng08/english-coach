import { PlanDateSchema, SLOTS } from '@english-coach/contracts';
import type { CheckinRecord, PlanDate, Slot } from '@english-coach/contracts';
import { addDays, slotDayStatus } from '@english-coach/domain';
import type { SlotDayStatus } from '@english-coach/domain';

/** 西元年與月份（1～12）。 */
export type MonthRef = { readonly year: number; readonly month: number };

/** 一天三段的狀態；`skipped` 是該段有沒有任何「跳過」事件（只用來決定讀屏文字）。 */
export type CalendarSlots = {
  readonly status: Readonly<Record<Slot, SlotDayStatus>>;
  readonly skipped: Readonly<Record<Slot, boolean>>;
};

export type CalendarDay = {
  readonly date: PlanDate;
  readonly day: number;
  readonly isToday: boolean;
  /** `null`＝沒有三條（還沒開始使用的日子與未來的日子）。 */
  readonly slots: CalendarSlots | null;
};

/** 一週 7 格（週一開頭）；不屬於這個月的格子是 `null`。 */
export type CalendarWeek = readonly (CalendarDay | null)[];

const pad2 = (n: number): string => String(n).padStart(2, '0');

function toPlanDate(year: number, month: number, day: number): PlanDate | null {
  const parsed = PlanDateSchema.safeParse(`${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`);
  return parsed.success ? parsed.data : null;
}

/** `PlanDate` 所在的月份。 */
export function monthOf(date: PlanDate): MonthRef {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
}

/** 往前（負數）或往後（正數）移幾個月。 */
export function shiftMonth(month: MonthRef, delta: number): MonthRef {
  const index = month.year * 12 + (month.month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function compareMonth(a: MonthRef, b: MonthRef): number {
  return a.year * 12 + a.month - (b.year * 12 + b.month);
}

export function daysInMonth(month: MonthRef): number {
  return new Date(Date.UTC(month.year, month.month, 0)).getUTCDate();
}

/** 該月 1 日與最後一天。 */
export function monthRange(month: MonthRef): { readonly from: PlanDate; readonly to: PlanDate } | null {
  const from = toPlanDate(month.year, month.month, 1);
  const to = toPlanDate(month.year, month.month, daysInMonth(month));
  return from === null || to === null ? null : { from, to };
}

/** 週一＝0 … 週日＝6。 */
export function weekdayIndex(date: PlanDate): number {
  const utc = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))));
  return (utc.getUTCDay() + 6) % 7;
}

function slotsOf(dayEvents: readonly CheckinRecord[]): CalendarSlots {
  const hasSkip = (slot: Slot): boolean => dayEvents.some((e) => e.slot === slot && e.status === 'skipped');
  return {
    status: {
      morning: slotDayStatus('morning', dayEvents),
      noon: slotDayStatus('noon', dayEvents),
      evening: slotDayStatus('evening', dayEvents),
    },
    skipped: { morning: hasSkip('morning'), noon: hasSkip('noon'), evening: hasSkip('evening') },
  };
}

/** 一天的三段狀態（給當天明細用）。 */
export function daySlots(date: PlanDate, events: readonly CheckinRecord[]): CalendarSlots {
  return slotsOf(events.filter((e) => e.planDate === date));
}

/**
 * 某月的格子（週一開頭）。`firstDay` 之前、今天之後的日子沒有三條；`firstDay` 為 `null`（沒有任何紀錄）時只有今天有三條。
 */
export function monthGrid(month: MonthRef, today: PlanDate, firstDay: PlanDate | null, events: readonly CheckinRecord[]): readonly CalendarWeek[] {
  const byDay = new Map<PlanDate, CheckinRecord[]>();
  for (const e of events) {
    const list = byDay.get(e.planDate);
    if (list === undefined) byDay.set(e.planDate, [e]);
    else list.push(e);
  }
  const cells: (CalendarDay | null)[] = [];
  const total = daysInMonth(month);
  for (let day = 1; day <= total; day += 1) {
    const date = toPlanDate(month.year, month.month, day);
    if (date === null) continue;
    if (day === 1) for (let pad = weekdayIndex(date); pad > 0; pad -= 1) cells.push(null);
    const tracked = date <= today && (firstDay === null ? date === today : date >= firstDay);
    cells.push({ date, day, isToday: date === today, slots: tracked ? slotsOf(byDay.get(date) ?? []) : null });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: CalendarWeek[] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** 今天以前、`firstDay` 以後，最近一個有任一段不是 `done` 的日子；`events` 要涵蓋這段範圍。 */
export function latestUnfinishedDay(today: PlanDate, firstDay: PlanDate | null, events: readonly CheckinRecord[]): PlanDate | null {
  if (firstDay === null) return null;
  let cursor = addDays(today, -1);
  while (cursor.ok && cursor.value >= firstDay) {
    const { status } = daySlots(cursor.value, events);
    if (SLOTS.some((slot) => status[slot] !== 'done')) return cursor.value;
    cursor = addDays(cursor.value, -1);
  }
  return null;
}
