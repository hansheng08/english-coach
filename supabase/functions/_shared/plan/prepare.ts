// 備料核心：daily-prep 與 POST /plan/today 共用（ARCHITECTURE §4.13.2、§4.13.3 第一階段、§4.14.5、§11.2、§11.3.5）。
// 只 import contracts、domain、_shared/news 與 _shared/db 的型別；LLM 由參數注入。不記文章或使用者內容（CLAUDE.md §5 第 7、9 條）。
import {
  chunkAppearsIn,
  err,
  ok,
  SeniorSentenceSchema,
  toApiErrorBody,
  UpgradeChunkSchema,
  type AppError,
  type ArticleId,
  type DailyPlan,
  type NewsCategory,
  type NewsChunk,
  type NewsSettings,
  type PlanDate,
  type PlanFailure,
  type PlanMeta,
  type ProviderError,
  type ProviderId,
  type Result,
  type ShadowItem,
  type StoragePath,
  type TtsProvider,
  type UserId,
  type VoiceId,
  normalizeTtsText,
} from '@english-coach/contracts';
import {
  categoryTryOrder,
  plannedCategory,
  selectShadowSentences,
  selectTonightQuestion,
  type ShadowSentenceCandidate,
} from '@english-coach/domain';
import type { CompleteInput, NoonList, PlanStore } from '../db/plan-store.ts';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import type { TtsStore } from '../db/tts-store.ts';
import type { FetchLike } from '../news/http.ts';
import { findArticle, type IngestDeps, type NewsEvent } from '../news/ingest.ts';
import { createCategoryJudge, JUDGE_TIMEOUT_MS, REWRITE_TIMEOUT_MS, rewriteArticle } from '../news/rewrite.ts';
import { ttsObjectPath, ttsRepairPath } from '../tts/cache.ts';
import { inspectTtsObject } from '../tts/inspect.ts';
import {
  failing,
  leaseAndFreeze,
  noonNotReady,
  recordLlmCalls,
  type Failing,
  type PlanLlm,
} from './prepare-noon.ts';

// 兩個入口與重試路徑組 `PlanDeps.llm` 時共用（§4.14.6）：定義在 prepare-noon.ts（避免 prepare ↔ prepare-noon 循環相依），這裡轉出。
export { noonFallbackFromLlmFailure, toPlanLlmFailure } from './prepare-noon.ts';
export type { PlanLlm, PlanLlmFailure, PlanLlmStage } from './prepare-noon.ts';

/** 預先產生跟讀 TTS 的逾時（與 `POST /tts` 的 `TTS_TIMEOUT_MS` 同值；`_shared` 不能 import `api/`，所以另列一份）。 */
export const PREGENERATE_TTS_TIMEOUT_MS = 8000;

export type PlanDeps = {
  readonly store: PlanStore;
  /** resolve 的結果，或讀設定、取用量、resolve 的錯誤（帶階段，`PlanLlmFailure`）；認領成功後才使用（§4.13.4、§4.14.6）。 */
  readonly llm: PlanLlm;
  /** 同上，TTS 格；任何錯誤都跳過整段預先產生（不讓計畫失敗）。 */
  readonly tts: Result<TtsProvider, AppError>;
  /** 預先產生跟讀 TTS 的語音（與 `tts` 同一份 `pick`；快取路徑與合成都用它）。 */
  readonly ttsVoice: VoiceId;
  /** 預先產生跟讀 TTS 要查、要上傳的 `tts` bucket。 */
  readonly ttsStore: TtsStore;
  /** 每次實際送出的 LLM 請求記一筆 provider_call（§4.13.4）；失敗不改變備料結果。 */
  readonly recordCall: (r: ProviderCallRecord) => Promise<Result<null, AppError>>;
  readonly fetch: FetchLike;
  readonly now: () => Date;
  readonly log: (e: NewsEvent) => void;
  /** 一行文字 log（只用於 `plan recordCall kind=…`，不含內容）。 */
  readonly logLine: (line: string) => void;
  /** 一行各步驟毫秒數（備料、中午、TTS；不含內容與 id），讓 G4 部署時量 150 秒上限；沒給就不記（§4.14.3「時間」）。 */
  readonly logTiming?: ((line: string) => void) | undefined;
};

export type ClaimResult =
  | { readonly kind: 'claimed'; readonly claimedAt: string }
  | { readonly kind: 'existing'; readonly plan: DailyPlan };

/** 租約：上一個備料者超過這麼久還沒完成就視為已結束（Edge Function 牆鐘上限 150 秒；§4.13.2）。 */
export const CLAIM_LEASE_SECONDS = 180;

/** `existing`＝這次沒有自己備料（別人已完成或正在做）。daily-prep 用它分「ready／existing／failed」三種筆數。 */
export type PrepareOutcome = { readonly plan: DailyPlan; readonly existing: boolean };

function isProviderError(e: AppError): e is ProviderError {
  switch (e.kind) {
    case 'quota_exhausted':
    case 'rate_limited':
    case 'unavailable':
    case 'timeout':
    case 'auth':
    case 'region_blocked':
    case 'invalid_response':
    case 'not_configured':
    case 'paid_not_allowed':
      return true;
    case 'validation':
    case 'unauthenticated':
    case 'not_found':
    case 'conflict':
    case 'storage_failed':
    case 'db_failed':
    case 'news_unavailable':
    case 'plan_not_ready':
    case 'internal':
      return false;
    default: {
      const unreachable: never = e;
      return unreachable;
    }
  }
}

async function claimWith(deps: PlanDeps, planDate: PlanDate, planned: NewsCategory): Promise<Result<ClaimResult, AppError>> {
  const nowMs = deps.now().getTime();
  const claimedAt = new Date(nowMs).toISOString();
  const staleBefore = new Date(nowMs - CLAIM_LEASE_SECONDS * 1000).toISOString();

  const inserted = await deps.store.insertPending({ planDate, plannedCategory: planned, claimedAt });
  if (!inserted.ok) return err(inserted.error);
  if (inserted.value) return ok({ kind: 'claimed', claimedAt });

  const stored = await deps.store.readPlan(planDate);
  if (!stored.ok) return err(stored.error);
  if (stored.value === null) return err({ kind: 'internal', message: 'daily_plan row vanished after a conflict' });
  const { plan, claimedAt: heldAt } = stored.value;
  if (plan.status === 'ready') return ok({ kind: 'existing', plan });

  const expired = plan.status === 'pending' && Date.parse(heldAt) < Date.parse(staleBefore);
  if (plan.status === 'failed' || expired) {
    const taken = await deps.store.reclaim({ planDate, claimedAt, staleBefore });
    if (!taken.ok) return err(taken.error);
    if (taken.value) return ok({ kind: 'claimed', claimedAt });
    return ok({ kind: 'existing', plan: { status: 'pending', planDate } });
  }
  return ok({ kind: 'existing', plan });
}

/**
 * §4.13.2 的認領：插入成功＝搶到；ready → existing；failed 或租約過期的 pending → 重新認領（沒搶到就是 existing pending）；
 * 其他 pending → existing。每一步都是單一 SQL 敘述。使用者由 `deps.store` 綁定。
 */
export async function claimPlan(deps: PlanDeps, _userId: UserId, planDate: PlanDate): Promise<Result<ClaimResult, AppError>> {
  const settings = await deps.store.readNewsSettings();
  if (!settings.ok) return err(settings.error);
  return claimWith(deps, planDate, plannedCategory(planDate, settings.value));
}

type NewsPlanSettings = Pick<NewsSettings, 'rotation_order' | 'lookback_hours'>;

type ArticleChoice = {
  readonly articleId: ArticleId;
  readonly category: NewsCategory;
  readonly isFallback: boolean;
  readonly skipped: readonly NewsCategory[];
  readonly sentences: readonly string[];
  readonly chunks: readonly NewsChunk[];
  /** 供應商錯誤讓計畫退回舊文章的原因（§4.13.4）；其他情況 null。 */
  readonly fallbackReason: PlanFailure | null;
};

const toPlanFailure = (deps: PlanDeps, f: Failing): PlanFailure => ({
  step: f.step,
  error: toApiErrorBody(f.error).error,
  timeout_sec: f.timeoutSec,
  failed_at: deps.now().toISOString(),
});

/** §11.2 第 1～3 步＋§11.3.5：找新文章、改寫、寫入；判定或改寫失敗直接退回舊文章（不換類別）。 */
async function chooseArticle(
  deps: PlanDeps,
  planned: NewsCategory,
  settings: NewsPlanSettings,
): Promise<Result<ArticleChoice, Failing>> {
  const { store, llm } = deps;
  // T-055：付費被擋不退回舊文章（ADR-013 決定 6 的例外）；讀設定、解析、取用量失敗寫 internal；都不抓新聞。
  if (!llm.ok) {
    if (llm.error.error.kind === 'paid_not_allowed') return err(failing('rewrite', llm.error.error));
    if (llm.error.error.kind === 'db_failed' || llm.error.error.kind === 'internal') return err(failing('internal', llm.error.error));
  }
  const order = categoryTryOrder(planned, settings.rotation_order);
  const sources = await store.listNewsSources();
  if (!sources.ok) return err(failing('news', sources.error));

  const ingest: IngestDeps = {
    fetch: deps.fetch,
    now: deps.now(),
    lookbackHours: settings.lookback_hours,
    isUsed: (key) => store.isArticleUsed(key),
    judge: llm.ok ? createCategoryJudge(llm.value) : () => Promise.resolve(err(llm.error.error)),
    log: deps.log,
    robots: new Map(),
  };

  const skipped: NewsCategory[] = [];
  let llmFailure: Failing | null = null;
  for (const category of order) {
    const found = await findArticle(category, sources.value, ingest);
    if (!found.ok) {
      if (found.error.kind === 'news_unavailable') {
        skipped.push(category);
        continue;
      }
      if (!isProviderError(found.error)) return err(failing('news', found.error));
      llmFailure = failing('rewrite', found.error, JUDGE_TIMEOUT_MS);
      break;
    }
    if (!llm.ok) {
      llmFailure = failing('rewrite', llm.error.error);
      break;
    }
    const content = await rewriteArticle(llm.value, found.value);
    if (!content.ok) {
      llmFailure = failing('rewrite', content.error, REWRITE_TIMEOUT_MS);
      break;
    }
    const c = found.value;
    const inserted = await store.insertArticle({
      sourceId: c.sourceId,
      category: c.category,
      url: c.url,
      sha256: c.sha256,
      title: c.title,
      publishedAt: c.publishedAt.toISOString(),
      content: content.value,
    });
    if (!inserted.ok) return err(failing('news', inserted.error));
    return ok({
      articleId: inserted.value,
      category: c.category,
      isFallback: false,
      skipped,
      sentences: content.value.sentences,
      chunks: content.value.chunks,
      fallbackReason: null,
    });
  }

  // 付費被擋不退回舊文章（ADR-013 修訂 1），即使是判定或改寫回來的。
  if (llmFailure !== null && llmFailure.error.kind === 'paid_not_allowed') return err(llmFailure);
  const older = await store.readFallbackArticle(planned);
  if (!older.ok) return err(failing('news', older.error));
  if (older.value === null) {
    return err(
      llmFailure ??
        failing('news', {
          kind: 'news_unavailable',
          category: planned,
          message: 'no category had a usable article and no unread older article exists',
        }),
    );
  }
  return ok({
    articleId: older.value.id,
    category: older.value.category,
    isFallback: true,
    // 只記實際因 `news_unavailable` 跳過的類別（§11.2 第 2 步）；供應商錯誤中斷迴圈時，沒試過的類別不算（T-025a QA 備註 ①）。
    skipped,
    sentences: older.value.sentences,
    chunks: older.value.chunks,
    fallbackReason: llmFailure === null ? null : toPlanFailure(deps, llmFailure),
  });
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** §4.6 v1.12：前一晚首答的 `diagnosis.senior[].text`；沒有或解析失敗就是 null（不讓備料失敗）。 */
async function rewriteCandidates(deps: PlanDeps, planDate: PlanDate): Promise<readonly ShadowSentenceCandidate[] | null> {
  const source = await deps.store.readRewriteSource(planDate);
  if (!source.ok || source.value === null) return null;
  const { diagnosis, upgradeChunks } = source.value;
  const senior = SeniorSentenceSchema.array().safeParse(isRecord(diagnosis) ? diagnosis['senior'] : undefined);
  const upgrade = UpgradeChunkSchema.array().safeParse(upgradeChunks);
  if (!senior.success || !upgrade.success) return null;
  return senior.data.map((s) => ({
    text: s.text,
    containsTargetChunk: upgrade.data.some((u) => chunkAppearsIn(u.chunk, s.text)),
  }));
}

async function shadowItemsFor(deps: PlanDeps, planDate: PlanDate, choice: ArticleChoice): Promise<readonly ShadowItem[]> {
  const news = choice.sentences.map((text): ShadowSentenceCandidate => ({
    text,
    containsTargetChunk: choice.chunks.some((c) => chunkAppearsIn(c.chunk, text)),
  }));
  const picked = selectShadowSentences(news, await rewriteCandidates(deps, planDate));
  return picked.map((s): ShadowItem => ({ source: s.source, text: s.text, tts_path: null }));
}

/** 追蹤這次備料有沒有處理過中午名單（daily-prep 失敗前補算只在「還沒處理」時做；§4.14.6）。 */
type NoonTracker = { handled: boolean };

/** 計畫要寫 `ready` 前的中午名單：已凍結用凍結的；否則搶租約→算→凍結（§4.14.6 路徑 2）。 */
async function noonForPlan(deps: PlanDeps, planDate: PlanDate, tracker: NoonTracker): Promise<Result<NoonList, Failing>> {
  tracker.handled = true;
  const stored = await deps.store.readPlan(planDate);
  if (!stored.ok) return err(failing('cards', stored.error));
  const frozen = stored.value?.frozen ?? null;
  if (frozen !== null) return ok(frozen);
  const attempt = await leaseAndFreeze(deps, planDate);
  switch (attempt.kind) {
    case 'frozen':
      return ok(attempt.list);
    case 'busy':
      return err(noonNotReady());
    case 'failed':
      return err(attempt.failing);
    default: {
      const unreachable: never = attempt;
      return unreachable;
    }
  }
}

/** 搶到認領後的第 1～6 步，回要寫入的欄位；任何一步失敗回 Failing。 */
async function build(
  deps: PlanDeps,
  planDate: PlanDate,
  planned: NewsCategory,
  settings: NewsPlanSettings,
  claimedAt: string,
  tracker: NoonTracker,
): Promise<Result<Omit<CompleteInput, 'meta'>, Failing>> {
  const choice = await chooseArticle(deps, planned, settings);
  if (!choice.ok) return err(choice.error);

  const shadowItems = await shadowItemsFor(deps, planDate, choice.value);

  const noon = await noonForPlan(deps, planDate, tracker);
  if (!noon.ok) return err(noon.error);

  const questions = await deps.store.listQuestionCandidates();
  if (!questions.ok) return err(failing('internal', questions.error));

  return ok({
    planDate,
    claimedAt,
    actualCategory: choice.value.category,
    categorySkipped: choice.value.skipped,
    articleId: choice.value.articleId,
    isFallbackArticle: choice.value.isFallback,
    shadowItems,
    tonightQuestionId: selectTonightQuestion(questions.value),
    fallbackReason: choice.value.fallbackReason,
  });
}

type SentTts = { provider: ProviderId; voice: VoiceId };

/**
 * 預先產生跟讀 TTS（§4.12.1、§4.19、§4.13.3）：每句依序算 `ttsObjectPath(userId, 語音, normalizeTtsText(text))`。
 * 物件已在 → 直接寫 `tts_path`（不 synthesize、不記帳）；不在 → synthesize＋upload，成功或失敗都記一筆。
 * 任一句失敗只讓那句 `tts_path` 是 null，不重試、不讓計畫失敗；`tts` 格是任何錯誤時整段跳過。
 * `sent` 是本次實際送出 `synthesize` 的那一組名稱（沒送出就是 null，§4.13.4）。
 */
async function pregenerateTts(
  deps: PlanDeps,
  userId: UserId,
  items: readonly ShadowItem[],
): Promise<{ readonly items: readonly ShadowItem[]; readonly sent: SentTts | null }> {
  if (!deps.tts.ok) return { items, sent: null };
  const provider = deps.tts.value;
  const voice = deps.ttsVoice;
  let sent: SentTts | null = null;
  const out: ShadowItem[] = [];
  for (const item of items) {
    const text = normalizeTtsText(item.text);
    const path = await ttsObjectPath(userId, voice, text);
    const synthesizeAndInsert = async (target: StoragePath): Promise<StoragePath | null> => {
      sent ??= { provider: provider.id, voice };
      const startedAt = deps.now().getTime();
      const audio = await provider.synthesize(text, voice, { timeoutMs: PREGENERATE_TTS_TIMEOUT_MS });
      const recorded = await deps.recordCall({
        capability: 'tts',
        provider: provider.id,
        model: null,
        tier: provider.tier,
        errorKind: audio.ok ? null : audio.error.kind,
        latencyMs: deps.now().getTime() - startedAt,
      });
      if (!recorded.ok) deps.logLine(`plan recordCall kind=${recorded.error.kind}`);
      const uploaded = audio.ok ? await deps.ttsStore.upload(target, audio.value.audio, audio.value.mime) : null;
      return uploaded !== null && uploaded.ok ? target : null;
    };
    // 損壞判斷依格式（§4.12.6）：.wav 要下載檢查；Storage 錯誤（含下載失敗）讓那句 tts_path 是 null，不合成、不寫物件。
    const found = await inspectTtsObject(deps.ttsStore, path);
    if (!found.ok) {
      out.push({ ...item, tts_path: null });
      continue;
    }
    if (found.value.state === 'ok') {
      out.push({ ...item, tts_path: path });
      continue;
    }
    if (found.value.state === 'missing') {
      out.push({ ...item, tts_path: await synthesizeAndInsert(path) });
      continue;
    }
    // 主路徑損壞（§4.12.1）：改用修復副本，絕不寫損壞的主路徑。
    const repairPath = ttsRepairPath(path);
    const repair = await inspectTtsObject(deps.ttsStore, repairPath);
    if (!repair.ok) {
      out.push({ ...item, tts_path: null });
      continue;
    }
    if (repair.value.state !== 'missing') {
      out.push({ ...item, tts_path: repair.value.state === 'ok' ? repairPath : null });
      continue;
    }
    out.push({ ...item, tts_path: await synthesizeAndInsert(repairPath) });
  }
  return { items: out, sent };
}

/** 被別人接手（complete／fail 回 false）時，丟掉自己的結果，回資料庫現在的內容。 */
async function currentPlan(deps: PlanDeps, planDate: PlanDate): Promise<Result<DailyPlan, AppError>> {
  const stored = await deps.store.readPlan(planDate);
  if (!stored.ok) return err(stored.error);
  if (stored.value === null) return err({ kind: 'internal', message: 'daily_plan row is missing' });
  return ok(stored.value.plan);
}

async function writeFailure(deps: PlanDeps, planDate: PlanDate, claimedAt: string, f: Failing): Promise<Result<DailyPlan, AppError>> {
  const failure = toPlanFailure(deps, f);
  const written = await deps.store.fail({ planDate, claimedAt, failure });
  if (!written.ok) return err(f.error);
  if (!written.value) return currentPlan(deps, planDate);
  return ok({ status: 'failed', planDate, failure });
}

/** 先 claimPlan；existing 就直接回；搶到就備料並用一次 update 完成（§4.13.2）。 */
export async function runPrepare(
  deps: PlanDeps,
  userId: UserId,
  planDate: PlanDate,
  options: { readonly noonBeforeFail?: boolean } = {},
): Promise<Result<PrepareOutcome, AppError>> {
  const settings = await deps.store.readNewsSettings();
  if (!settings.ok) return err(settings.error);
  const planned = plannedCategory(planDate, settings.value);

  const claim = await claimWith(deps, planDate, planned);
  if (!claim.ok) return err(claim.error);
  if (claim.value.kind === 'existing') return ok({ plan: claim.value.plan, existing: true });
  const { claimedAt } = claim.value;

  const recording = recordLlmCalls(deps.llm, deps);
  const recorded: PlanDeps = { ...deps, llm: recording.llm };
  const tracker: NoonTracker = { handled: false };
  const startedAt = deps.now().getTime();
  const built = await build(recorded, planDate, planned, settings.value, claimedAt, tracker);
  if (!built.ok) {
    // §4.14.6 路徑 3：daily-prep 在寫計畫 failed 之前先算中午名單；結果不改變計畫的 failure。
    if (options.noonBeforeFail === true && !tracker.handled) await leaseAndFreeze(recorded, planDate);
    const failed = await writeFailure(deps, planDate, claimedAt, built.error);
    return failed.ok ? ok({ plan: failed.value, existing: false }) : err(failed.error);
  }
  const preparedAt = deps.now().getTime();

  // 預先產生跟讀 TTS 在「完成」之前（§4.13.3）；失敗只讓那句 null。
  const spoken = await pregenerateTts(deps, userId, built.value.shadowItems);
  deps.logTiming?.(`plan ms build=${String(preparedAt - startedAt)} tts=${String(deps.now().getTime() - preparedAt)}`);

  // 名稱只來自實際送出的請求；沒送出就是 null，不用設定或預設值補（§4.13.4）。TTS 兩欄只看本次實際送出的 synthesize。
  const sentLlm = recording.sent();
  const meta: PlanMeta = {
    llmProvider: sentLlm?.provider ?? null,
    llmModel: sentLlm?.model ?? null,
    ttsProvider: spoken.sent?.provider ?? null,
    ttsVoice: spoken.sent?.voice ?? null,
  };
  const done = await deps.store.complete({ ...built.value, shadowItems: spoken.items, meta });
  if (!done.ok) {
    const failed = await writeFailure(deps, planDate, claimedAt, failing('save', done.error));
    return failed.ok ? ok({ plan: failed.value, existing: false }) : err(failed.error);
  }
  const plan = await currentPlan(deps, planDate);
  return plan.ok ? ok({ plan: plan.value, existing: !done.value }) : err(plan.error);
}

export async function preparePlan(deps: PlanDeps, userId: UserId, planDate: PlanDate): Promise<Result<DailyPlan, AppError>> {
  const r = await runPrepare(deps, userId, planDate);
  return r.ok ? ok(r.value.plan) : err(r.error);
}
