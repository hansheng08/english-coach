import type { AppError, DailyPlan, Result } from '@english-coach/contracts';
import type { ApiClient } from './client';
import { clearTtsCache } from './tts-cache';

// 今日計畫跨頁快取（T-071，AC-T71-5、-6）：只放記憶體；只有 `ready` 的結果寫入；登出、換人、跨日都不用。

export type CachedPlan = Extract<DailyPlan, { readonly status: 'ready' }>;

type Entry = { readonly userId: string; readonly plan: CachedPlan };

let entry: Entry | null = null;
/** 清空時加一：寫入途中（等 `getSession`）遇到清空就放棄。 */
let generation = 0;

const taipeiFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' });

/** 台北日期 `YYYY-MM-DD`。 */
export function taipeiDay(now: Date): string {
  return taipeiFormat.format(now);
}

/** 同一個台北日期的 `ready` 計畫；沒有或已跨日回 `null`（使用者是否相同由 `refreshCachedPlan` 在背景確認）。 */
export function peekPlan(now: Date = new Date(), userId?: string | null): CachedPlan | null {
  if (entry === null || entry.plan.planDate !== taipeiDay(now)) return null;
  if (userId !== undefined && entry.userId !== userId) return null;
  return entry.plan;
}

export function clearPlanCache(): void {
  generation += 1;
  entry = null;
}

/** 登出或換人：計畫與語音快取一起清空。 */
export function clearAllUserCaches(): void {
  clearPlanCache();
  clearTtsCache();
}

/** 寫入 `ready` 的計畫（其他狀態不收）；使用者 id 讀不到就不存。 */
export function rememberPlan(client: ApiClient, result: Result<DailyPlan, AppError>): void {
  if (!result.ok || result.value.status !== 'ready') return;
  const plan = result.value;
  const gen = generation;
  void client.getSession().then(
    (session) => {
      if (gen !== generation || !session.ok || session.value === null) return;
      entry = { userId: session.value.userId, plan };
    },
    () => undefined,
  );
}

export type RefreshOutcome =
  | { readonly kind: 'keep' }
  | { readonly kind: 'use'; readonly result: Result<DailyPlan, AppError> };

/**
 * 已用快取的計畫顯示後，背景呼叫一次 `call`（`planToday`）：
 * 使用者與快取不同 → 清空，結果照一般流程用；結果是不同的 `ready` → 用新的；其他（相同、`pending`、`failed`、失敗）→ 保留已顯示的計畫。
 */
export async function refreshCachedPlan(
  client: ApiClient,
  shown: CachedPlan,
  call: () => Promise<Result<DailyPlan, AppError>>,
): Promise<RefreshOutcome> {
  const [result, session] = await Promise.all([call(), client.getSession().then((s) => s, () => null)]);
  const userId = session !== null && session.ok && session.value !== null ? session.value.userId : null;
  if (userId === null || (entry !== null && entry.userId !== userId)) {
    clearAllUserCaches();
    return { kind: 'use', result };
  }
  if (result.ok && result.value.status === 'ready') {
    return JSON.stringify(result.value) === JSON.stringify(shown) ? { kind: 'keep' } : { kind: 'use', result };
  }
  return { kind: 'keep' };
}
