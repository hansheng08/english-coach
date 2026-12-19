import {
  AnswerFailureSchema,
  AnswerIdSchema,
  EVENING_AUDIO_MAX_BYTES,
  httpStatusOf,
  RetryResponseSchema,
  StoragePathSchema,
  toApiErrorBody,
  type AnswerFailure,
  type AnswerId,
  type AppError,
  type RetryResponse,
} from '@english-coach/contracts';
import type { AuthContext } from '../_shared/db/auth.ts';
import type { EveningStore, RetryRow, RetryWrite } from '../_shared/db/evening-store.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import {
  diagnoseStoredAnswer,
  masterCards,
  scoreAnswerChunks,
  toDiagnoseResponse,
  transcribeAnswerAudio,
  type StepDeps,
  type StepFailure,
} from '../_shared/evening/steps.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { FILLER_RULES_CONFIG } from './evening/filler-config.ts';
import { EVENING_STT_PROMPT, EVENING_STT_TIMEOUT_MS } from './evening/stt-prompt.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type RetryRouteDeps = {
  readonly now: () => Date;
  readonly eveningStore: (ctx: AuthContext) => EveningStore;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  readonly providers: Registry;
  /** 單行 log，不含逐字稿、路徑、id、金鑰或錯誤訊息。 */
  readonly log: (line: string) => void;
  readonly params?: Readonly<Record<string, string>>;
};
type RetryRoute = (req: Request, ctx: AuthContext, deps: RetryRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

const dbFailed = (message: string): AppError => ({ kind: 'db_failed', message });
const notFound = (): AppError => ({ kind: 'not_found', entity: 'answer', message: 'answer not found' });
const conflict = (answerId: AnswerId, message: string): AppError => ({ kind: 'conflict', entity: 'answer', message, answerId });

/** 重做成功的結果；`write` 是寫進列的欄位，`response` 是回給前端的內容。 */
type Redone = { readonly write: RetryWrite; readonly response: RetryResponse };
/** 重做失敗：`record` 為 true 時把新的 `failure` 寫進列（`attempt` + 1）。 */
type RedoFailure = StepFailure;

const redoFailed = (error: AppError, record: boolean): { readonly ok: false; readonly error: RedoFailure } => ({
  ok: false,
  error: { error, record },
});

/** `upload`、`stt`：從 `audio_path` 重讀錄音，用現在的 `settings.stt` 重轉（§4.16.3 重做表）。 */
async function redoStt(
  deps: StepDeps,
  row: RetryRow,
): Promise<{ readonly ok: true; readonly value: Redone } | { readonly ok: false; readonly error: RedoFailure }> {
  const path = StoragePathSchema.safeParse(row.audioPath);
  if (!path.success) return redoFailed(dbFailed('stored audio path is invalid'), false);
  const downloaded = await deps.store.download(path.data);
  if (!downloaded.ok) return redoFailed(downloaded.error, true);
  const bytes = downloaded.value;
  if (bytes.length === 0 || bytes.length > EVENING_AUDIO_MAX_BYTES) {
    return redoFailed(
      {
        kind: 'validation',
        message: 'invalid request',
        issues: [{ path: 'audio', message: bytes.length === 0 ? 'audio is empty' : 'audio is too large' }],
      },
      false,
    );
  }
  const stt = await transcribeAnswerAudio(deps, bytes, { prompt: EVENING_STT_PROMPT, timeoutMs: EVENING_STT_TIMEOUT_MS });
  if (!stt.ok) return { ok: false, error: stt.error };
  const t = stt.value;
  return {
    ok: true,
    value: {
      write: { step: 'stt', transcript: t.text, wordTimings: t.words, speechDurationMs: t.speechDurationMs, sttProvider: t.sttProvider },
      response: { step: 'stt', result: { answerId: row.id, transcript: t.text } },
    },
  };
}

/** `diagnose`：逐字稿已存好，不重轉；用現在的 `settings.llm` 重新診斷。 */
async function redoDiagnose(
  deps: StepDeps,
  row: RetryRow,
): Promise<{ readonly ok: true; readonly value: Redone } | { readonly ok: false; readonly error: RedoFailure }> {
  if (row.kind === 'no_script') return redoFailed(conflict(row.id, 'a no-script answer has no diagnosis'), false);
  const diagnosed = await diagnoseStoredAnswer(deps, row, FILLER_RULES_CONFIG);
  if (!diagnosed.ok) return { ok: false, error: diagnosed.error };
  const body = toDiagnoseResponse({
    ...row,
    status: 'diagnosed',
    diagnosis: diagnosed.value.diagnosis,
    upgradeChunks: diagnosed.value.upgradeChunks,
    llmModel: diagnosed.value.llmModel,
  });
  if (!body.ok) return redoFailed(body.error, false);
  return { ok: true, value: { write: { step: 'diagnose', ...diagnosed.value }, response: { step: 'diagnose', result: body.value } } };
}

/** 恢復失敗前的狀態（§4.16.6 第 5 點步驟 8）：無稿重答與還沒診斷的首答是 `transcribed`，已診斷的首答是 `diagnosed`。 */
function statusBeforeChunksFailure(row: RetryRow): 'transcribed' | 'diagnosed' {
  if (row.kind === 'no_script') return 'transcribed';
  return row.diagnosis === null || row.diagnosis === undefined ? 'transcribed' : 'diagnosed';
}

/**
 * POST /retry/:answerId（ARCHITECTURE §4.16.3）：讀列 → 404／409／429 → 依 `failure.step` 重做 → 條件式寫入（`status = 'failed'`）。
 * 只打現在 `settings` 選的那一家供應商，不換供應商、不換付費方案（AC-25、ADR-003）；伺服器不設重送次數上限。
 */
export const postRetry: RetryRoute = async (_req, ctx, deps) => {
  const idResult = AnswerIdSchema.safeParse(deps.params?.['answerId']);
  if (!idResult.success) {
    return failure({ kind: 'validation', message: 'unknown route', issues: [{ path: 'route', message: 'unknown route' }] });
  }
  const id = idResult.data;
  const store = deps.eveningStore(ctx);

  const read = await store.readRetryAnswer(id);
  if (!read.ok) return failure(read.error);
  const row = read.value;
  if (row === null) return failure(notFound());
  if (row.status !== 'failed') return failure(conflict(id, 'answer is not failed; nothing to retry'));
  const parsed = AnswerFailureSchema.safeParse(row.failure);
  if (!parsed.success) return failure(dbFailed('stored failure is invalid'));
  const previous: AnswerFailure = parsed.data;
  if (!previous.error.retryable) return failure(conflict(id, 'this failure cannot be retried'));

  const nowMs = deps.now().getTime();
  if (previous.error.retryAfterSec !== undefined) {
    const dueMs = Date.parse(previous.failed_at) + previous.error.retryAfterSec * 1000;
    if (nowMs < dueMs) {
      const body = { error: { ...previous.error, retryAfterSec: Math.ceil((dueMs - nowMs) / 1000) } };
      return new Response(JSON.stringify(body), { status: 429, headers: JSON_HEADERS });
    }
  }

  /** 寫條件式更新回 0 列之後：重讀；列不見 → 404、其他 → 409（別的請求已處理）。 */
  const settleLostWrite = async (): Promise<Response> => {
    const again = await store.readAnswer(id);
    if (!again.ok) return failure(again.error);
    if (again.value === null) return failure(notFound());
    return failure(conflict(id, 'answer changed while retrying'));
  };

  /** 重做失敗：`failure` 整個換成新的，`step` 不變、`attempt` + 1（§4.16.3「失敗時」）。 */
  const failWith = async (e: AppError): Promise<Response> => {
    const next: AnswerFailure = {
      step: previous.step,
      error: toApiErrorBody(e).error,
      failed_at: deps.now().toISOString(),
      attempt: previous.attempt + 1,
    };
    const written = await store.failRetry(id, next);
    if (!written.ok) {
      deps.log('retry kind=db_failed');
      return failure(dbFailed('update evening_answer failed'));
    }
    return written.value ? failure(e) : await settleLostWrite();
  };

  const stepDeps: StepDeps = { now: deps.now, store, settings: deps.settingsStore(ctx), providers: deps.providers, log: deps.log };

  let redone: Redone;
  switch (previous.step) {
    case 'upload':
    case 'stt': {
      const r = await redoStt(stepDeps, row);
      if (!r.ok) return r.error.record ? await failWith(r.error.error) : failure(r.error.error);
      redone = r.value;
      break;
    }
    case 'diagnose': {
      const r = await redoDiagnose(stepDeps, row);
      if (!r.ok) return r.error.record ? await failWith(r.error.error) : failure(r.error.error);
      redone = r.value;
      break;
    }
    case 'chunks': {
      const scored = await scoreAnswerChunks(store, row);
      if (!scored.ok) return failure(scored.error);
      const { hits, score } = scored.value;
      const status = statusBeforeChunksFailure(row);
      const written = await store.completeRetry(id, {
        step: 'chunks',
        status,
        hits: { hits, targetCount: hits.length, fullHitCount: score },
      });
      if (!written.ok) {
        deps.log('retry kind=db_failed');
        return await failWith(dbFailed('update evening_answer failed'));
      }
      if (!written.value) return await settleLostWrite();
      // 列已恢復成非 failed：轉 Mastered 失敗時不再寫 failure，使用者可直接重打 /chunks（§4.16.6 第 5 點）。
      const mastered = await masterCards(store, scored.value.toMaster);
      if (!mastered.ok) {
        deps.log('retry kind=db_failed');
        return failure(mastered.error);
      }
      const body = RetryResponseSchema.safeParse({
        step: 'chunks',
        result: { answerId: id, kind: row.kind, hits, score, targetCount: hits.length, fullHitCount: score },
      });
      if (!body.success) return failure({ kind: 'internal', message: 'retry response failed its own schema' });
      return new Response(JSON.stringify(body.data), { status: 200, headers: JSON_HEADERS });
    }
    default: {
      const unreachable: never = previous.step;
      return unreachable;
    }
  }

  const written = await store.completeRetry(id, redone.write);
  if (!written.ok) {
    deps.log('retry kind=db_failed');
    return await failWith(dbFailed('update evening_answer failed'));
  }
  if (!written.value) return await settleLostWrite();
  const body = RetryResponseSchema.safeParse(redone.response);
  if (!body.success) return failure({ kind: 'internal', message: 'retry response failed its own schema' });
  return new Response(JSON.stringify(body.data), { status: 200, headers: JSON_HEADERS });
};
