import {
  EVENING_AUDIO_MAX_BYTES,
  EveningAnswerRequestSchema,
  EveningAnswerResponseSchema,
  httpStatusOf,
  StoragePathSchema,
  toApiErrorBody,
  type AnswerFailure,
  type AnswerId,
  type AppError,
  type Result,
  type StoragePath,
} from '@english-coach/contracts';
import type { AuthContext } from '../../_shared/db/auth.ts';
import type { EveningStore } from '../../_shared/db/evening-store.ts';
import type { SettingsStore } from '../../_shared/db/settings-store.ts';
import { transcribeAnswerAudio } from '../../_shared/evening/steps.ts';
import type { Registry } from '../../_shared/providers/registry.ts';
import { EVENING_STT_PROMPT, EVENING_STT_TIMEOUT_MS } from './stt-prompt.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type EveningRouteDeps = {
  readonly now: () => Date;
  readonly eveningStore: (ctx: AuthContext) => EveningStore;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  readonly providers: Registry;
  /** 單行 log，不含逐字稿、路徑、id、金鑰或錯誤訊息（TechLead 決定 9）。 */
  readonly log: (line: string) => void;
};
type EveningRoute = (req: Request, ctx: AuthContext, deps: EveningRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

function answered(answerId: AnswerId, transcript: string): Response {
  const body = EveningAnswerResponseSchema.safeParse({ answerId, transcript });
  if (!body.success) return failure({ kind: 'internal', message: 'evening response failed its own schema' });
  return new Response(JSON.stringify(body.data), { status: 200, headers: JSON_HEADERS });
}

async function readJson(req: Request): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }> {
  try {
    return { ok: true, value: (await req.json()) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * POST /evening/answers（ARCHITECTURE §4.16.0）：錄音已先上傳到 `audio` bucket，請求只帶 JSON。
 * 順序：驗證 → 同路徑已有列（冪等）→ 題目 → 下載 → 大小 → STT → 插入 `transcribed`；
 * 下載或 STT 失敗時先插入 `failed` 列再回原錯誤（AC-25）。
 */
export const postEveningAnswer: EveningRoute = async (req, ctx, deps) => {
  const body = await readJson(req);
  if (!body.ok) {
    return failure({ kind: 'validation', message: 'invalid request', issues: [{ path: 'body', message: 'body must be JSON' }] });
  }
  const parsed = EveningAnswerRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    return failure({
      kind: 'validation',
      message: 'invalid request',
      issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
    });
  }
  const request = parsed.data;
  // 路徑一律由伺服器組成，不接受請求帶路徑（§4.16.0）。
  const pathResult = StoragePathSchema.safeParse(`${ctx.userId}/evening/${request.uploadId}.webm`);
  if (!pathResult.success) return failure({ kind: 'internal', message: 'audio path is invalid' });
  const audioPath: StoragePath = pathResult.data;

  const store = deps.eveningStore(ctx);

  const existing = await store.findByPath(audioPath);
  if (!existing.ok) return failure(existing.error);
  if (existing.value !== null) {
    if (existing.value.status === 'failed') {
      return failure({ kind: 'conflict', entity: 'answer', message: 'answer already failed; retry it', answerId: existing.value.id });
    }
    return answered(existing.value.id, existing.value.transcript);
  }

  const readable = await store.questionReadable(request.questionId);
  if (!readable.ok) return failure(readable.error);
  if (!readable.value) {
    return failure({
      kind: 'validation',
      message: 'invalid request',
      issues: [{ path: 'questionId', message: 'question not found' }],
    });
  }

  // 寫 failed 列再回原錯誤；寫列本身失敗 → 500 db_failed（§4.16.0）。
  const failWith = async (step: AnswerFailure['step'], e: AppError): Promise<Response> => {
    const inserted = await store.insert({
      status: 'failed',
      questionId: request.questionId,
      kind: request.kind,
      audioPath,
      failure: { step, error: toApiErrorBody(e).error, failed_at: deps.now().toISOString(), attempt: 1 },
    });
    if (!inserted.ok) {
      deps.log('evening insert kind=db_failed');
      return failure({ kind: 'db_failed', message: 'insert evening_answer failed' });
    }
    return failure(e);
  };

  const downloaded = await store.download(audioPath);
  if (!downloaded.ok) return await failWith('upload', downloaded.error);
  const bytes = downloaded.value;
  if (bytes.length === 0 || bytes.length > EVENING_AUDIO_MAX_BYTES) {
    return failure({
      kind: 'validation',
      message: 'invalid request',
      issues: [{ path: 'audio', message: bytes.length === 0 ? 'audio is empty' : 'audio is too large' }],
    });
  }

  // STT 與用量接線（§4.15.6、ADR-019 決定 4）在共用步驟內（`_shared/evening/steps.ts`，與 /retry 同一份）。
  const stt = await transcribeAnswerAudio(
    { now: deps.now, store, settings: deps.settingsStore(ctx), providers: deps.providers, log: deps.log },
    bytes,
    { prompt: EVENING_STT_PROMPT, timeoutMs: EVENING_STT_TIMEOUT_MS },
  );
  if (!stt.ok) return stt.error.record ? await failWith('stt', stt.error.error) : failure(stt.error.error);
  const t = stt.value;

  const inserted: Result<AnswerId, AppError> = await store.insert({
    status: 'transcribed',
    questionId: request.questionId,
    kind: request.kind,
    audioPath,
    transcript: t.text,
    wordTimings: t.words,
    speechDurationMs: t.speechDurationMs,
    sttProvider: t.sttProvider,
  });
  if (!inserted.ok) {
    deps.log('evening insert kind=db_failed');
    return failure({ kind: 'db_failed', message: 'insert evening_answer failed' });
  }
  return answered(inserted.value, t.text);
};
