import {
  httpStatusOf,
  NoonTodayRequestSchema,
  NoonTodaySchema,
  toApiErrorBody,
  type AppError,
  type NoonFallbackReason,
  type NoonToday,
  type PlanDate,
  type PlanFailure,
  type ValidationIssue,
} from '@english-coach/contracts';
import { toTaipeiPlanDate } from '@english-coach/domain';
import type { AuthContext } from '../_shared/db/auth.ts';
import type { NoonList } from '../_shared/db/plan-store.ts';
import {
  leaseAndFreeze,
  NOON_LEASE_SECONDS,
  noonNotReady,
  readFrozen,
  recordLlmCalls,
  toNoonFailure,
} from '../_shared/plan/prepare-noon.ts';
import { resolveProviders, type PlanRouteDeps } from './plan.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type NoonRouteDeps = Pick<PlanRouteDeps, 'now' | 'planStore' | 'userDb' | 'settingsStore' | 'providers'>;
type NoonRoute = (req: Request, ctx: AuthContext, deps: NoonRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

const validation = (issues: ValidationIssue[]): Response => failure({ kind: 'validation', message: 'invalid request', issues });

function respond(body: NoonToday): Response {
  const parsed = NoonTodaySchema.safeParse(body);
  if (!parsed.success) return failure({ kind: 'internal', message: 'noon response failed its own schema' });
  return new Response(JSON.stringify(parsed.data), { status: 200, headers: JSON_HEADERS });
}

const ready = (planDate: PlanDate, list: NoonList, noonFallbackReason: NoonFallbackReason | null): Response =>
  respond({
    status: 'ready',
    planDate,
    cardIds: [...list.cardIds],
    noonItems: [...list.noonItems],
    seedRemaining: list.seedRemaining,
    noonFallbackReason,
  });

const failed = (planDate: PlanDate, failure_: PlanFailure): Response => respond({ status: 'failed', planDate, failure: failure_ });

/** 未過期：不早於 `now − 180 秒`（與 `claimPlan` 同一判斷，差幾秒無妨；真正決定的是 SQL 條件）。 */
const isFresh = (claimedAt: string, now: Date): boolean => Date.parse(claimedAt) >= now.getTime() - NOON_LEASE_SECONDS * 1000;

/**
 * POST /noon/today（ARCHITECTURE §4.14.6）：`retry` 省略或 false＝只讀檢查；`retry: true`＝才會算。
 * 三種結果都是 200；只有讀到計畫列之前的錯誤才回錯誤狀態碼。檢查路徑絕不寫入資料庫。
 */
export const postNoonToday: NoonRoute = async (req, ctx, deps) => {
  let json: unknown;
  try {
    json = (await req.json()) as unknown;
  } catch {
    return validation([{ path: 'body', message: 'body must be JSON' }]);
  }
  const body = NoonTodayRequestSchema.safeParse(json);
  if (!body.success) {
    return validation(
      body.error.issues.map((i) => ({
        path: i.path.map(String).join('.'),
        message: i.code === 'unrecognized_keys' ? `unrecognized keys: ${i.keys.join(', ')}` : i.message,
      })),
    );
  }

  const now = deps.now();
  const today = toTaipeiPlanDate(now);
  if (!today.ok) return failure({ kind: 'internal', message: 'cannot compute today' });
  const planDate = today.value;
  const store = deps.planStore(ctx);

  const stored = await store.readPlan(planDate);
  if (!stored.ok) return failure(stored.error);

  // 第 1 列：沒有列 → 合成的 failed（不建列、不呼叫 claimPlan）。
  if (stored.value === null) return failed(planDate, toNoonFailure(now, noonNotReady()));
  const { plan, claimedAt, noon, frozen } = stored.value;

  // 第 2 列：已凍結 → ready＋凍結的名單，不論計畫狀態，也不論 retry。
  if (noon.preparedAt !== null && frozen !== null) return ready(planDate, frozen, noon.fallbackReason);

  // 第 3、4 列：計畫備料中、或有人在算名單 → pending。
  if (plan.status === 'pending' && isFresh(claimedAt, now)) return respond({ status: 'pending', planDate });
  if (noon.claimedAt !== null && isFresh(noon.claimedAt, now)) return respond({ status: 'pending', planDate });

  // 第 5 列。
  if (!body.data.retry) return failed(planDate, noon.failure ?? toNoonFailure(now, noonNotReady()));

  // 重試路徑（§4.14.6）：照 `/plan/today` 的組裝讀設定、取用量、resolve `llm`（失敗只讓 `prepareNoon` 走「沒有 LLM」路徑，不是中午失敗），
  // enrich 與中午素材每次實際送出的請求各記一筆 provider_call。檢查路徑不會走到這裡。
  const { llm } = await resolveProviders(ctx, deps);
  const userDb = deps.userDb(ctx);
  const recording = recordLlmCalls(llm, {
    now: deps.now,
    recordCall: (r) => userDb.insertProviderCall(r),
    logLine: () => undefined,
  });
  const attempt = await leaseAndFreeze({ store, now: deps.now, llm: recording.llm }, planDate);
  switch (attempt.kind) {
    case 'frozen':
      return ready(planDate, attempt.list, attempt.fallbackReason);
    case 'failed':
      return failed(planDate, toNoonFailure(deps.now(), attempt.failing));
    case 'busy': {
      const again = await readFrozen({ store }, planDate);
      if (!again.ok) return failure(again.error);
      return again.value === null
        ? respond({ status: 'pending', planDate })
        : ready(planDate, again.value.list, again.value.fallbackReason);
    }
    default: {
      const unreachable: never = attempt;
      return unreachable;
    }
  }
};
