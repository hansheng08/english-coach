// 共用文字檢查（ARCHITECTURE §5.8.1）：C3 中文意思、E1 例句、S1 同義替換、K1 chunk。
// lookup、enrich、checkEnrichItem 都用這一組，規則只有一份。訊息只含規則名稱，不含使用者文字。
import { ChunkTextSchema, err, newsWords, ok, type AppError, type Result } from '@english-coach/contracts';

export const MEANING_ZH_MAX_CHARS = 30;
export const EXAMPLE_MIN_WORDS = 5;
export const EXAMPLE_MAX_WORDS = 25;
export const SYNONYMS_MIN = 2;
export const SYNONYMS_MAX = 4;
export const SYNONYM_MAX_WORDS = 6;

const HAN = /\p{Script=Han}/u;

/** 本檔內部的簡單正規化：toLowerCase、trim、連續空白壓成一個（ARCHITECTURE §4.22.4）。 */
const norm = (text: string): string => text.toLowerCase().trim().replace(/\s+/g, ' ');

const WORD_CHAR = /[\p{L}\p{N}']/u;

/** 正規化後的 text 含 chunk，且前後不是字母、數字或撇號（避免 overtake 之類的子字串）。 */
function containsChunk(text: string, chunk: string): boolean {
  const hay = norm(text);
  const needle = norm(chunk);
  if (needle === '') return false;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
    const before = i === 0 ? '' : (hay[i - 1] ?? '');
    const after = hay[i + needle.length] ?? '';
    if (!WORD_CHAR.test(before) && !WORD_CHAR.test(after)) return true;
  }
  return false;
}

const fail = (path: string, message: string): Result<never, AppError> =>
  err({ kind: 'validation', message: 'text rule failed', issues: [{ path, message }] });

/** C3：trim 後 1～30 字元（code point）、至少 1 個漢字。回傳 trim 後的值。 */
export function checkMeaningZh(text: string): Result<string, AppError> {
  const t = text.trim();
  const length = Array.from(t).length;
  if (length < 1 || length > MEANING_ZH_MAX_CHARS) return fail('meaning_zh', 'C3 length');
  if (!HAN.test(t)) return fail('meaning_zh', 'C3 needs a Han character');
  return ok(t);
}

/** E1：trim 後 5～25 個字、沒有「/」與換行、正規化後含 chunk。回傳 trim 後的值。 */
export function checkExampleEn(text: string, chunk: string): Result<string, AppError> {
  const t = text.trim();
  const words = newsWords(t).length;
  if (words < EXAMPLE_MIN_WORDS || words > EXAMPLE_MAX_WORDS) return fail('example_en', 'E1 word count');
  if (t.includes('/') || /[\r\n]/.test(t)) return fail('example_en', 'E1 no slash or newline');
  if (!containsChunk(t, chunk)) return fail('example_en', 'E1 must contain the chunk');
  return ok(t);
}

/** S1：2～4 個；每個 trim 後 1～6 個字；正規化後不等於 chunk、彼此不重複。回傳 trim 後的清單。 */
export function checkSynonyms(list: readonly string[], chunk: string): Result<readonly string[], AppError> {
  if (list.length < SYNONYMS_MIN || list.length > SYNONYMS_MAX) return fail('synonyms', 'S1 count');
  const own = norm(chunk);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of list) {
    const t = s.trim();
    const words = newsWords(t).length;
    if (words < 1 || words > SYNONYM_MAX_WORDS) return fail('synonyms', 'S1 word count');
    const key = norm(t);
    if (key === own) return fail('synonyms', 'S1 must differ from the chunk');
    if (seen.has(key)) return fail('synonyms', 'S1 must be unique');
    seen.add(key);
    out.push(t);
  }
  return ok(out);
}

const KEEP_CHARS = /^[A-Za-z0-9'-]+$/;
const HAS_DIGIT = /[0-9]/;
const HAS_LETTER = /[A-Za-z]/;
const PUNCT_OR_SYMBOL = /^[\p{P}\p{S}]$/u;

/** 把標點與符號從字頭尾去掉（以 code point 計），但 `'` 與 `-` 保留（頭尾也留）。 */
function trimEdges(word: string): string {
  const chars = Array.from(word);
  const isEdge = (ch: string | undefined): boolean => ch !== undefined && ch !== "'" && ch !== '-' && PUNCT_OR_SYMBOL.test(ch);
  let start = 0;
  let end = chars.length;
  while (start < end && isEdge(chars[start])) start += 1;
  while (end > start && isEdge(chars[end - 1])) end -= 1;
  return chars.slice(start, end).join('');
}

/**
 * 反白文字 → 收錄用的 chunk（ARCHITECTURE §4.22.11，方案 A）。整理不出符合 K1 的結果時回 `null`。
 * 步驟：彎撇號換 `'`；以空白切字；去字頭尾標點與符號（`'`、`-` 保留）；
 * 剩下的字若含 `[A-Za-z0-9'-]` 以外的字元 → `null`；含數字但沒有字母的字 → `null`（ADR-025，第 5a 步）；只由 `'`、`-` 組成的字丟掉；沒有字 → `null`；以單一空白接回。
 */
export function toChunkText(selection: string): string | null {
  const words: string[] = [];
  for (const raw of selection.replace(/[‘’]/gu, "'").split(/\s+/u)) {
    if (raw === '') continue;
    const word = trimEdges(raw);
    if (word === '') continue;
    if (!KEEP_CHARS.test(word)) return null;
    if (!HAS_LETTER.test(word)) {
      if (HAS_DIGIT.test(word)) return null;
      continue;
    }
    words.push(word);
  }
  return words.length === 0 ? null : words.join(' ');
}

/** K1：§4.7 的 chunk 格式（`ChunkTextSchema`）。 */
export function checkChunk(text: string): Result<string, AppError> {
  return ChunkTextSchema.safeParse(text).success && text.length > 0 ? ok(text) : fail('chunk', 'K1 format');
}
