// 晚上錄音的送出流程（ARCHITECTURE §4.16.0；T-037b 決定 9）：先上傳、再送 JSON，把結果分成四類。
// 依賴全部注入（不 import `api/`）；本層不自動重試、不計時、不顯示文字。
import { AnswerIdSchema, QuestionIdSchema } from '@english-coach/contracts';
import type {
  AnswerId,
  AppError,
  EveningAnswerRequest,
  EveningAnswerResponse,
  Result,
} from '@english-coach/contracts';
import type { PendingRecordingStore } from '../storage/pending-recordings';

export type EveningSubmitOutcome =
  | { kind: 'transcribed'; answerId: AnswerId; transcript: string }
  | { kind: 'needs_retry'; answerId: AnswerId }
  | { kind: 'rejected'; error: AppError }
  | { kind: 'failed'; error: AppError };

export type EveningSubmitDeps = {
  readonly store: PendingRecordingStore;
  readonly uploadEveningAudio: (uploadId: string, audio: ArrayBuffer) => Promise<Result<null, AppError>>;
  readonly submitEveningAnswer: (req: EveningAnswerRequest) => Promise<Result<EveningAnswerResponse, AppError>>;
};

const failed = (message: string): EveningSubmitOutcome => ({ kind: 'failed', error: { kind: 'internal', message } });

export async function submitEveningRecording(deps: EveningSubmitDeps, pendingId: string): Promise<EveningSubmitOutcome> {
  // ① 讀出那筆錄音。
  const found = await deps.store.get(pendingId);
  if (!found.ok) return failed('could not read the pending recording');
  const rec = found.value;
  if (rec === null || rec.kind !== 'evening') return failed('pending recording was not found');
  const questionId = QuestionIdSchema.safeParse(rec.meta['questionId']);
  const kind = rec.meta['kind'];
  if (!questionId.success || (kind !== 'first' && kind !== 'no_script')) return failed('pending recording has no valid question');

  // ② 已有 answerId：伺服器已收過，重送是 /retry 的事（T-043）。
  const known = AnswerIdSchema.safeParse(rec.meta['answerId']);
  if (known.success) return { kind: 'needs_retry', answerId: known.data };

  /** 寫 `meta` 失敗不改變回傳的結果。 */
  const rememberAnswerId = async (answerId: AnswerId): Promise<void> => {
    await deps.store.put({ ...rec, meta: { ...rec.meta, answerId } });
  };

  // ③ 上傳；失敗就不呼叫端點。
  const uploaded = await deps.uploadEveningAudio(rec.id, rec.audio);
  if (!uploaded.ok) return { kind: 'failed', error: uploaded.error };

  // ④ 送出。
  const sent = await deps.submitEveningAnswer({ uploadId: rec.id, questionId: questionId.data, kind });
  if (sent.ok) {
    // ⑤ 200：記下 answerId，再刪掉這筆錄音。
    await rememberAnswerId(sent.value.answerId);
    await deps.store.remove(rec.id);
    return { kind: 'transcribed', answerId: sent.value.answerId, transcript: sent.value.transcript };
  }
  const { error } = sent;
  // ⑥ 409 且有 answerId：伺服器已有這筆（failed 列），之後走 /retry；錄音保留。
  if (error.kind === 'conflict' && error.answerId !== undefined) {
    await rememberAnswerId(error.answerId);
    return { kind: 'needs_retry', answerId: error.answerId };
  }
  // ⑦ 錄音本身不合格（audio 欄位）：不自動再送。
  if (error.kind === 'validation' && error.issues.some((i) => i.path === 'audio')) return { kind: 'rejected', error };
  // ⑧ 其他錯誤：錄音保留，之後用同一個 uploadId 從頭再來。
  return { kind: 'failed', error };
}
