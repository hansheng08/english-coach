import type { AppError, DailyPlan, PlanFailure, Result } from '@english-coach/contracts';
import type { ApiClient } from '../../api/client';
import { peekPlan, refreshCachedPlan, rememberPlan } from '../../api/plan-cache';

// 晚上頁的計畫流程：與首頁、閱讀頁相同（ARCHITECTURE §5.9.1、`prep.md` §1）。feature 之間不能互相 import（ADR-008 第 3 條），所以各放一份。
// 不讀 `Date` 算經過時間，一律用 timer 計。

export type ReadyPlan = Extract<DailyPlan, { readonly status: 'ready' }>;

export type PlanFlowState =
  | { readonly kind: 'checking' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'failed'; readonly failure: PlanFailure }
  | { readonly kind: 'retrying'; readonly failure: PlanFailure }
  | { readonly kind: 'ready'; readonly plan: ReadyPlan };

/** 掛載時的第一個狀態：有同一天的快取 `ready` 計畫就直接是 `ready`，否則 `checking`（T-071）。 */
export function initialPlanState(): PlanFlowState {
  const plan = peekPlan();
  return plan === null ? { kind: 'checking' } : { kind: 'ready', plan };
}

export const PLAN_POLL_MS = 5_000;
export const PLAN_POLL_MAX_MS = 180_000;

export type PlanFlow = {
  /** 只有 `failed` 時有效（只重試計畫：`planToday`）。 */
  readonly retry: () => void;
  readonly cancel: () => void;
};

/** 請求本身失敗、或 180 秒仍 `pending` 時合成的原因（伺服器沒有給 `failure`）。 */
function syntheticFailure(error: AppError | null): PlanFailure {
  const body =
    error === null
      ? ({ kind: 'plan_not_ready', message: 'the plan was not ready in time', retryable: true } as const)
      : ({ kind: error.kind === 'db_failed' ? 'db_failed' : 'internal', message: error.message, retryable: true } as const);
  return { step: error === null ? 'news' : 'internal', error: body, timeout_sec: null, failed_at: new Date().toISOString() };
}

function toState(result: Result<DailyPlan, AppError>): PlanFlowState {
  if (!result.ok) return { kind: 'failed', failure: syntheticFailure(result.error) };
  const plan = result.value;
  switch (plan.status) {
    case 'ready':
      return { kind: 'ready', plan };
    case 'pending':
      return { kind: 'pending' };
    case 'failed':
      return { kind: 'failed', failure: plan.failure };
    default: {
      const unreachable: never = plan;
      return unreachable;
    }
  }
}

/**
 * 進入頁面：`planToday` → `pending` 每 5 秒再呼叫、最多到第一次 `pending` 後 180 秒；
 * `failed` 自動再呼叫 1 次，仍 `failed` 才顯示「沒備好」；「重試」只呼叫一次 `planToday`，之後不再自動重試。
 */
export function startPlanFlow(client: ApiClient, emit: (state: PlanFlowState) => void): PlanFlow {
  let cancelled = false;
  const cached = peekPlan();
  let current: PlanFlowState = cached === null ? { kind: 'checking' } : { kind: 'ready', plan: cached };
  const timers = new Set<ReturnType<typeof setTimeout>>();

  /** 函式呼叫讓 TypeScript 不把 `cancelled` 在 await 之後還當成 false。 */
  const isCancelled = (): boolean => cancelled;
  const set = (next: PlanFlowState): void => {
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
  const call = (): Promise<Result<DailyPlan, AppError>> => client.planToday();

  async function drive(first: Result<DailyPlan, AppError>, autoRetried: boolean): Promise<void> {
    let result = first;
    let retried = autoRetried;
    let waited = 0;
    for (;;) {
      const state = toState(result);
      set(state);
      if (state.kind === 'ready') rememberPlan(client, result);
      if (isCancelled() || state.kind === 'ready') return;
      if (state.kind === 'failed') {
        if (retried) return;
        retried = true;
        result = await call();
        if (isCancelled()) return;
        continue;
      }
      if (waited >= PLAN_POLL_MAX_MS) {
        set({ kind: 'failed', failure: syntheticFailure(null) });
        return;
      }
      await sleep(PLAN_POLL_MS);
      if (isCancelled()) return;
      waited += PLAN_POLL_MS;
      result = await call();
      if (isCancelled()) return;
    }
  }

  if (cached === null) {
    void call().then((first) => (isCancelled() ? undefined : drive(first, false)));
  } else {
    // 已用快取顯示：背景只呼叫一次，結果不同才換；失敗或沒備好都保留已顯示的計畫。
    void refreshCachedPlan(client, cached, call).then((outcome) => (isCancelled() || outcome.kind === 'keep' ? undefined : drive(outcome.result, false)));
  }

  return {
    retry: () => {
      if (current.kind !== 'failed') return;
      set({ kind: 'retrying', failure: current.failure });
      void call().then((result) => (isCancelled() ? undefined : drive(result, true)));
    },
    cancel: () => {
      cancelled = true;
      for (const id of timers) clearTimeout(id);
      timers.clear();
    },
  };
}
