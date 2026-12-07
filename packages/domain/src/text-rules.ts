// 共用文字檢查（ARCHITECTURE §5.8.1）：C3 中文意思、E1 例句、S1 同義替換、K1 chunk。
// lookup、enrich、checkEnrichItem 都用這一組，規則只有一份。訊息只含規則名稱，不含使用者文字。
import { ChunkTextSchema, err, newsWords, ok, type AppError, type Result } from '@english-coach/contracts';
import { detectChunkHits } from './chunk-hit.ts';
import { chunkKey } from './chunk-key.ts';

export const MEANING_ZH_MAX_CHARS = 30;
export const EXAMPLE_MIN_WORDS = 5;
export const EXAMPLE_MAX_WORDS = 25;
export const SYNONYMS_MIN = 2;
export const SYNONYMS_MAX = 4;
export const SYNONYM_MAX_WORDS = 6;

const HAN = /\p{Script=Han}/u;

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

/** E1：trim 後 5～25 個字、沒有「/」與換行、`detectChunkHits` 對 chunk 是 `full`。回傳 trim 後的值。 */
export function checkExampleEn(text: string, chunk: string): Result<string, AppError> {
  const t = text.trim();
  const words = newsWords(t).length;
  if (words < EXAMPLE_MIN_WORDS || words > EXAMPLE_MAX_WORDS) return fail('example_en', 'E1 word count');
  if (t.includes('/') || /[\r\n]/.test(t)) return fail('example_en', 'E1 no slash or newline');
  const hit = detectChunkHits(t, [chunk])[0];
  if (hit === undefined || hit.level !== 'full') return fail('example_en', 'E1 must contain the chunk');
  return ok(t);
}

/** S1：2～4 個；每個 trim 後 1～6 個字；正規化後不等於 chunk、彼此不重複。回傳 trim 後的清單。 */
export function checkSynonyms(list: readonly string[], chunk: string): Result<readonly string[], AppError> {
  if (list.length < SYNONYMS_MIN || list.length > SYNONYMS_MAX) return fail('synonyms', 'S1 count');
  const own = chunkKey(chunk);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of list) {
    const t = s.trim();
    const words = newsWords(t).length;
    if (words < 1 || words > SYNONYM_MAX_WORDS) return fail('synonyms', 'S1 word count');
    const key = chunkKey(t);
    if (key === own) return fail('synonyms', 'S1 must differ from the chunk');
    if (seen.has(key)) return fail('synonyms', 'S1 must be unique');
    seen.add(key);
    out.push(t);
  }
  return ok(out);
}

/** K1：§4.7 的 chunk 格式（`ChunkTextSchema`）。 */
export function checkChunk(text: string): Result<string, AppError> {
  return ChunkTextSchema.safeParse(text).success && text.length > 0 ? ok(text) : fail('chunk', 'K1 format');
}
