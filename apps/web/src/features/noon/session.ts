import type { Card, CardId, DailyPlan, NoonItem } from '@english-coach/contracts';
import { selectNoonMode } from '@english-coach/domain';
import type { NoonList } from '../../ui/noon-list';
import type { NoonMode } from '@english-coach/domain';

// 中午複習的組成（ARCHITECTURE §4.13.1、§4.14.5）。純函式：不讀時鐘、不讀亂數、不丟例外。

/** `DailyPlan` 中 `status` 為 `ready` 的那一種（contracts 沒有這個名字，不加進 contracts）。 */
export type ReadyPlan = Extract<DailyPlan, { readonly status: 'ready' }>;

export type NoonCardView = {
  readonly card: Card;
  readonly item: NoonItem;
  readonly mode: Exclude<NoonMode, 'postpone'>;
};

/** 只寫卡片 id、不寫任何卡片文字（CLAUDE.md §5 第 9 點）。 */
const defaultLog = (line: string): void => {
  console.warn(line);
};

/**
 * 照 `card_ids` 的順序組出今天要出的題：跳過今天已評過的卡；`noon_items` 找不到對應項目的卡、
 * 讀不到的卡、`selectNoonMode` 回 `postpone` 的卡都不出題（後兩者正常不會在 `card_ids` 裡，出現了就寫一行 log）。
 */
export function buildNoonSession(
  plan: NoonList,
  cards: readonly Card[],
  reviewed: readonly CardId[],
  log: (line: string) => void = defaultLog,
): readonly NoonCardView[] {
  const reviewedIds = new Set<string>(reviewed);
  const cardById = new Map<string, Card>(cards.map((card) => [card.id, card]));
  const itemById = new Map<string, NoonItem>(plan.noonItems.map((item) => [item.card_id, item]));
  const views: NoonCardView[] = [];
  for (const id of plan.cardIds) {
    if (reviewedIds.has(id)) continue;
    const card = cardById.get(id);
    const item = itemById.get(id);
    if (card === undefined || item === undefined) {
      log(`noon: skip ${id} (missing ${card === undefined ? 'card' : 'noon item'})`);
      continue;
    }
    const mode = selectNoonMode({ state: card.schedule.state, exampleEn: card.exampleEn, meaningZh: card.meaningZh }, item);
    if (mode === 'postpone') {
      log(`noon: skip ${id} (postpone)`);
      continue;
    }
    views.push({ card, item, mode });
  }
  return views;
}

export type NoonComposition = { readonly dueOld: number; readonly newCards: number };

/** 「到期舊卡」＝載入時 `schedule.dueDate` 不是 null 的卡；「新卡」＝是 null 的卡（`noon.md` §2）。 */
export function noonComposition(cards: readonly Card[]): NoonComposition {
  const newCards = cards.filter((card) => card.schedule.dueDate === null).length;
  return { dueOld: cards.length - newCards, newCards };
}

/** 排出的文字序列等於 `blocks` 原順序就算對（重複的塊放哪個都可以）。 */
export function isOrderCorrect(placed: readonly string[], blocks: readonly string[]): boolean {
  return placed.length === blocks.length && placed.every((text, i) => text === blocks[i]);
}

/** 亂數由 `crypto.getRandomValues` 產生（§4.14.4）；測試用假的 `getRandomValues`。 */
export function randomSeed(): number {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0] ?? 0;
}
