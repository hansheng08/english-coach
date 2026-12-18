// 結果頁的用字（T-042b）。DESIGN §8、`evening.md` 寫出的句子照用；沒寫的列在 docs/reports/T-042b.md「需要設計補的字」。
import { SLOT_STEPS } from '@english-coach/contracts';
import type { Slot } from '@english-coach/contracts';
import type { M2Milestone } from './EveningResultData';

/** 規格有寫的句子。 */
export const ALL_DONE_TITLE = '今天三段都完成了';
export const ALL_OPENED_TITLE = '今天三段都打開了';
export const MISSED_LINE = '這次沒講到，下次再試';
export const HIT_LABEL = '講出';
export const SKIPPED_LABEL = '有跳過';
export const HOME_LABEL = '回今天';

export const SLOT_NAMES: Readonly<Record<Slot, string>> = { morning: '早上', noon: '中午', evening: '晚上' };

/** 三段步驟的名稱（和首頁列的名稱同一份文字，不 import 其他 feature）。 */
export const STEP_LABELS: Readonly<Record<string, string>> = {
  reading: '讀新聞並跟唸 5 句',
  shadowing: '跟讀闖關 5 句',
  cards: '複習字卡',
  first_answer: '錄音回答今晚題目',
  rewrite_shadow: '看診斷、勾選升級語塊',
  no_script: '跟讀改寫版，再無稿重答',
};

export const MILESTONES: Readonly<Record<M2Milestone, { readonly label: string; readonly title: string; readonly body: string }>> = {
  15: { label: 'M2 第一個刻度', title: 'Mastered 跨過 15 個', body: 'M2 的目標是第 4 週 15 個。下一個刻度：第 12 週 60 個。' },
  60: { label: 'M2 第二個刻度', title: 'Mastered 跨過 60 個', body: 'M2 的目標是第 12 週 60 個，兩個刻度都過了。' },
};

export const promotedLine = (chunk: string): string => `『${chunk}』講出來了，升到 Mastered。`;

/** 「早上 2／2 步、中午 N／N 張、晚上 3／3 步。」；中午張數讀不到時改寫步數。 */
export function allDoneLine(noonCount: number | null): string {
  const morning = SLOT_STEPS.morning.length;
  const evening = SLOT_STEPS.evening.length;
  const noon = noonCount === null ? `${String(SLOT_STEPS.noon.length)}／${String(SLOT_STEPS.noon.length)} 步` : `${String(noonCount)}／${String(noonCount)} 張`;
  return `早上 ${String(morning)}／${String(morning)} 步、中午 ${noon}、晚上 ${String(evening)}／${String(evening)} 步。`;
}

/** 以下規格沒寫，等設計補字。 */
export const RESULT_TITLE_PENDING = '整理今天的結果';
export const RESULT_TITLE_FALLBACK = '晚上完成了';
export const RESULT_LOADING = '正在讀取這次的結果';
export const NO_TARGETS_LINE = '這次沒有目標語塊。';
export const MASTERED_UNAVAILABLE = 'Mastered 數暫時讀不到。';
export const SKIPPED_STREAK_TAIL = '，連續天數照算。';
export const NOT_FINISHED_LINE = '有一段還沒做完，連續天數照算。';
export const LOAD_FAILED_TITLE = '這次讀不到結果';
