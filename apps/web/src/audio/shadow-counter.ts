// 單一語塊的跟唸計次狀態（ARCHITECTURE §9.3；T-028a）。不碰 DOM；目標次數與時鐘由呼叫端傳入。
// 自動計次（音量）與「手動 +1」都累加，最多到目標次數。

export const LISTEN_EXTRA_MS = 2000;
export const LISTEN_REFERENCE_FACTOR = 2;

export type ShadowCounterState = {
  readonly count: number;
  readonly target: number;
  /** 正在「聽」（還沒超過上限）。 */
  readonly listening: boolean;
  readonly completed: boolean;
};

export type ShadowCounterOptions = {
  readonly targetCount: number;
  readonly referenceMs: number;
  /** 現在的毫秒數（注入的時鐘）。 */
  readonly now: () => number;
  /** 計滿時呼叫一次。 */
  readonly onComplete?: () => void;
};

export interface ShadowCounter {
  /** 開始一次「聽」；之後 `reportAutoCount` 的數字從 0 起算。 */
  startListening(): void;
  /** 本次「聽」到目前為止數到幾遍（`countUtterances` 的結果）；多出來的遍數累加，並重新計算上限。 */
  reportAutoCount(utterances: number): ShadowCounterState;
  /** 檢查上限；時間到就停在現在次數。 */
  tick(): ShadowCounterState;
  /** 手動 +1。 */
  addManual(): ShadowCounterState;
  stopListening(): void;
  getState(): ShadowCounterState;
}

/** 一次「聽」的上限：句長 × 2 ＋ 2 秒。 */
export const listenLimitMs = (referenceMs: number): number => referenceMs * LISTEN_REFERENCE_FACTOR + LISTEN_EXTRA_MS;

export function createShadowCounter(opts: ShadowCounterOptions): ShadowCounter {
  const limitMs = listenLimitMs(opts.referenceMs);
  let count = 0;
  let listening = false;
  let deadline = 0;
  let seenAuto = 0;
  let notified = false;

  const completed = (): boolean => count >= opts.targetCount;
  const state = (): ShadowCounterState => ({
    count,
    target: opts.targetCount,
    listening,
    completed: completed(),
  });
  const add = (n: number): void => {
    count = Math.min(opts.targetCount, count + n);
    if (completed()) {
      listening = false;
      if (!notified) {
        notified = true;
        opts.onComplete?.();
      }
    }
  };

  return {
    startListening(): void {
      if (completed()) return;
      listening = true;
      seenAuto = 0;
      deadline = opts.now() + limitMs;
    },
    reportAutoCount(utterances: number): ShadowCounterState {
      if (listening && utterances > seenAuto) {
        const delta = utterances - seenAuto;
        seenAuto = utterances;
        deadline = opts.now() + limitMs;
        add(delta);
      }
      return state();
    },
    tick(): ShadowCounterState {
      if (listening && opts.now() >= deadline) listening = false;
      return state();
    },
    addManual(): ShadowCounterState {
      add(1);
      return state();
    },
    stopListening(): void {
      listening = false;
    },
    getState: state,
  };
}
