import type { Slot, SlotStart } from '@english-coach/contracts';

// 時段（ARCHITECTURE §4.15.3）。純函式：不讀系統時鐘、不丟例外。

const TAIPEI_OFFSET_MS = 8 * 3_600_000; // Taiwan has no daylight saving time.
const MS_PER_DAY = 86_400_000;
const MINUTES_PER_DAY = 1440;

/** "HH:MM" → 當天第幾分鐘。 */
const toMinutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** 台北時間（固定 UTC+8）的一天裡第幾分鐘（0～1439）。`now` 是無效日期時回 0。 */
export function taipeiMinuteOfDay(now: Date): number {
  const t = now.getTime();
  if (Number.isNaN(t)) return 0;
  const intoDay = (((t + TAIPEI_OFFSET_MS) % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY;
  return Math.floor(intoDay / 60_000);
}

/** 時段的範圍 [fromMinute, toMinute)：morning = [0, noon)，noon = [noon, evening)，evening = [evening, 1440)。 */
export function slotWindow(slot: Slot, start: SlotStart): { readonly fromMinute: number; readonly toMinute: number } {
  const noon = toMinutes(start.noon);
  const evening = toMinutes(start.evening);
  switch (slot) {
    case 'morning':
      return { fromMinute: 0, toMinute: noon };
    case 'noon':
      return { fromMinute: noon, toMinute: evening };
    case 'evening':
      return { fromMinute: evening, toMinute: MINUTES_PER_DAY };
    default: {
      const unreachable: never = slot;
      return unreachable;
    }
  }
}

/** 台北時間的一天裡第幾分鐘屬於哪個時段。Q-38：早上從 00:00 開始；中午從 noon 開始；晚上從 evening 開始到 23:59。 */
export function slotAt(minuteOfDay: number, start: SlotStart): Slot {
  if (minuteOfDay < toMinutes(start.noon)) return 'morning';
  if (minuteOfDay < toMinutes(start.evening)) return 'noon';
  return 'evening';
}
