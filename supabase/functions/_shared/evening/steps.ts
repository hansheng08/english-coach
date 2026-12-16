// 晚上作答的三個步驟（ARCHITECTURE §4.16.0、§4.16.1、§4.16.6、§4.16.3）：STT、診斷、chunk 命中。
// `POST /evening/answers`、`/diagnose`、`/chunks` 與 `POST /retry/:answerId` 呼叫同一份實作；
// 本檔只回 `Result`，不組 HTTP 回應、不決定寫哪一種狀態（寫入由呼叫端做）。
// 供應商設定與用量接線（§4.15.6、ADR-019 決定 4）：`resolve` 的第三個參數一律是 `paidUsageThisMonthNtd`。
// log 與錯誤訊息不含逐字稿、路徑、id 或金鑰。
import {
  err,
  LlmModelIdSchema,
  ok,
  StoredDiagnosisSchema,
  toApiErrorBody,
  UpgradeChunkSchema,
  WordTimingSchema,
  DiagnoseResponseSchema,
  type AppError,
  type CardId,
  type ChunkHitEntry,
  type DiagnoseResponse,
  type DiagnosisMark,
  type FillerCandidates,
  type ProviderId,
  type Result,
  type SttModelId,
  type Transcript,
  type WordTiming,
} from '@english-coach/contracts';
import {
  computeSpeechMetrics,
  detectChunkHits,
  normalizeChunkWords,
  scoreChunkHits,
  speechDurationMs,
  type FillerRulesConfig,
} from '@english-coach/domain';
import { z } from 'zod';
import { diagnoseAnswer } from '../ai/diagnose.ts';
import type { AnswerRow, DiagnosisWrite, EveningStore } from '../db/evening-store.ts';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import type { SettingsStore } from '../db/settings-store.ts';
import type { Registry } from '../providers/registry.ts';
import { loadProviderPick } from '../settings/provider-settings.ts';

export type StepDeps = {
  readonly now: () => Date;
  readonly store: EveningStore;
  readonly settings: SettingsStore;
  readonly providers: Registry;
  /** 單行 log，不含逐字稿、路徑、id、金鑰或錯誤訊息。 */
  readonly log: (line: string) => void;
};

/** 步驟失敗：`record = true` 表示呼叫端要把這次失敗寫成 `failed` 列（供應商或下載錯誤）；`false` 只回錯誤（驗證、設定、資料庫）。 */
export type StepFailure = { readonly error: AppError; readonly record: boolean };

const dbFailed = (message: string): AppError => ({ kind: 'db_failed', message });
const recorded = (error: AppError): StepFailure => ({ error, record: true });
const plain = (error: AppError): StepFailure => ({ error, record: false });

/** 供應商呼叫失敗要寫進 `failure` 的錯誤內容。 */
export const failureErrorOf = (e: AppError) => toApiErrorBody(e).error;

// ───────────────────────── STT ─────────────────────────

export type SttOptions = { readonly prompt: string; readonly timeoutMs: number };

export type SttOutcome = {
  readonly text: string;
  readonly words: readonly WordTiming[];
  readonly speechDurationMs: number;
  readonly sttProvider: string;
};

/**
 * 用現在的 `settings.stt` 把錄音轉成逐字稿，並寫一筆 `provider_call`。
 * 沒有逐字稿時間戳記時回 `internal`（`record: true`）。
 */
export async function transcribeAnswerAudio(
  deps: StepDeps,
  bytes: Uint8Array,
  options: SttOptions,
): Promise<Result<SttOutcome, StepFailure>> {
  const pick = await loadProviderPick(deps.settings);
  if (!pick.ok) return err(plain(pick.error));
  const startedAt = deps.now().getTime();
  const used = await deps.settings.paidUsageThisMonthNtd(new Date(startedAt));
  if (!used.ok) return err(plain(used.error));
  const provider = deps.providers.resolve('stt', pick.value, used.value);
  if (!provider.ok) return err(recorded(provider.error));

  const transcript = await provider.value.transcribe(
    { format: 'webm-opus', bytes },
    { language: 'en', wordTimestamps: true, prompt: options.prompt, timeoutMs: options.timeoutMs },
  );
  const call: ProviderCallRecord = {
    capability: 'stt',
    provider: provider.value.id,
    model: transcript.ok ? transcript.value.model : null,
    tier: provider.value.tier,
    errorKind: transcript.ok ? null : transcript.error.kind,
    latencyMs: deps.now().getTime() - startedAt,
  };
  const saved = await deps.store.recordCall(call);
  if (!saved.ok) deps.log(`evening recordCall kind=${saved.error.kind}`);
  if (!transcript.ok) return err(recorded(transcript.error));

  const t = transcript.value;
  if (t.timing !== 'words') return err(recorded({ kind: 'internal', message: 'transcript has no word timings' }));
  return ok({ text: t.text, words: t.words, speechDurationMs: speechDurationMs(t.words), sttProvider: provider.value.id });
}

// ───────────────────────── 診斷 ─────────────────────────

/** domain 的 `filler` 標記最多 30 個；合併後總數恆 ≤ 60（§4.16.1「標記數量」）。 */
const MAX_FILLER_MARKS = 30;
const MAX_MARKS = 60;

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

/** 診斷回應只由這個函式組（§4.16.1）：逐欄挑 `stats` 的三個數字，不展開存庫的 `stats`（不帶 `filler_candidates`）。 */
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

/**
 * 逐字稿已存好的列 → 算贅詞與統計 → 一次 LLM（現在的 `settings.llm`）→ 組好要寫的欄位。
 * 不看 `status`、不寫列；呼叫端決定寫入條件。
 */
export async function diagnoseStoredAnswer(
  deps: StepDeps,
  row: AnswerRow,
  fillerRules: FillerRulesConfig,
): Promise<Result<DiagnosisWrite, StepFailure>> {
  // 重建 Transcript（§4.16.1）；durationMs 取 speech_duration_ms，不是錄音總長。
  const timings = z.array(WordTimingSchema).safeParse(row.wordTimings);
  const stt = sttModelOf(row.sttProvider);
  if (!timings.success || stt === null || row.transcript === null || row.speechDurationMs === null) {
    return err(plain(dbFailed('stored transcript is invalid')));
  }
  if (row.speechDurationMs === 0 || timings.data.length === 0) {
    return err(
      plain({ kind: 'validation', message: 'invalid request', issues: [{ path: 'transcript', message: 'nothing was said' }] }),
    );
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

  const metrics = computeSpeechMetrics(transcript, fillerRules);
  if (!metrics.ok) return err(plain(metrics.error));
  const fillerMarks: DiagnosisMark[] = metrics.value.fillerSpans
    .slice(0, MAX_FILLER_MARKS)
    .map((span): DiagnosisMark => ({ type: 'filler', span: { start: span.start, end: span.end }, suggestion: null }));
  const maxMarks = MAX_MARKS - fillerMarks.length;

  const question = await deps.store.readQuestionText(row.questionId);
  if (!question.ok) return err(plain(question.error));
  if (question.value === null) return err(plain(dbFailed('question not found')));

  const pick = await loadProviderPick(deps.settings);
  if (!pick.ok) return err(plain(pick.error));
  const startedAt = deps.now().getTime();
  const used = await deps.settings.paidUsageThisMonthNtd(new Date(startedAt));
  if (!used.ok) return err(plain(used.error));

  const provider = deps.providers.resolve('llm', pick.value, used.value);
  if (!provider.ok) return err(recorded(provider.error));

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
  const saved = await deps.store.recordCall(call);
  if (!saved.ok) deps.log(`evening diagnose recordCall kind=${saved.error.kind}`);
  if (!diagnosed.ok) return err(recorded(diagnosed.error));

  const candidates: FillerCandidates = {
    rules: fillerRules.rules,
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
  if (!storedDiagnosis.success) return err(plain({ kind: 'internal', message: 'diagnosis failed its own schema' }));

  return ok({
    diagnosis: storedDiagnosis.data,
    upgradeChunks: diagnosed.value.upgrade_chunks,
    rewriteText: diagnosed.value.senior.map((s) => s.text).join(' '),
    pauseCount: metrics.value.pauseCount,
    fillerCount: metrics.value.fillerCount,
    wpm: metrics.value.wpm,
    llmModel: model,
  });
}

// ───────────────────────── chunk 命中 ─────────────────────────

const SelectedIndexesSchema = z.array(z.number().int().min(0));

/**
 * 首答存的 `selected_upgrade_indexes`（§4.16.6 第 1、3 點）→ 升級語塊文字（索引遞增）。
 * 鍵不存在或 `[]` → 空；形狀不對或索引超出 `upgrade_chunks` 範圍 → `db_failed`。
 */
function selectedUpgradeTargets(diagnosis: unknown, upgradeChunks: unknown): Result<readonly string[], AppError> {
  if (typeof diagnosis !== 'object' || diagnosis === null || Array.isArray(diagnosis) || !('selected_upgrade_indexes' in diagnosis)) {
    return ok([]);
  }
  const indexes = SelectedIndexesSchema.safeParse(diagnosis.selected_upgrade_indexes);
  if (!indexes.success) return err(dbFailed('stored upgrade selection is invalid'));
  if (indexes.data.length === 0) return ok([]);
  const chunks = z.array(UpgradeChunkSchema).safeParse(upgradeChunks);
  if (!chunks.success) return err(dbFailed('stored upgrade selection is invalid'));
  const targets: string[] = [];
  for (const index of [...new Set(indexes.data)].sort((a, b) => a - b)) {
    const chunk = chunks.data[index];
    if (chunk === undefined) return err(dbFailed('stored upgrade selection is invalid'));
    targets.push(chunk.chunk);
  }
  return ok(targets);
}

/** 去重的 key（§4.16.6 第 4 點）：正規化後的字以空白連接。 */
const keyOf = (target: string): string => normalizeChunkWords(target).join(' ');

export type ChunkScore = {
  readonly hits: readonly ChunkHitEntry[];
  readonly score: number;
  /** `full` 命中的 Reviewing 卡；呼叫端在寫入成功後逐張轉 Mastered。 */
  readonly toMaster: readonly CardId[];
};

/**
 * 決定目標（勾選的升級語塊＋Reviewing 卡）並算命中（§4.16.2、§4.16.6）。不寫列、不呼叫供應商。
 * 逐字稿是 null → `db_failed`。
 */
export async function scoreAnswerChunks(store: EveningStore, row: AnswerRow): Promise<Result<ChunkScore, AppError>> {
  if (row.transcript === null) return err(dbFailed('stored transcript is invalid'));
  const transcript = row.transcript;

  // 升級語塊目標：只有無稿重答、且對應首答是 diagnosed（§4.16.6 第 1～3 點）。
  let upgradeTargets: readonly string[] = [];
  if (row.kind === 'no_script') {
    const prior = await store.findPriorFirstAnswer(row.id);
    if (!prior.ok) return err(prior.error);
    if (prior.value === null) {
      // 找不到首答：不是錯誤。
    } else if (prior.value.status === 'diagnosed') {
      const selected = selectedUpgradeTargets(prior.value.diagnosis, prior.value.upgradeChunks);
      if (!selected.ok) return err(selected.error);
      upgradeTargets = selected.value;
    }
  }

  // Reviewing 卡以這次請求當下的狀態為準（重送時重新讀）。
  const cards = await store.readReviewingCards();
  if (!cards.ok) return err(cards.error);

  const seen = new Set<string>();
  const targets: string[] = [];
  for (const target of [...upgradeTargets, ...cards.value.map((c) => c.chunk)]) {
    const key = keyOf(target);
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(target);
  }
  const hits = detectChunkHits(transcript, targets);
  const fullKeys = new Set(hits.filter((h) => h.level === 'full').map((h) => keyOf(h.target)));
  const toMaster = cards.value.filter((c) => fullKeys.has(keyOf(c.chunk))).map((c) => c.id);
  return ok({ hits, score: scoreChunkHits(hits), toMaster });
}

/** 逐張轉 Mastered；任何一張寫入失敗 → `db_failed`。 */
export async function masterCards(store: EveningStore, ids: readonly CardId[]): Promise<Result<null, AppError>> {
  for (const cardId of ids) {
    const mastered = await store.markCardMastered(cardId);
    if (!mastered.ok) return err(dbFailed('update card failed'));
  }
  return ok(null);
}
