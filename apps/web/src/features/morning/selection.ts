import { stripBreaks } from '@english-coach/contracts';
import type { NewsChunk } from '@english-coach/contracts';
import { toChunkText } from '@english-coach/domain';

/** 選取停下多久才查（`morning.md` 增補 §1，不確定 3：起始值）。 */
export const LOOKUP_DEBOUNCE_MS = 500;
/** lookup 收 1～80 字元（ARCHITECTURE §5.8.2）。 */
export const LOOKUP_MAX_CHARS = 80;
/** 查詢超過這麼久沒回就當失敗（`morning.md` 增補 §1「逾時 5 秒」）。 */
export const LOOKUP_TIMEOUT_MS = 5_000;
/** 滑鼠版小卡：選取下方 10px；離視窗底不到 180px 時翻到上方。 */
export const CARD_GAP_PX = 10;
export const CARD_FLIP_BELOW_PX = 180;
export const CARD_WIDTH_PX = 340;
/** 寬度不到這個值一律用底部查詢列。 */
export const WIDE_MIN_PX = 900;

const EDGE = /^[\p{P}\p{S}]$/u;

/** 去掉字頭尾的標點與符號（`'`、`-` 保留）。 */
function trimWord(word: string): string {
  const chars = Array.from(word);
  const isEdge = (ch: string | undefined): boolean => ch !== undefined && ch !== "'" && ch !== '-' && EDGE.test(ch);
  let start = 0;
  let end = chars.length;
  while (start < end && isEdge(chars[start])) start += 1;
  while (end > start && isEdge(chars[end - 1])) end -= 1;
  return chars.slice(start, end).join('');
}

/** 送出前的整理（增補 §1「選取的整理與限制」第 1 點）：彎撇號換 `'`、換行與連續空白合成一個空白、去頭尾空白與標點。 */
export function tidySelection(raw: string): string {
  return raw
    .replace(/[‘’]/gu, "'")
    .split(/\s+/u)
    .map(trimWord)
    .filter((w) => w !== '')
    .join(' ');
}

export type Anchor = {
  /** 相對於閱讀版面（`position: relative`）的座標。 */
  readonly left: number;
  readonly top: number;
  /** 選取下方放不下（離視窗底 < 180px）時翻到上方：`top` 是選取的上緣，卡片用 `translateY(-100%)`。 */
  readonly above: boolean;
};

/** 一次反白整理後的結果。`text` 是畫面顯示、也是實際查與收的字；`chunk` 是 `toChunkText` 的結果（`null`＝收錄要停用）。 */
export type SelectionTarget = {
  readonly id: number;
  readonly text: string;
  readonly chunk: string | null;
  readonly tooLong: boolean;
  /** 選取起點所在的整句（去掉「/」）。 */
  readonly sentence: string;
  readonly touch: boolean;
  readonly anchor: Anchor;
};

export type SelectionRead = {
  readonly text: string;
  readonly chunk: string | null;
  readonly sentence: string;
  readonly rect: { readonly left: number; readonly top: number; readonly bottom: number };
};

function sentenceIndexOf(node: Node | null, root: HTMLElement): number | null {
  let cur: Node | null = node;
  while (cur !== null && cur !== root) {
    if (cur instanceof HTMLElement && cur.dataset['sentence'] !== undefined) {
      const n = Number(cur.dataset['sentence']);
      return Number.isInteger(n) ? n : null;
    }
    cur = cur.parentNode;
  }
  return null;
}

/**
 * 讀目前的選取：只限文章內文（`root`）、整理後不是空的、也不是剛好某個已標出的語塊；否則回 `null`。
 * 選取範圍的所在整句＝起點所在的那一句。
 */
export function readSelection(
  selection: Selection | null,
  root: HTMLElement | null,
  sentences: readonly string[],
  chunks: readonly NewsChunk[],
): SelectionRead | null {
  if (selection === null || root === null || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const tidy = tidySelection(selection.toString());
  if (tidy === '') return null;
  const lower = tidy.toLowerCase();
  if (chunks.some((c) => c.chunk.toLowerCase() === lower)) return null;
  const index = sentenceIndexOf(range.startContainer, root);
  if (index === null) return null;
  const sentence = stripBreaks(sentences[index] ?? '');
  if (sentence === '') return null;
  const rect = typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
  const chunk = toChunkText(tidy);
  return {
    text: chunk ?? tidy,
    chunk,
    sentence,
    rect: rect === null ? { left: 0, top: 0, bottom: 0 } : { left: rect.left, top: rect.top, bottom: rect.bottom },
  };
}
