// 中午名單的計算（ARCHITECTURE §4.14.6「prepareNoon 的內容」、§4.14.5、§4.14.3、§4.17；T-025b：種子轉卡、批次 enrich、中午素材 LLM、seedRemaining、降級原因）。
// 不寫計畫列：搶租約、凍結、記錄失敗由 `leaseAndFreeze` 做。只 import contracts、domain、_shared/db、_shared/ai、_shared/news 的匯出。
import {
  err,
  ok,
  toApiErrorBody,
  type AppError,
  type CardEnrichment,
  type CardId,
  type LlmProvider,
  type LlmRequest,
  type NoonFallbackReason,
  type NoonItem,
  type NoonMaterialItem,
  type PlanDate,
  type PlanFailure,
  type ProviderError,
  type Result,
} from '@english-coach/contracts';
import {
  buildNoonItem,
  selectDailyCards,
  selectNoonMode,
  toTaipeiPlanDate,
  type DailyCardSelection,
} from '@english-coach/domain';
import { enrichBatch, type EnrichBatchInput } from '../ai/enrich.ts';
import type { NoonList, PlanCard, PlanStore } from '../db/plan-store.ts';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import type { RewriteDeps } from '../news/rewrite.ts';
import { generateNoonMaterial, matchNoonMaterial, type NoonMaterialInput } from './noon-material.ts';

/** 備料或中午計算中某一步的失敗：寫進 `failure` 的資料（§5.9.2）。 */
export type Failing = { readonly step: PlanFailure['step']; readonly error: AppError; readonly timeoutSec: number | null };

export const failing = (step: PlanFailure['step'], error: AppError, timeoutMs: number | null = null): Failing => ({
  step,
  error,
  timeoutSec: error.kind === 'timeout' && timeoutMs !== null ? timeoutMs / 1000 : null,
});

/** `PlanDeps.llm` 的錯誤帶階段（§4.14.6）：讀設定、取用量、resolve；寫計畫 failed 時仍只用 `.error`。 */
export type PlanLlmStage = 'settings' | 'usage' | 'resolve';
export type PlanLlmFailure = { readonly error: AppError; readonly stage: PlanLlmStage };
export type PlanLlm = Result<RewriteDeps, PlanLlmFailure>;

/** 兩個入口與重試路徑組 `PlanDeps.llm` 時都呼叫這個函式，不得各自判斷。 */
export const toPlanLlmFailure = (stage: PlanLlmStage, error: AppError): PlanLlmFailure => ({ error, stage });

/** §4.14.6 優先順序 1～5：依階段分類（`llm_batch_failed` 由 `prepareNoon` 在素材請求失敗後決定）。 */
export function noonFallbackFromLlmFailure(failure: PlanLlmFailure): Exclude<NoonFallbackReason, 'llm_batch_failed'> {
  switch (failure.stage) {
    case 'settings':
      return 'settings_read_failed';
    case 'usage':
      return 'usage_read_failed';
    case 'resolve':
      if (failure.error.kind === 'paid_not_allowed') {
        return failure.error.reason === 'no_consent' ? 'no_consent' : 'monthly_cap_reached';
      }
      return 'resolve_failed';
    default: {
      const unreachable: never = failure.stage;
      return unreachable;
    }
  }
}

type NoonReadStore = Pick<PlanStore, 'listCardCandidates'> & Partial<Pick<PlanStore, 'topUpSeedCards' | 'countUnusedSeeds' | 'enrichCards'>>;

export type PrepareNoonDeps = {
  readonly store: NoonReadStore;
  /** 沒給＝沒有 LLM 路徑且沒有降級原因（T-061a 的行為）。 */
  readonly llm?: PlanLlm | undefined;
  readonly now?: (() => Date) | undefined;
  /** 一行各步驟毫秒數（不含內容與 id），讓 G4 部署時量 150 秒上限（§4.14.3「時間」）。與 `logLine`（記帳錯誤）分開，沒給就不記。 */
  readonly logTiming?: ((line: string) => void) | undefined;
};

/** 中午租約過期秒數（§4.13.2、§4.14.6）。 */
export const NOON_LEASE_SECONDS = 180;

/** 一天最多幾張（§4.4）。 */
const DAILY_MAX = 25;

/** 伺服器合成與計畫路徑共用：名單還沒凍結、別人正在算。 */
export const noonNotReady = (): Failing =>
  failing('noon', { kind: 'plan_not_ready', message: 'the noon list is being prepared by someone else' });

export type NoonRunDeps = {
  readonly store: Pick<PlanStore, 'claimNoonLease' | 'freezeNoon' | 'failNoon' | 'readPlan'> & NoonReadStore;
  readonly now: () => Date;
  readonly llm?: PlanLlm | undefined;
  readonly logTiming?: ((line: string) => void) | undefined;
};

/** `frozen`＝名單已凍結（這次凍結的，或別人先凍結的）；`busy`＝別人持有租約、名單還沒凍結；`failed`＝自己算失敗（持有租約時已寫 `noon_failure`）。 */
export type NoonAttempt =
  | { readonly kind: 'frozen'; readonly list: NoonList; readonly fallbackReason: NoonFallbackReason | null }
  | { readonly kind: 'busy' }
  | { readonly kind: 'failed'; readonly failing: Failing };

export const toNoonFailure = (now: Date, f: Failing): PlanFailure => ({
  step: f.step,
  error: toApiErrorBody(f.error).error,
  timeout_sec: f.timeoutSec,
  failed_at: now.toISOString(),
});

const hasText = (s: string | null): boolean => s !== null && s.trim().length > 0;

/** 新卡：還沒排過複習（與 domain 的 `selectDailyCards` 同一判斷）。 */
const isNewCard = (card: PlanCard): boolean => card.candidate.schedule.state === 'collected' && card.candidate.schedule.dueDate === null;

/** §4.14.6 第 1 步：當天收錄的新聞新卡不進新卡池；到期舊卡、手動卡照常。 */
function excludeTodaysNews(cards: readonly PlanCard[], planDate: PlanDate): Result<readonly PlanCard[], AppError> {
  const kept: PlanCard[] = [];
  for (const card of cards) {
    if (card.sourceType !== 'news' || !isNewCard(card)) {
      kept.push(card);
      continue;
    }
    const createdOn = toTaipeiPlanDate(new Date(card.candidate.createdAtMs));
    if (!createdOn.ok) return err(createdOn.error);
    if (createdOn.value !== planDate) kept.push(card);
  }
  return ok(kept);
}

/** 包住 LLM provider：每次實際送出的 generate 請求（成功或失敗）記一筆 provider_call，並記下送出的那組名稱（§4.13.4）。 */
export type RecordingLlm = { readonly llm: PlanLlm; readonly sent: () => { readonly provider: LlmProvider['id']; readonly model: LlmRequest<unknown>['model'] } | null };

export function recordLlmCalls(
  source: PlanLlm,
  deps: { readonly now: () => Date; readonly recordCall: (r: ProviderCallRecord) => Promise<Result<null, AppError>>; readonly logLine: (line: string) => void },
): RecordingLlm {
  let sent: ReturnType<RecordingLlm['sent']> = null;
  if (!source.ok) return { llm: source, sent: () => null };
  const { llm: inner, model } = source.value;
  const wrapped: LlmProvider = {
    id: inner.id,
    capability: inner.capability,
    tier: inner.tier,
    displayName: inner.displayName,
    generate: async <T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> => {
      // 備料名稱記使用者選的模型（改寫用），不是第一個請求的分類模型；provider_call 仍記該請求實際的 model。
      sent ??= { provider: inner.id, model };
      const startedAt = deps.now().getTime();
      const r = await inner.generate(req);
      const recorded = await deps.recordCall({
        capability: 'llm',
        provider: inner.id,
        model: req.model,
        tier: inner.tier,
        errorKind: r.ok ? null : r.error.kind,
        latencyMs: deps.now().getTime() - startedAt,
      });
      if (!recorded.ok) deps.logLine(`plan recordCall kind=${recorded.error.kind}`);
      return r;
    },
    stream: (req) => inner.stream(req),
  };
  return { llm: ok({ llm: wrapped, model }), sent: () => sent };
}

/** 名單加上降級原因（與名單同一次凍結寫入，§4.14.6）。 */
export type PreparedNoon = NoonList & { readonly fallbackReason: NoonFallbackReason | null };

const EMPTY_SET: ReadonlySet<string> = new Set<string>();

/** 先對既有卡跑 §4.4：`seeds` 傳空、`usedSeedChunkIds` 傳空集合（種子轉卡由 `topUpSeedCards` 負責）。 */
const selectFrom = (cards: readonly PlanCard[], planDate: PlanDate): DailyCardSelection =>
  selectDailyCards({ cards: cards.map((c) => c.candidate), seeds: [], usedSeedChunkIds: EMPTY_SET }, planDate);

/** 新卡缺口（TechLead 決定）：`25 − 舊卡數 − 新卡數`。 */
const seedRoomOf = (sel: DailyCardSelection): number => DAILY_MAX - sel.oldCardIds.length - sel.newCardIds.length;

/** 補位卡依回傳順序接在新卡之後，再從 `extraOldCardIds` 只取前 `room − 補到的張數` 張，總數不超過 25。 */
const composeIds = (sel: DailyCardSelection, seeds: readonly PlanCard[], room: number): readonly CardId[] => [
  ...sel.oldCardIds,
  ...sel.newCardIds,
  ...seeds.map((c) => c.candidate.cardId),
  ...sel.extraOldCardIds.slice(0, Math.max(0, room - seeds.length)),
];

const noonInputOf = (card: PlanCard) => ({
  cardId: card.candidate.cardId,
  chunk: card.chunk,
  state: card.candidate.schedule.state,
  exampleEn: card.exampleEn,
  meaningZh: card.meaningZh,
  synonyms: card.synonyms,
});

const modeInputOf = (card: PlanCard) => ({ state: card.candidate.schedule.state, exampleEn: card.exampleEn, meaningZh: card.meaningZh });

/** 批次 enrich 的結果寫回卡片；合格的才寫、只補空欄位。回補完後的卡（沒寫成功就維持原樣，§4.17 第 4 點）。 */
async function enrichCardsIn(
  store: NoonReadStore,
  llm: RewriteDeps,
  cards: readonly PlanCard[],
): Promise<ReadonlyMap<CardId, PlanCard>> {
  const targets = cards.filter((c) => c.sourceType !== 'seed' && (!hasText(c.exampleEn) || !hasText(c.meaningZh)));
  const out = new Map<CardId, PlanCard>();
  if (targets.length === 0 || store.enrichCards === undefined) return out;
  const inputs: EnrichBatchInput[] = targets.map((c, i) => ({ i, chunk: c.chunk, sourceSentence: null, meaningZh: c.meaningZh }));
  const result = await enrichBatch(llm.llm, inputs, llm.model);
  if (!result.ok) return out;
  const writes: { cardId: CardId; enrichment: CardEnrichment; next: PlanCard }[] = [];
  for (const item of result.value) {
    const card = targets[item.i];
    if (card === undefined) continue;
    const fill = {
      exampleEn: card.exampleEn === null ? item.checked.exampleEn : null,
      meaningZh: card.meaningZh === null ? item.checked.meaningZh : null,
      synonyms: (card.synonyms ?? []).length === 0 ? [...item.checked.synonyms] : null,
    };
    if (fill.exampleEn === null && fill.meaningZh === null && fill.synonyms === null) continue;
    writes.push({
      cardId: card.candidate.cardId,
      enrichment: { ...fill, generatedBy: llm.model },
      next: {
        ...card,
        exampleEn: fill.exampleEn ?? card.exampleEn,
        meaningZh: fill.meaningZh ?? card.meaningZh,
        synonyms: fill.synonyms ?? card.synonyms,
      },
    });
  }
  if (writes.length === 0) return out;
  const written = await store.enrichCards(writes.map(({ cardId, enrichment }) => ({ cardId, enrichment })));
  // 寫回張數對不上（單張失敗）時一律不用補完的內容：名單只依資料庫裡真的有的欄位決定。
  if (written.ok && written.value === writes.length) for (const w of writes) out.set(w.cardId, w.next);
  return out;
}

/**
 * 算中午名單（呼叫端已持有租約 `lease`）。讀候選卡、補位 rpc 失敗 → `cards`；
 * enrich、素材 LLM、`countUnusedSeeds` 失敗都不讓名單失敗（enrich 失敗不寫原因；素材請求失敗且有卡會被送進才寫 `llm_batch_failed`）。
 * 沒有 LLM（讀設定、取用量、resolve 失敗或 `paid_not_allowed`）：不呼叫 LLM、不 enrich，原因依 `noonFallbackFromLlmFailure`。
 */
export async function prepareNoon(deps: PrepareNoonDeps, planDate: PlanDate, lease: string): Promise<Result<PreparedNoon, Failing>> {
  // 只有持有租約的人能算（憑證是 RETURNING 回來的字串，不可能是空的）。
  if (lease.length === 0) return err(failing('internal', { kind: 'internal', message: 'prepareNoon needs the lease it holds' }));
  const clock = deps.now ?? (() => new Date(0));
  const marks: [string, number][] = [];
  let last = clock().getTime();
  const lap = (name: string): void => {
    const t = clock().getTime();
    marks.push([name, t - last]);
    last = t;
  };

  const cards = await deps.store.listCardCandidates();
  if (!cards.ok) return err(failing('cards', cards.error));
  const pool = excludeTodaysNews(cards.value, planDate);
  if (!pool.ok) return err(failing('cards', pool.error));
  lap('cards');

  const topUp = async (room: number): Promise<Result<readonly PlanCard[], Failing>> => {
    if (room <= 0 || deps.store.topUpSeedCards === undefined) return ok([]);
    const seeds = await deps.store.topUpSeedCards(room);
    return seeds.ok ? ok(seeds.value) : err(failing('cards', seeds.error));
  };

  const first = selectFrom(pool.value, planDate);
  const room1 = seedRoomOf(first);
  const seeds1 = await topUp(room1);
  if (!seeds1.ok) return err(seeds1.error);
  lap('seeds');
  const ids1 = composeIds(first, seeds1.value, room1);

  const byId = new Map<CardId, PlanCard>([...pool.value, ...seeds1.value].map((c) => [c.candidate.cardId, c]));
  const picked = (ids: readonly CardId[]): PlanCard[] => ids.flatMap((id) => byId.get(id) ?? []);

  let reason: NoonFallbackReason | null = null;
  const llm = deps.llm;
  const llmReady = llm !== undefined && llm.ok ? llm.value : null;
  if (llm !== undefined && !llm.ok) reason = noonFallbackFromLlmFailure(llm.error);

  if (llmReady !== null) {
    const enriched = await enrichCardsIn(deps.store, llmReady, picked(ids1));
    for (const [id, card] of enriched) byId.set(id, card);
  }
  lap('enrich');

  // 中午素材：選中而且有例句的卡一次送出（最多 25 張）；補位卡不送。
  const sel1Cards = picked(ids1);
  const sent: { input: NoonMaterialInput; cardId: CardId }[] = sel1Cards
    .filter((c) => hasText(c.exampleEn))
    .slice(0, DAILY_MAX)
    .map((c, i) => ({
      cardId: c.candidate.cardId,
      input: { i, chunk: c.chunk, example_en: c.exampleEn ?? '', synonyms: c.synonyms ?? [] },
    }));
  const material = new Map<CardId, NoonMaterialItem>();
  if (llmReady !== null && sent.length > 0) {
    const r = await generateNoonMaterial(
      llmReady.llm,
      llmReady.model,
      sent.map((s) => s.input),
    );
    if (r.ok) {
      const matched = matchNoonMaterial(
        sent.map((s) => s.input),
        r.value,
      );
      for (const s of sent) {
        const item = matched.get(s.input.i);
        if (item !== undefined) material.set(s.cardId, item);
      }
    } else if (reason === null) {
      reason = 'llm_batch_failed';
    }
  }
  lap('material');

  const itemOf = (card: PlanCard, withLlm: boolean): NoonItem =>
    buildNoonItem(noonInputOf(card), withLlm ? material.get(card.candidate.cardId) : undefined, planDate);
  const items1 = new Map<CardId, NoonItem>(sel1Cards.map((c) => [c.candidate.cardId, itemOf(c, true)]));
  const postponed = new Set<CardId>(
    sel1Cards.filter((c) => selectNoonMode(modeInputOf(c), items1.get(c.candidate.cardId)) === 'postpone').map((c) => c.candidate.cardId),
  );

  let finalIds = ids1;
  if (postponed.size > 0) {
    const kept = [...byId.values()].filter((c) => {
      const id = c.candidate.cardId;
      return !postponed.has(id) && (ids1.includes(id) || hasText(c.exampleEn) || hasText(c.meaningZh));
    });
    // 已轉成的種子卡是真的卡（`byId` 裡有它們）：視為新卡候選。
    const second = selectFrom(kept, planDate);
    const room2 = seedRoomOf(second);
    const seeds2 = await topUp(room2);
    if (!seeds2.ok) return err(seeds2.error);
    for (const c of seeds2.value) byId.set(c.candidate.cardId, c);
    finalIds = composeIds(second, seeds2.value, room2);
  }

  const noonItems: NoonItem[] = [];
  const cardIds: CardId[] = [];
  for (const id of finalIds) {
    const card = byId.get(id);
    if (card === undefined) continue;
    cardIds.push(id);
    noonItems.push(items1.get(id) ?? itemOf(card, false));
  }

  const remaining = deps.store.countUnusedSeeds === undefined ? null : await deps.store.countUnusedSeeds();
  lap('count');
  deps.logTiming?.(`prepareNoon ms ${marks.map(([name, ms]) => `${name}=${String(ms)}`).join(' ')}`);
  return ok({ cardIds, noonItems, seedRemaining: remaining !== null && remaining.ok ? remaining.value : null, fallbackReason: reason });
}

/** 重讀今天那一列：已凍結就回凍結的名單與原因（不論 status），否則 null。 */
export async function readFrozen(
  deps: Pick<NoonRunDeps, 'store'>,
  planDate: PlanDate,
): Promise<Result<Extract<NoonAttempt, { kind: 'frozen' }> | null, AppError>> {
  const stored = await deps.store.readPlan(planDate);
  if (!stored.ok) return err(stored.error);
  if (stored.value === null || stored.value.noon.preparedAt === null || stored.value.frozen === null) return ok(null);
  return ok({ kind: 'frozen', list: stored.value.frozen, fallbackReason: stored.value.noon.fallbackReason });
}

/**
 * 搶中午租約 → `prepareNoon` → 凍結（§4.14.6 一把租約三個動作）。呼叫端確認過名單還沒凍結。
 * 每一個查詢都帶使用者（由 `deps.store` 綁定）。降級原因與名單同一次寫入。
 * 自己持有租約時失敗才寫 `noon_failure` 並放租約；沒搶到租約不寫（也不轉種子、不呼叫 LLM）。
 */
export async function leaseAndFreeze(deps: NoonRunDeps, planDate: PlanDate): Promise<NoonAttempt> {
  const nowMs = deps.now().getTime();
  const noonClaimedAt = new Date(nowMs).toISOString();
  const staleBefore = new Date(nowMs - NOON_LEASE_SECONDS * 1000).toISOString();

  const lease = await deps.store.claimNoonLease({ planDate, noonClaimedAt, staleBefore });
  if (!lease.ok) return { kind: 'failed', failing: failing('noon', lease.error) };
  if (lease.value === null) return { kind: 'busy' };
  const held = lease.value;

  const giveUp = async (f: Failing): Promise<NoonAttempt> => {
    // 盡力而為：寫失敗也不改變回給呼叫端的原因。
    await deps.store.failNoon({ planDate, lease: held, failure: toNoonFailure(deps.now(), f) });
    return { kind: 'failed', failing: f };
  };

  const computed = await prepareNoon(
    { store: deps.store, llm: deps.llm, now: deps.now, logTiming: deps.logTiming },
    planDate,
    held,
  );
  if (!computed.ok) return giveUp(computed.error);
  const { fallbackReason, ...list } = computed.value;

  const frozen = await deps.store.freezeNoon({
    planDate,
    lease: held,
    preparedAt: deps.now().toISOString(),
    cardIds: list.cardIds,
    noonItems: list.noonItems,
    seedRemaining: list.seedRemaining,
    reason: fallbackReason,
  });
  if (!frozen.ok) return giveUp(failing('save', frozen.error));
  if (frozen.value) return { kind: 'frozen', list, fallbackReason };

  // 租約已被接手：自己的結果丟掉，重讀；已凍結就用它，否則別人還在算。
  const again = await readFrozen(deps, planDate);
  if (!again.ok) return { kind: 'failed', failing: failing('noon', again.error) };
  return again.value ?? { kind: 'busy' };
}
