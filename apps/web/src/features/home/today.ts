import { SLOT_OPEN_STEP, SLOT_STEPS } from '@english-coach/contracts';
import type { CheckinRecord, Slot } from '@english-coach/contracts';

// 首頁的步驟狀態（`home.md` §2、ARCHITECTURE §4.8.3）：只看今天的 `slot_checkin`，不讀時鐘、不發請求。

export type StepState = 'done' | 'next' | 'todo' | 'skipped';

const ofSlot = (slot: Slot, events: readonly CheckinRecord[]): readonly CheckinRecord[] => events.filter((e) => e.slot === slot);

/**
 * 該時段每一步的狀態，順序同 `SLOT_STEPS[slot]`：有 `completed`＝完成；有 `skipped` 且沒有 `completed`＝已跳過；
 * 第一個兩者都不是的步驟＝下一步；其餘＝未做。
 */
export function stepStates(slot: Slot, events: readonly CheckinRecord[]): readonly StepState[] {
  const mine = ofSlot(slot, events);
  const has = (step: string, status: CheckinRecord['status']): boolean => mine.some((e) => e.step === step && e.status === status);
  let nextTaken = false;
  return SLOT_STEPS[slot].map((step): StepState => {
    if (has(step, 'completed')) return 'done';
    if (has(step, 'skipped')) return 'skipped';
    if (nextTaken) return 'todo';
    nextTaken = true;
    return 'next';
  });
}

/** 該時段的第一步畫面被打開過（`step = 'slot'`、`opened`）。 */
export function slotOpened(slot: Slot, events: readonly CheckinRecord[]): boolean {
  return ofSlot(slot, events).some((e) => e.step === SLOT_OPEN_STEP && e.status === 'opened');
}
