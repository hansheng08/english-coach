// 診斷頁的逐句對照（ARCHITECTURE §4.16.1「逐句對照」）：照 `senior[]` 逐列對齊，左欄是逐字稿裡被那一句蓋到的字。
// 純函式：不讀時鐘、不改輸入。
import type { DiagnosisMark, SeniorSentence } from '@english-coach/contracts';

export type MarkType = DiagnosisMark['type'];

/** 左欄的一段：連續的字，同一個標記（或都沒有標記）。 */
export type Piece = {
  readonly text: string;
  readonly mark: { readonly type: MarkType; readonly suggestion: string | null } | null;
};

export type AlignedRow = {
  /** 左欄；空陣列＝這列沒有對應的原句（`source` 為 null）。 */
  readonly left: readonly Piece[];
  /** 右欄 Senior 版；`null`＝這列是沒被任何一句蓋到的字。 */
  readonly senior: string | null;
};

/** 一段字 `[start, end)` 依標記切成連續的片段；兩個標記蓋到同一個字時，取 `marks` 裡排在前面的那個。 */
function piecesOf(words: readonly string[], marks: readonly DiagnosisMark[], start: number, end: number): readonly Piece[] {
  const pieces: { text: string[]; markIndex: number }[] = [];
  for (let i = Math.max(0, start); i < Math.min(words.length, end); i += 1) {
    const markIndex = marks.findIndex((m) => i >= m.span.start && i < m.span.end);
    const last = pieces[pieces.length - 1];
    const word = words[i] ?? '';
    if (last !== undefined && last.markIndex === markIndex) last.text.push(word);
    else pieces.push({ text: [word], markIndex });
  }
  return pieces.map((p) => {
    const mark = p.markIndex < 0 ? undefined : marks[p.markIndex];
    return { text: p.text.join(' '), mark: mark === undefined ? null : { type: mark.type, suggestion: mark.suggestion } };
  });
}

/**
 * 每個 `senior[i]` 一列：`source` 非 null 時左欄放 `words[source.start..source.end)`，`source` 為 null 時左欄留空；
 * 沒被任何 `source` 蓋到的字（開頭、兩句之間、結尾）自成一列，右欄為 `null`，所以逐字稿的字一個也不會漏。
 */
export function alignRows(words: readonly string[], marks: readonly DiagnosisMark[], senior: readonly SeniorSentence[]): readonly AlignedRow[] {
  const rows: AlignedRow[] = [];
  let cursor = 0;
  const flushUncovered = (until: number): void => {
    if (until > cursor) rows.push({ left: piecesOf(words, marks, cursor, until), senior: null });
  };
  for (const sentence of senior) {
    const { source } = sentence;
    if (source === null) {
      rows.push({ left: [], senior: sentence.text });
      continue;
    }
    flushUncovered(source.start);
    rows.push({ left: piecesOf(words, marks, source.start, source.end), senior: sentence.text });
    cursor = Math.max(cursor, source.end);
  }
  flushUncovered(words.length);
  return rows;
}
