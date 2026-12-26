import type { AppError, DailyPlan, NoonToday, PlanFailure, Result } from '@english-coach/contracts';
import type { ApiClient } from '../../api/client';
import { peekPlan, refreshCachedPlan, rememberPlan } from '../../api/plan-cache';

// 中午名單的檢查流程（ARCHITECTURE §4.14.6、§5.9.1；`noon.md` §0b）。不讀 `Date` 算經過時間：一律用 timer 計。

/** 名單已凍結時的內容：`NoonToday.ready` 去掉 `status`。 */
export type NoonList = Omit<Extract<NoonToday, { readonly status: 'ready' }>, 'status'>;

export type NoonListState =
  | { readonly kind: 'checking' }
  | { readonly kind: 'waiting' }
  | { readonly kind: 'retrying' }
  | { readonly kind: 'error'; readonly error: AppError }
  | { readonly kind: 'failed'; readonly failure: PlanFailure }
  | { readonly kind: 'frozen'; readonly list: NoonList };

export const PLAN_POLL_MS = 5_000;
export const NOON_POLL_MS = 3_000;
export const POLL_MAX_MS = 180_000;
export const RETRY_TIMEOUT_MS = 170_000;

export type NoonFlow = {
  /** 只有 `failed` 時有效；其他狀態（含 `retrying`）呼叫不會多送請求。 */
  readonly retry: () => void;
  readonly cancel: () => void;
};

/** 輪詢逾時與重試逾時共用的合成失敗（`noon`／`plan_not_ready`）。 */
function syntheticFailure(): PlanFailure {
  return {
    step: 'noon',
    error: { kind: 'plan_not_ready', message: 'the noon list was not ready in time', retryable: true },
    timeout_sec: null,
    failed_at: new Date().toISOString(),
  };
}

function readyList(source: NoonList): NoonList {
  return {
    planDate: source.planDate,
    cardIds: source.cardIds,
    noonItems: source.noonItems,
    seedRemaining: source.seedRemaining,
    noonFallbackReason: source.noonFallbackReason,
  };
}

/** 掛載時的第一個狀態：計畫快取有同一天的 `ready` 計畫就直接是 `frozen`（T-071），否則 `checking`。 */
export function initialNoonState(): NoonListState {
  const plan = peekPlan();
  return plan === null ? { kind: 'checking' } : { kind: 'frozen', list: readyList(plan) };
}

/** 進入流程：先 `planToday`，沒備好改問 `noonToday`；`emit` 收每一次狀態變化。 */
export function startNoonFlow(client: ApiClient, emit: (state: NoonListState) => void): NoonFlow {
  let cancelled = false;
  const cached = peekPlan();
  let current: NoonListState = initialNoonState();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let controller: AbortController | null = null;

  /** 函式呼叫讓 TypeScript 不把 `cancelled` 在 await 之後還當成 false。 */
  const isCancelled = (): boolean => cancelled;

  const set = (next: NoonListState): void => {
    if (isCancelled()) return;
    current = next;
    emit(next);
  };

  const sleep = (ms: number): Promise<void> =>
    new Promise<void>((resolve) => {
      const id = setTimeout(() => {
        timers.delete(id);
        resolve();
      }, ms);
      timers.add(id);
    });

  async function apply(result: Result<NoonToday, AppError>): Promise<void> {
    if (!result.ok) {
      set({ kind: 'error', error: result.error });
      return;
    }
    const value = result.value;
    switch (value.status) {
      case 'ready':
        set({ kind: 'frozen', list: readyList(value) });
        return;
      case 'failed':
        set({ kind: 'failed', failure: value.failure });
        return;
      case 'pending':
        await poll();
        return;
      default: {
        const unreachable: never = value;
        return unreachable;
      }
    }
  }

  /** 每 3 秒檢查一次（一律 `retry: false`），最多 180 秒；回 `ready`／`failed` 立即切換。 */
  async function poll(): Promise<void> {
    set({ kind: 'waiting' });
    for (let waited = 0; waited < POLL_MAX_MS; waited += NOON_POLL_MS) {
      await sleep(NOON_POLL_MS);
      if (isCancelled()) return;
      const result = await client.noonToday(false);
      if (isCancelled()) return;
      if (result.ok && result.value.status === 'pending') continue;
      await apply(result);
      return;
    }
    set({ kind: 'failed', failure: syntheticFailure() });
  }

  async function enter(): Promise<void> {
    const { planToday } = client;
    if (cached === null) {
      await enterWith(await planToday());
      return;
    }
    // 已用快取的名單顯示：背景呼叫一次 `planToday`，結果不同才換；失敗或沒備好都保留。
    const outcome = await refreshCachedPlan(client, cached, planToday);
    if (isCancelled() || outcome.kind === 'keep') return;
    await enterWith(outcome.result);
  }

  async function enterWith(first: Result<DailyPlan, AppError>): Promise<void> {
    const { planToday } = client;
    let plan = first;
    for (let waited = 0; ; waited += PLAN_POLL_MS) {
      if (isCancelled()) return;
      if (!plan.ok) {
        set({ kind: 'error', error: plan.error });
        return;
      }
      if (plan.value.status === 'ready') {
        rememberPlan(client, plan);
        set({ kind: 'frozen', list: readyList(plan.value) });
        return;
      }
      if (plan.value.status === 'failed' || waited >= POLL_MAX_MS) break;
      await sleep(PLAN_POLL_MS);
      if (isCancelled()) return;
      plan = await planToday();
    }
    const checked = await client.noonToday(false);
    if (isCancelled()) return;
    await apply(checked);
  }

  async function doRetry(): Promise<void> {
    if (current.kind !== 'failed') return;
    set({ kind: 'retrying' });
    const ctl = new AbortController();
    controller = ctl;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => {
        resolve('timeout');
      }, RETRY_TIMEOUT_MS);
      timers.add(timer);
    });
    const outcome = await Promise.race([client.noonToday(true, ctl.signal), timedOut]);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(timer);
    }
    if (isCancelled()) return;
    if (outcome === 'timeout') {
      ctl.abort();
      set({ kind: 'failed', failure: syntheticFailure() });
      return;
    }
    await apply(outcome);
  }

  void enter();

  return {
    retry: () => {
      void doRetry();
    },
    cancel: () => {
      cancelled = true;
      for (const id of timers) clearTimeout(id);
      timers.clear();
      controller?.abort();
    },
  };
}
