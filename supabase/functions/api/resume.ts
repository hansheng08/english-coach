import {
  httpStatusOf,
  ResumeDeleteResponseSchema,
  ResumeUploadResponseSchema,
  ResumeUploadSchema,
  toApiErrorBody,
  type AppError,
  type ResumeQuestionRow,
} from '@english-coach/contracts';
import { generateResumeQuestions } from '../_shared/ai/resume-questions.ts';
import type { AuthContext } from '../_shared/db/auth.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import type { ResumeStore } from '../_shared/db/resume-store.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { loadProviderPick } from '../_shared/settings/provider-settings.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type ResumeRouteDeps = {
  readonly now: () => Date;
  readonly resumeStore: (ctx: AuthContext) => ResumeStore;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  readonly providers: Registry;
  /** 單行 log，不含履歷文字、檔名、路徑、錯誤訊息（NFR-04、§4.21）。 */
  readonly log: (line: string) => void;
};
type ResumeRoute = (req: Request, ctx: AuthContext, deps: ResumeRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

function validation(path: string, message: string): Response {
  return failure({ kind: 'validation', message: 'invalid request', issues: [{ path, message }] });
}

async function readJson(req: Request): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }> {
  try {
    return { ok: true, value: (await req.json()) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * POST /resume（ARCHITECTURE §4.21、§5.8.6、§4.9 第 4 點）：原檔已先上傳到 `resume` bucket，瀏覽器已去個資。
 * 順序：驗證 → 取得 LLM → 出題（失敗就回錯誤，舊履歷與舊題不動）→ `replace_resume` → 刪舊原檔（失敗只記 log）。
 */
export const postResume: ResumeRoute = async (req, ctx, deps) => {
  const body = await readJson(req);
  if (!body.ok) return validation('body', 'body must be JSON');
  const parsed = ResumeUploadSchema.safeParse(body.value);
  if (!parsed.success) {
    return failure({
      kind: 'validation',
      message: 'invalid request',
      issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
    });
  }
  const request = parsed.data;
  if (!request.storagePath.startsWith(`${ctx.userId}/resume/`)) {
    return validation('storagePath', 'storagePath must be in your own resume folder');
  }

  const store = deps.resumeStore(ctx);
  const settings = deps.settingsStore(ctx);
  const pick = await loadProviderPick(settings);
  if (!pick.ok) return failure(pick.error);
  const startedAt = deps.now().getTime();
  // 用量接線（ARCHITECTURE §4.15.6、ADR-019 決定 4）：本檔唯一的 resolve 呼叫點。
  const used = await settings.paidUsageThisMonthNtd(new Date(startedAt));
  if (!used.ok) return failure(used.error);
  const provider = deps.providers.resolve('llm', pick.value, used.value);
  if (!provider.ok) return failure(provider.error);

  const model = pick.value.llm.model;
  const generated = await generateResumeQuestions(provider.value, request.redactedText, model);
  const record: ProviderCallRecord = {
    capability: 'llm',
    provider: provider.value.id,
    model,
    tier: provider.value.tier,
    errorKind: generated.ok ? null : generated.error.kind,
    latencyMs: deps.now().getTime() - startedAt,
  };
  const recorded = await store.recordCall(record);
  if (!recorded.ok) deps.log(`resume recordCall kind=${recorded.error.kind}`);
  if (!generated.ok) return failure(generated.error);

  const previous = await store.readStoragePath();
  if (!previous.ok) return failure(previous.error);
  const replaced = await store.replace({
    storagePath: request.storagePath,
    fileName: request.originalFilename,
    piiRemoved: request.piiRemoved,
    redactedText: request.redactedText,
    questions: generated.value,
  });
  if (!replaced.ok) return failure(replaced.error);

  if (previous.value !== null && previous.value !== request.storagePath) {
    const removed = await store.removeFile(previous.value);
    if (!removed.ok) deps.log(`resume remove-old kind=${removed.error.kind}`);
  }

  const rows: ResumeQuestionRow[] = [];
  generated.value.forEach((q, i) => {
    const id = replaced.value[i];
    if (id !== undefined) rows.push({ id, category: q.category, text: q.text, citedExperience: q.cited_experience });
  });
  const response = ResumeUploadResponseSchema.safeParse({ questions: rows, meta: { llmModel: model, provider: provider.value.id } });
  if (!response.success) return failure({ kind: 'internal', message: 'resume response failed its own schema' });
  return new Response(JSON.stringify(response.data), { status: 200, headers: JSON_HEADERS });
};

/**
 * DELETE /resume（ARCHITECTURE v1.29 §4.9 第 4 點）：先讀路徑 → 退休題目 → 刪原檔（已不存在視為成功）→ 刪列。
 * 刪檔失敗 → 502（列仍在，可重試）；刪列失敗 → 500（重試時刪檔視為成功再刪列）；沒有履歷列 → 404。
 */
export const deleteResume: ResumeRoute = async (_req, ctx, deps) => {
  const store = deps.resumeStore(ctx);
  const path = await store.readStoragePath();
  if (!path.ok) return failure(path.error);
  if (path.value === null) return failure({ kind: 'not_found', entity: 'resume', message: 'no resume' });

  const retired = await store.retireQuestions();
  if (!retired.ok) return failure(retired.error);
  const removed = await store.removeFile(path.value);
  if (!removed.ok) {
    deps.log(`resume remove kind=${removed.error.kind}`);
    return failure(removed.error);
  }
  const deleted = await store.deleteRow();
  if (!deleted.ok) return failure(deleted.error);
  const body = ResumeDeleteResponseSchema.safeParse({ deleted: true });
  if (!body.success) return failure({ kind: 'internal', message: 'resume response failed its own schema' });
  return new Response(JSON.stringify(body.data), { status: 200, headers: JSON_HEADERS });
};
