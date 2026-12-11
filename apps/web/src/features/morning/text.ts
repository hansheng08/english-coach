import { stripBreaks } from '@english-coach/contracts';
import type { NewsChunk } from '@english-coach/contracts';

/** 一句裡的一段：`chunkIndex` 不是 `null` 時，這段是第 N 個語塊（點狀底線）。 */
export type Piece = { readonly text: string; readonly chunkIndex: number | null };

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 語塊在（已去掉「/」的）句子裡的位置：不分大小寫、整詞比對；找不到回 `null`。 */
function locate(text: string, chunk: string): { readonly start: number; readonly end: number } | null {
  const words = chunk.split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return null;
  const re = new RegExp(`(?<![\\p{L}\\p{N}'-])${words.map(escapeRegex).join('\\s+')}(?![\\p{L}\\p{N}'-])`, 'iu');
  const m = re.exec(text);
  return m === null ? null : { start: m.index, end: m.index + m[0].length };
}

/** 把第 `sentenceIndex` 句（去掉「/」）切成一般文字與語塊，語塊不重疊。 */
export function piecesOf(sentence: string, sentenceIndex: number, chunks: readonly NewsChunk[]): readonly Piece[] {
  const text = stripBreaks(sentence);
  const found = chunks
    .map((c, chunkIndex) => ({ chunkIndex, at: c.sentence_index === sentenceIndex ? locate(text, c.chunk) : null }))
    .flatMap((f) => (f.at === null ? [] : [{ chunkIndex: f.chunkIndex, ...f.at }]))
    .sort((a, b) => a.start - b.start);
  const pieces: Piece[] = [];
  let cursor = 0;
  for (const f of found) {
    if (f.start < cursor) continue;
    if (f.start > cursor) pieces.push({ text: text.slice(cursor, f.start), chunkIndex: null });
    pieces.push({ text: text.slice(f.start, f.end), chunkIndex: f.chunkIndex });
    cursor = f.end;
  }
  if (cursor < text.length) pieces.push({ text: text.slice(cursor), chunkIndex: null });
  return pieces;
}

/** 台北日期的「M/D」。 */
export function monthDay(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric' }).formatToParts(date);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('month')}/${part('day')}`;
}
