// 跟讀闖關頁的純邏輯（T-031）：不碰 React、不碰瀏覽器。
import { stripBreaks } from '@english-coach/contracts';
import type { AppError, NewsChunk, ShadowItem, ShadowResult } from '@english-coach/contracts';
import { SHADOW_MIN_ACCURACY, SHADOW_MIN_SPEED_RATIO } from '@english-coach/domain';
import type { RecordError } from '../../audio/recorder';
import { lookupReason } from './collect';

/** 錄音短於這個長度不送出（T-031 AC-T31-9）。 */
export const MIN_RECORDING_MS = 300;

/** 一句之內的畫面狀態；原音與跟唸階段在 `ChallengeSentence` 另算。 */
export type AttemptView =
  | { readonly kind: 'ready' }
  | { readonly kind: 'starting' }
  | { readonly kind: 'recording' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'result'; readonly result: ShadowResult }
  | { readonly kind: 'failed'; readonly error: AppError; readonly settingsFailed: string | null }
  | { readonly kind: 'mic'; readonly reason: MicFailure };

export type MicFailure = 'permission_denied' | 'no_microphone' | 'unavailable';

/** 錄音器的錯誤 → 麥克風狀態；`cancelled` 不是失敗（回 `null`）。 */
export function micFailureOf(error: RecordError): MicFailure | null {
  switch (error.reason) {
    case 'permission_denied':
      return 'permission_denied';
    case 'no_microphone':
      return 'no_microphone';
    case 'cancelled':
      return null;
    case 'unsupported':
    case 'failed':
      return 'unavailable';
    default: {
      const unreachable: never = error.reason;
      return unreachable;
    }
  }
}

/** 錄音階段不能手動帶過的原因句（TechLead 擬，列在報告「需要設計補的字」）。 */
export const MIC_RECORD_NOTICE = '麥克風沒開，跟讀闖關要錄音才能過關。';

/** 被拒或找不到時才放「怎麼開麥克風」（TC-6）。 */
export const micRecordHasHelp = (reason: MicFailure): boolean => reason === 'permission_denied' || reason === 'no_microphone';

/** 「怎麼開麥克風」說明裡的情境一句。 */
export const MIC_HELP_NOTE = '跟讀闖關要錄音才能過關，一定要開麥克風。';

/** 0～1 → 「92%」；四捨五入只用在顯示，達標一律看 `passed`。 */
export const percent = (ratio: number): string => `${String(Math.round(ratio * 100))}%`;

/** 兩個指標各自的達標（`passed` 為真時兩個都達標；否則看原始數字，不看四捨五入後的百分比）。 */
export function metricsMet(result: ShadowResult): { readonly accuracy: boolean; readonly speed: boolean } {
  if (result.passed) return { accuracy: true, speed: true };
  return { accuracy: result.accuracy >= SHADOW_MIN_ACCURACY, speed: result.speedRatio >= SHADOW_MIN_SPEED_RATIO };
}

/** 評分失敗的原因句：照 errors.md §2、§3，能力詞用「評分」（TechLead 決定）。 */
export function scoringReason(error: AppError): string {
  return lookupReason(error).replace('（發音評分）', '（評分）');
}

/** `rate_limited` 的可重送秒數；沒有就是 `null`。 */
export function retryAfterSecOf(error: AppError): number | null {
  if (error.kind !== 'rate_limited') return null;
  return 'retryAfterSec' in error && typeof error.retryAfterSec === 'number' ? error.retryAfterSec : null;
}

/** 這一句的核心語塊：新聞句才找得到（`sentence_index` 指到本句）；改寫句與找不到的句子回 `null`。 */
export function coreChunkOf(item: ShadowItem, sentences: readonly string[], chunks: readonly NewsChunk[]): NewsChunk | null {
  if (item.source !== 'news') return null;
  const wanted = stripBreaks(item.text);
  return chunks.find((c) => stripBreaks(sentences[c.sentence_index] ?? '') === wanted) ?? null;
}

/** 跟唸列狀態列的小字句名：核心語塊，沒有就取句首四個字。 */
export function sentenceLabel(item: ShadowItem, core: NewsChunk | null): string {
  return core?.chunk ?? stripBreaks(item.text).split(' ').slice(0, 4).join(' ');
}

/** 錄音時間 `m:ss`。 */
export function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60))}:${String(total % 60).padStart(2, '0')}`;
}
