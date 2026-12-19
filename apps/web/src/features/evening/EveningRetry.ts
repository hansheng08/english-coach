// 晚上步驟失敗後的重送邏輯（T-043b；ARCHITECTURE §4.16.3、§6 第 3～4 點）。
// 只重送給同一個供應商（AC-25）：這裡不選供應商、不換方案；伺服器依 `settings` 決定。
import { ApiErrorBodySchema, err, ok, toApiErrorBody } from '@english-coach/contracts';
import type { AnswerId, ApiErrorBody, AppError, Result, RetryResponse } from '@english-coach/contracts';
import type { ApiClient, EveningFirstAnswer } from '../../api/client';
import type { PendingRecordingStore } from '../../storage/pending-recordings';
import type { ErrorView } from './EveningMessages';

/** 失敗的步驟（`evening_answer.failure.step`）；`chunks` 屬跟讀頁，不在這裡處理。 */
export type RetryStep = 'upload' | 'stt' | 'diagnose';

export type RetryInfo = {
  readonly error: ApiErrorBody['error'];
  readonly step: RetryStep;
  /** 伺服器已有這一列（failed）就是它的 id；錄音還沒送到伺服器是 `null`。 */
  readonly answerId: AnswerId | null;
  /** 這台裝置 IndexedDB 裡那段錄音的 id（也是上傳路徑的檔名）；沒有保留錄音是 `null`。 */
  readonly uploadId: string | null;
  /** 可以重送的時間（毫秒）；沒有 `retryAfterSec` 是 `null`。 */
  readonly dueAtMs: number | null;
  /** `true`＝使用者之後回來看到的（首頁「待重送」或已重送過一次）；`false`＝剛剛才失敗。 */
  readonly restored: boolean;
};

const RETRY_STEPS: readonly string[] = ['upload', 'stt', 'diagnose'];

const dueOf = (error: ApiErrorBody['error'], fromMs: number): number | null =>
  error.retryAfterSec === undefined ? null : fromMs + error.retryAfterSec * 1000;

/** 剛剛才失敗的錯誤（這次呼叫收到的）。`retryAfterSec` 從現在起算。 */
export function infoFromError(
  error: AppError,
  parts: { readonly step: RetryStep; readonly answerId: AnswerId | null; readonly uploadId: string | null },
  nowMs: number,
  restored = false,
): RetryInfo {
  const body = toApiErrorBody(error).error;
  return { error: body, ...parts, dueAtMs: dueOf(body, nowMs), restored };
}

/** 伺服器留下的 failed 列 → 重送資訊；`failure` 讀不出來、或失敗的是 `chunks`（跟讀頁處理）回 `null`。 */
export function infoFromRow(row: EveningFirstAnswer, uploadId: string | null): RetryInfo | null {
  if (row.status !== 'failed') return null;
  const failure = row.failure;
  const step = failure?.['step'];
  if (typeof step !== 'string') return null;
  if (!RETRY_STEPS.includes(step)) return null;
  const parsed = ApiErrorBodySchema.shape.error.safeParse(failure?.['error']);
  const error: ApiErrorBody['error'] = parsed.success ? parsed.data : { kind: 'internal', message: 'unreadable failure', retryable: true };
  const failedAtRaw: unknown = failure?.['failed_at'];
  const failedAt = typeof failedAtRaw === 'string' ? Date.parse(failedAtRaw) : Number.NaN;
  const retryStep: RetryStep = step === 'upload' ? 'upload' : step === 'diagnose' ? 'diagnose' : 'stt';
  return {
    error,
    step: retryStep,
    answerId: row.id,
    uploadId,
    dueAtMs: Number.isNaN(failedAt) ? null : dueOf(error, failedAt),
    restored: true,
  };
}

/** 剩餘秒數（無條件進位）；沒有時間或已到＝0。 */
export function remainingSec(dueAtMs: number | null, nowMs: number): number {
  return dueAtMs === null ? 0 : Math.max(0, Math.ceil((dueAtMs - nowMs) / 1000));
}

export type CardActions = {
  readonly primary:
    | { readonly kind: 'link'; readonly label: string; readonly to: string }
    | { readonly kind: 'retry'; readonly label: string; readonly waitSec: number };
  readonly secondary?: { readonly label: string; readonly to: string };
};

/**
 * 按鈕照 `errors.md` §2：
 * - `rate_limited`／`unavailable`／`timeout`／`invalid_response`：「重送」（`rate_limited` 倒數結束前停用）；
 * - `quota_exhausted`、`storage_failed`：剛失敗時「稍後重送」連回今天；使用者回來（`restored`）或到了可重送時間，改成「重送」；
 * - 其他（到設定、回今天等）維持 `view` 的連結。
 * 沒有錄音也沒有伺服器那一列（沒東西可重送）時一律是 `view` 的連結。
 */
export function cardActions(info: RetryInfo | null, view: ErrorView, nowMs: number): CardActions {
  const link: CardActions['primary'] = { kind: 'link', label: view.primary.label, to: view.primary.to };
  const base: CardActions = view.secondary === undefined ? { primary: link } : { primary: link, secondary: view.secondary };
  if (info === null || (info.answerId === null && info.uploadId === null)) return base;
  const waitSec = remainingSec(info.dueAtMs, nowMs);
  const retry: CardActions['primary'] = { kind: 'retry', label: '重送', waitSec };
  switch (info.error.kind) {
    case 'rate_limited':
    case 'unavailable':
    case 'timeout':
    case 'invalid_response':
      return { ...base, primary: retry };
    case 'quota_exhausted':
    case 'storage_failed':
      return info.restored || (info.dueAtMs !== null && waitSec === 0) ? { ...base, primary: retry } : base;
    case 'auth':
    case 'region_blocked':
    case 'not_configured':
    case 'paid_not_allowed':
    case 'validation':
    case 'unauthenticated':
    case 'not_found':
    case 'conflict':
    case 'db_failed':
    case 'news_unavailable':
    case 'plan_not_ready':
    case 'internal':
      return base;
    default: {
      const unreachable: never = info.error.kind;
      return unreachable;
    }
  }
}

export type RedoDeps = {
  readonly client: Pick<ApiClient, 'retryAnswer' | 'uploadEveningAudio'>;
  /** 這台裝置的錄音；診斷頁沒有錄音可重傳，傳 `null`。 */
  readonly store: PendingRecordingStore | null;
};

/**
 * 重送一筆伺服器已有的 failed 列（§4.16.3 重做表、§6 第 3 點）：
 * `upload` 先把 IndexedDB 的錄音重傳到同一個路徑，再呼叫 `/retry`；`stt` 成功之後才刪 IndexedDB 的錄音；任何一步失敗，錄音都留著。
 */
export async function redoAnswer(deps: RedoDeps, info: RetryInfo & { readonly answerId: AnswerId }): Promise<Result<RetryResponse, AppError>> {
  const { uploadId } = info;
  if (info.step === 'upload') {
    if (uploadId === null || deps.store === null) return err({ kind: 'storage_failed', op: 'upload', message: 'no recording is kept on this device' });
    const found = await deps.store.get(uploadId);
    if (!found.ok || found.value === null) return err({ kind: 'storage_failed', op: 'upload', message: 'could not read the pending recording' });
    const uploaded = await deps.client.uploadEveningAudio(uploadId, found.value.audio);
    if (!uploaded.ok) return uploaded;
  }
  const redone = await deps.client.retryAnswer(info.answerId);
  if (!redone.ok) return redone;
  if (redone.value.step === 'stt' && uploadId !== null && deps.store !== null) await deps.store.remove(uploadId);
  return ok(redone.value);
}
