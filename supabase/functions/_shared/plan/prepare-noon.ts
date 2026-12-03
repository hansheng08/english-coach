// 中午名單的計算（ARCHITECTURE §4.14.6「prepareNoon 的內容」、§4.14.5；T-061a：只用既有的卡，無種子、無 LLM、不 enrich、不讀 settings）。
// 不寫資料庫：搶租約、凍結、記錄失敗由呼叫端做。只 import contracts、domain 與 _shared/db 的型別。
import {
  err,
  ok,
  toApiErrorBody,
  type AppError,
  type CardId,
  type NoonFallbackReason,
  type NoonItem,
  type PlanDate,
  type PlanFailure,
  type Result,
} from '@english-coach/contracts';
import {
  buildNoonItem,
  selectDailyCards,
  selectNoonMode,
  toTaipeiPlanDate,
  type DailyCardSelection,
} from '@english-coach/domain';
import type { NoonList, PlanCard, PlanStore } from '../db/plan-store.ts';

/** 備料或中午計算中某一步的失敗：寫進 `failure` 的資料（§5.9.2）。 */
export type Failing = { readonly step: PlanFailure['step']; readonly error: AppError; readonly timeoutSec: number | null };

export const failing = (step: PlanFailure['step'], error: AppError, timeoutMs: number | null = null): Failing => ({
  step,
  error,
  timeoutSec: error.kind === 'timeout' && timeoutMs !== null ? timeoutMs / 1000 : null,
});

export type PrepareNoonDeps = { readonly store: Pick<PlanStore, 'listCardCandidates'> };

/** 中午租約過期秒數（§4.13.2、§4.14.6）。 */
export const NOON_LEASE_SECONDS = 180;

/** 伺服器合成與計畫路徑共用：名單還沒凍結、別人正在算。 */
export const noonNotReady = (): Failing =>
  failing('noon', { kind: 'plan_not_ready', message: 'the noon list is being prepared by someone else' });

export type NoonRunDeps = {
  readonly store: Pick<PlanStore, 'listCardCandidates' | 'claimNoonLease' | 'freezeNoon' | 'failNoon' | 'readPlan'>;
  readonly now: () => Date;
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

/** §4.14.5 第 1～6 步（沒有種子、沒有 LLM；不改任何卡片）。 */
function selectCards(cards: readonly PlanCard[], planDate: PlanDate): NoonList {
  const byId = new Map<CardId, PlanCard>(cards.map((c) => [c.candidate.cardId, c]));
  const idsOf = (sel: DailyCardSelection): readonly CardId[] => [...sel.oldCardIds, ...sel.newCardIds, ...sel.extraOldCardIds];
  const noonOf = (card: PlanCard): NoonItem =>
    buildNoonItem(
      {
        cardId: card.candidate.cardId,
        chunk: card.chunk,
        state: card.candidate.schedule.state,
        exampleEn: card.exampleEn,
        meaningZh: card.meaningZh,
      },
      undefined,
      planDate,
    );
  const select = (pool: readonly PlanCard[]): readonly CardId[] =>
    idsOf(selectDailyCards({ cards: pool.map((c) => c.candidate), seeds: [], usedSeedChunkIds: new Set<string>() }, planDate));
  const postpones = (card: PlanCard): boolean =>
    selectNoonMode({ state: card.candidate.schedule.state, exampleEn: card.exampleEn, meaningZh: card.meaningZh }, noonOf(card)) ===
    'postpone';

  const first = select(cards);
  const postponed = new Set<CardId>(
    first.filter((id) => {
      const card = byId.get(id);
      return card !== undefined && postpones(card);
    }),
  );
  const chosen =
    postponed.size === 0
      ? first
      : select(
          cards.filter((c) => {
            const id = c.candidate.cardId;
            return !postponed.has(id) && (first.includes(id) || hasText(c.exampleEn) || hasText(c.meaningZh));
          }),
        );
  const items: NoonItem[] = [];
  const ids: CardId[] = [];
  for (const id of chosen) {
    const card = byId.get(id);
    if (card === undefined) continue;
    ids.push(id);
    items.push(noonOf(card));
  }
  return { cardIds: ids, noonItems: items, seedRemaining: null };
}

/**
 * 算中午名單（呼叫端已持有租約 `lease`；本階段用不到，T-025b 轉種子時才用）。
 * 讀候選卡失敗 → `cards`。不呼叫 LLM、不讀 settings、不 enrich。
 */
export async function prepareNoon(deps: PrepareNoonDeps, planDate: PlanDate, lease: string): Promise<Result<NoonList, Failing>> {
  // 只有持有租約的人能算（憑證是 RETURNING 回來的字串，不可能是空的）。
  if (lease.length === 0) return err(failing('internal', { kind: 'internal', message: 'prepareNoon needs the lease it holds' }));
  const cards = await deps.store.listCardCandidates();
  if (!cards.ok) return err(failing('cards', cards.error));
  const pool = excludeTodaysNews(cards.value, planDate);
  if (!pool.ok) return err(failing('cards', pool.error));
  return ok(selectCards(pool.value, planDate));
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
 * 每一個查詢都帶使用者（由 `deps.store` 綁定）。凍結的降級原因本階段一律 `null`。
 * 自己持有租約時失敗才寫 `noon_failure` 並放租約；沒搶到租約不寫。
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

  const computed = await prepareNoon(deps, planDate, held);
  if (!computed.ok) return giveUp(computed.error);

  const frozen = await deps.store.freezeNoon({
    planDate,
    lease: held,
    preparedAt: deps.now().toISOString(),
    cardIds: computed.value.cardIds,
    noonItems: computed.value.noonItems,
    seedRemaining: computed.value.seedRemaining,
    reason: null,
  });
  if (!frozen.ok) return giveUp(failing('save', frozen.error));
  if (frozen.value) return { kind: 'frozen', list: computed.value, fallbackReason: null };

  // 租約已被接手：自己的結果丟掉，重讀；已凍結就用它，否則別人還在算。
  const again = await readFrozen(deps, planDate);
  if (!again.ok) return { kind: 'failed', failing: failing('noon', again.error) };
  return again.value ?? { kind: 'busy' };
}
