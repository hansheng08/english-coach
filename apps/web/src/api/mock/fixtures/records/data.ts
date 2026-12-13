// 假歷史與卡數（T-044a）：只有今天以前的日子；今天的打卡仍只看 `?checkins=`。固定資料，不含真實新聞原文。
import { SLOTS, SLOT_OPEN_STEP, SLOT_STEPS } from '@english-coach/contracts';
import type { CardState, CheckinRecord, PlanDate, Slot } from '@english-coach/contracts';
import { addDays } from '@english-coach/domain';

/** 昨天往回連續算數的天數（第 24 天往回沒有紀錄，所以連續是 23 天）。 */
export const MOCK_STREAK_DAYS = 23;
/** 假歷史最早的一天（今天往回的天數）。 */
const HISTORY_SPAN = 40;
/** 沒有任何紀錄的日子（今天往回的天數）：第一個造成斷線。 */
const EMPTY_OFFSETS: readonly number[] = [MOCK_STREAK_DAYS + 1, 31, 38];
/** 這些日子晚上只打開、沒有完成（M1 有「進入」的樣子）。 */
const EVENING_ENTERED_ONLY = (offset: number): boolean => offset % 5 === 0;
const MOCK_NOON_CARDS = 10;

export const MOCK_CARD_COUNTS: Readonly<Record<CardState, number>> = { collected: 12, learning: 20, reviewing: 30, mastered: 48 };

function dayEvents(date: PlanDate, offset: number): CheckinRecord[] {
  const out: CheckinRecord[] = [];
  const slotTime: Readonly<Record<Slot, string>> = { morning: '07:30:00', noon: '12:30:00', evening: '20:30:00' };
  for (const slot of SLOTS) {
    const recordedAt = `${date}T${slotTime[slot]}+08:00`;
    out.push({ planDate: date, slot, step: SLOT_OPEN_STEP, status: 'opened', recordedAt });
    if (slot === 'evening' && EVENING_ENTERED_ONLY(offset)) continue;
    for (const step of SLOT_STEPS[slot]) out.push({ planDate: date, slot, step, status: 'completed', recordedAt });
  }
  return out;
}

function historyDays(today: PlanDate): readonly { readonly date: PlanDate; readonly offset: number }[] {
  const days: { date: PlanDate; offset: number }[] = [];
  for (let offset = 1; offset <= HISTORY_SPAN; offset += 1) {
    if (EMPTY_OFFSETS.includes(offset)) continue;
    const date = addDays(today, -offset);
    if (date.ok) days.push({ date: date.value, offset });
  }
  return days;
}

/** `[from, to]`（含頭含尾）內的假歷史；今天以後一律沒有。 */
export function mockHistoryBetween(today: PlanDate, from: PlanDate, to: PlanDate): readonly CheckinRecord[] {
  return historyDays(today)
    .filter((d) => d.date >= from && d.date <= to)
    .flatMap((d) => dayEvents(d.date, d.offset))
    .sort((a, b) => (a.planDate < b.planDate ? -1 : a.planDate > b.planDate ? 1 : 0));
}

export function mockFirstCheckinDate(today: PlanDate): PlanDate | null {
  const dates = historyDays(today).map((d) => d.date).sort();
  return dates[0] ?? null;
}

export function mockNoonCounts(today: PlanDate, from: PlanDate, to: PlanDate): ReadonlyMap<PlanDate, number> {
  return new Map(historyDays(today).filter((d) => d.date >= from && d.date <= to).map((d) => [d.date, MOCK_NOON_CARDS]));
}
