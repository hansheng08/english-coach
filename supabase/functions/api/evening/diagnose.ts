import {
  AnswerIdSchema,
  DiagnoseResponseSchema,
  httpStatusOf,
  LlmModelIdSchema,
  StoredDiagnosisSchema,
  toApiErrorBody,
  UpgradeChunkSchema,
  WordTimingSchema,
  err,
  ok,
  type AnswerFailure,
  type AnswerId,
  type AppError,
  type DiagnoseResponse,
  type DiagnosisMark,
  type FillerCandidates,
  type ProviderId,
  type Result,
  type SttModelId,
  type StoredDiagnosis,
  type Transcript,
} from '@english-coach/contracts';
import { computeSpeechMetrics } from '@english-coach/domain';
import { z } from 'zod';
import { diagnoseAnswer } from '../../_shared/ai/diagnose.ts';
import type { AuthContext } from '../../_shared/db/auth.ts';
import type { AnswerRow, EveningStore } from '../../_shared/db/evening-store.ts';
import type { ProviderCallRecord } from '../../_shared/db/provider-call.ts';
import type { SettingsStore } from '../../_shared/db/settings-store.ts';
import type { Registry } from '../../_shared/providers/registry.ts';
import { loadProviderPick } from '../../_shared/settings/provider-settings.ts';
import { FILLER_RULES_CONFIG } from './filler-config.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type DiagnoseRouteDeps = {
  readonly now: () => Date;
  readonly eveningStore: (ctx: AuthContext) => EveningStore;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  readonly providers: Registry;
  /** 單行 log，不含逐字稿、路徑、id、金鑰或錯誤訊息。 */
  readonly log: (line: string) => void;
  readonly params?: Readonly<Record<string, string>>;
};
type DiagnoseRoute = (req: Request, ctx: AuthContext, deps: DiagnoseRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;
/** domain 的 `filler` 標記最多 30 個；合併後總數恆 ≤ 60（§4.16.1「標記數量」）。 */
const MAX_FILLER_MARKS = 30;
const MAX_MARKS = 60;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

const dbFailed = (message: string): AppError => ({ kind: 'db_failed', message });
const notFound = (): AppError => ({ kind: 'not_found', entity: 'answer', message: 'answer not found' });
const conflict = (answerId: AnswerId, message: string): AppError => ({ kind: 'conflict', entity: 'answer', message, answerId });

/** STT 供應商固定的模型（§5.7.1）；對不上 → `null`。 */
function sttModelOf(provider: string | null): { readonly provider: ProviderId; readonly model: SttModelId } | null {
  switch (provider) {
    case 'groq':
      return { provider, model: 'whisper-large-v3-turbo' };
    case 'gemini':
    case 'gemini-paid':
      return { provider, model: 'gemini-3.5-transcribe' };
    case 'azure-speech':
    case 'azure-speech-paid':
      return { provider, model: 'azure-stt-short' };
    default:
      return null;
  }
}

/** 回應只由這個函式組（§4.16.1）：逐欄挑 `stats` 的三個數字，不展開存庫的 `stats`（不帶 `filler_candidates`）。 */
export function toDiagnoseResponse(row: AnswerRow): Result<DiagnoseResponse, AppError> {
  const stored = StoredDiagnosisSchema.safeParse(row.diagnosis);
  const chunks = z.array(UpgradeChunkSchema).safeParse(row.upgradeChunks);
  const timings = z.array(WordTimingSchema).safeParse(row.wordTimings);
  const model = LlmModelIdSchema.safeParse(row.llmModel);
  if (!stored.success || !chunks.success || !timings.success || !model.success || row.transcript === null) {
    return err(dbFailed('stored diagnosis is invalid'));
  }
  const { marks, senior, stats } = stored.data;
  const body = DiagnoseResponseSchema.safeParse({
    answerId: row.id,
    transcript: row.transcript,
    words: timings.data.map((w) => w.word),
    diagnosis: {
      marks,
      senior,
      upgrade_chunks: chunks.data,
      stats: { pause_count: stats.pause_count, filler_count: stats.filler_count, wpm: stats.wpm },
    },
    meta: { llmModel: model.data },
  });
  return body.success ? ok(body.data) : err(dbFailed('stored diagnosis is invalid'));
}

function respond(row: AnswerRow): Response {
  const body = toDiagnoseResponse(row);
  if (!body.ok) return failure(body.error);
  return new Response(JSON.stringify(body.value), { status: 200, headers: JSON_HEADERS });
}

/** 條件式寫入回 0 列之後（§4.16.1 第 7 點）：重讀；diagnosed → 200 已存結果、列不見 → 404、其他 → 409。 */
async function settleLostWrite(store: EveningStore, id: AnswerId): Promise<Response> {
  const again = await store.readAnswer(id);
  if (!again.ok) return failure(again.error);
  if (again.value === null) return failure(notFound());
  if (again.value.status === 'diagnosed') return respond(again.value);
  return failure(conflict(id, 'answer cannot be diagnosed in its current state'));
}

/**
 * POST /evening/answers/:id/diagnose（ARCHITECTURE §4.16.1）：讀列 → 狀態判斷 → domain 算贅詞與統計 → 一次 LLM → 條件式寫入。
 * 寫入條件一律是 `status = 'transcribed'`；寫入回 0 列就重讀，不重做。
 */
export const postEveningDiagnose: DiagnoseRoute = async (_req, ctx, deps) => {
  const idResult = AnswerIdSchema.safeParse(deps.params?.['id']);
  if (!idResult.success) {
    return failure({ kind: 'validation', message: 'unknown route', issues: [{ path: 'route', message: 'unknown route' }] });
  }
  const id = idResult.data;
  const store = deps.eveningStore(ctx);

  const read = await store.readAnswer(id);
  if (!read.ok) return failure(read.error);
  const row = read.value;
  if (row === null) return failure(notFound());
  if (row.kind === 'no_script') return failure(conflict(id, 'a no-script answer has no diagnosis'));
  switch (row.status) {
    case 'diagnosed':
      return respond(row);
    case 'failed':
    case 'uploaded':
      return failure(conflict(id, 'answer cannot be diagnosed in its current state'));
    case 'transcribed':
      break;
    default: {
      const unreachable: never = row.status;
      return unreachable;
    }
  }

  // 重建 Transcript（§4.16.1）；durationMs 取 speech_duration_ms，不是錄音總長。
  const timings = z.array(WordTimingSchema).safeParse(row.wordTimings);
  const stt = sttModelOf(row.sttProvider);
  if (!timings.success || stt === null || row.transcript === null || row.speechDurationMs === null) {
    return failure(dbFailed('stored transcript is invalid'));
  }
  if (row.speechDurationMs === 0 || timings.data.length === 0) {
    return failure({
      kind: 'validation',
      message: 'invalid request',
      issues: [{ path: 'transcript', message: 'nothing was said' }],
    });
  }
  const transcript: Transcript = {
    text: row.transcript,
    language: 'en',
    timing: 'words',
    words: timings.data,
    durationMs: row.speechDurationMs,
    provider: stt.provider,
    model: stt.model,
  };

  const metrics = computeSpeechMetrics(transcript, FILLER_RULES_CONFIG);
  if (!metrics.ok) return failure(metrics.error);
  const fillerMarks: DiagnosisMark[] = metrics.value.fillerSpans
    .slice(0, MAX_FILLER_MARKS)
    .map((span): DiagnosisMark => ({ type: 'filler', span: { start: span.start, end: span.end }, suggestion: null }));
  const maxMarks = MAX_MARKS - fillerMarks.length;

  const question = await store.readQuestionText(row.questionId);
  if (!question.ok) return failure(question.error);
  if (question.value === null) return failure(dbFailed('question not found'));

  const settings = deps.settingsStore(ctx);
  const pick = await loadProviderPick(settings);
  if (!pick.ok) return failure(pick.error);
  const startedAt = deps.now().getTime();
  // 用量接線（ARCHITECTURE §4.15.6、ADR-019 決定 4）：本檔唯一的 resolve 呼叫點。
  const used = await settings.paidUsageThisMonthNtd(new Date(startedAt));
  if (!used.ok) return failure(used.error);

  // LLM 失敗：以條件 `status = 'transcribed'` 寫 failed 列再回該錯誤；0 列就重讀（§4.16.1 第 5、7 點）。
  const failWith = async (e: AppError): Promise<Response> => {
    const record: AnswerFailure = { step: 'diagnose', error: toApiErrorBody(e).error, failed_at: deps.now().toISOString(), attempt: 1 };
    const written = await store.failDiagnosis(id, record);
    if (!written.ok) {
      deps.log('evening diagnose kind=db_failed');
      return failure(dbFailed('update evening_answer failed'));
    }
    return written.value ? failure(e) : await settleLostWrite(store, id);
  };

  const provider = deps.providers.resolve('llm', pick.value, used.value);
  if (!provider.ok) return await failWith(provider.error);

  const model = pick.value.llm.diagnose_model ?? pick.value.llm.model;
  const diagnosed = await diagnoseAnswer(
    provider.value,
    { question: question.value, words: timings.data.map((w) => w.word), maxMarks },
    model,
  );
  const call: ProviderCallRecord = {
    capability: 'llm',
    provider: provider.value.id,
    model,
    tier: provider.value.tier,
    errorKind: diagnosed.ok ? null : diagnosed.error.kind,
    latencyMs: deps.now().getTime() - startedAt,
  };
  const recorded = await store.recordCall(call);
  if (!recorded.ok) deps.log(`evening diagnose recordCall kind=${recorded.error.kind}`);
  if (!diagnosed.ok) return await failWith(diagnosed.error);

  const candidates: FillerCandidates = {
    rules: FILLER_RULES_CONFIG.rules,
    basis: metrics.value.fillerBasis,
    count: metrics.value.fillerCandidates.length,
    items: metrics.value.fillerCandidates.map((c) => ({ phrase: c.phrase, span: { start: c.span.start, end: c.span.end } })),
  };
  // 合併後照 span.start 排序（Array.prototype.sort 是穩定的）。
  const marks = [...fillerMarks, ...diagnosed.value.marks].sort((a, b) => a.span.start - b.span.start);
  const storedDiagnosis = StoredDiagnosisSchema.safeParse({
    marks,
    senior: diagnosed.value.senior,
    stats: {
      pause_count: metrics.value.pauseCount,
      filler_count: metrics.value.fillerCount,
      wpm: metrics.value.wpm,
      filler_candidates: candidates,
    },
  });
  if (!storedDiagnosis.success) return failure({ kind: 'internal', message: 'diagnosis failed its own schema' });
  const diagnosis: StoredDiagnosis = storedDiagnosis.data;

  const written = await store.completeDiagnosis(id, {
    diagnosis,
    upgradeChunks: diagnosed.value.upgrade_chunks,
    rewriteText: diagnosed.value.senior.map((s) => s.text).join(' '),
    pauseCount: metrics.value.pauseCount,
    fillerCount: metrics.value.fillerCount,
    wpm: metrics.value.wpm,
    llmModel: model,
  });
  if (!written.ok) {
    deps.log('evening diagnose kind=db_failed');
    return failure(dbFailed('update evening_answer failed'));
  }
  if (written.value === null) return await settleLostWrite(store, id);
  return respond(written.value);
};
