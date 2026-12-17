// 跟讀頁：Senior 句裡勾選的升級語塊要用粗底線標出（T-042a；`evening.md`「跟讀改寫版」）。純函式。

export type SentencePart = { readonly text: string; readonly marked: boolean };

/** 把句子依 `chunks` 切成片段；語塊（不分大小寫）在句中第一次出現的位置標記，重疊的後者略過，句中找不到的語塊不標。 */
export function markChunks(sentence: string, chunks: readonly string[]): readonly SentencePart[] {
  const lower = sentence.toLowerCase();
  const ranges: { readonly start: number; readonly end: number }[] = [];
  for (const chunk of chunks) {
    const needle = chunk.toLowerCase();
    const start = needle === '' ? -1 : lower.indexOf(needle);
    if (start >= 0) ranges.push({ start, end: start + needle.length });
  }
  ranges.sort((a, b) => a.start - b.start);
  const parts: SentencePart[] = [];
  let at = 0;
  for (const r of ranges) {
    if (r.start < at) continue;
    if (r.start > at) parts.push({ text: sentence.slice(at, r.start), marked: false });
    parts.push({ text: sentence.slice(r.start, r.end), marked: true });
    at = r.end;
  }
  if (at < sentence.length) parts.push({ text: sentence.slice(at), marked: false });
  return parts;
}
