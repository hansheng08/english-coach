import {
  DailyPlanSchema,
  err,
  httpStatusOf,
  ok,
  toApiErrorBody,
  TtsSettingsSchema,
  type AppError,
  type Result,
  type TtsProvider,
  type VoiceId,
} from '@english-coach/contracts';
import { toTaipeiPlanDate } from '@english-coach/domain';
import type { AuthContext } from '../_shared/db/auth.ts';
import type { PlanStore } from '../_shared/db/plan-store.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import type { TtsStore } from '../_shared/db/tts-store.ts';
import type { UserDb } from '../_shared/db/user-db.ts';
import type { FetchLike } from '../_shared/news/http.ts';
import { preparePlan, toPlanLlmFailure, type PlanLlm } from '../_shared/plan/prepare.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { loadProviderPick } from '../_shared/settings/provider-settings.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
export type PlanRouteDeps = {
  readonly now: () => Date;
  readonly planStore: (ctx: AuthContext) => PlanStore;
  readonly userDb: (ctx: AuthContext) => UserDb;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  readonly ttsStore: (ctx: AuthContext) => TtsStore;
  readonly providers: Registry;
  readonly fetch: FetchLike;
};
type PlanRoute = (req: Request, ctx: AuthContext, deps: PlanRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

/** 沒有 `pick` 時的語音：`tts` 格是錯誤，這個值不會被用到。 */
const FALLBACK_VOICE: VoiceId = TtsSettingsSchema.parse({}).voice;

/**
 * 一份設定快照＋一次用量，resolve `llm` 與 `tts`；任何一步失敗都放進兩格，不退回預設值（§4.13.4）。
 * `llm` 的錯誤帶階段（`toPlanLlmFailure`，§4.14.6）：中午重試路徑（`api/noon.ts`）重用這個函式，兩條入口不各自判斷。
 */
export async function resolveProviders(
  ctx: AuthContext,
  deps: Pick<PlanRouteDeps, 'now' | 'settingsStore' | 'providers'>,
): Promise<{ readonly llm: PlanLlm; readonly tts: Result<TtsProvider, AppError>; readonly ttsVoice: VoiceId }> {
  const settings = deps.settingsStore(ctx);
  const pick = await loadProviderPick(settings);
  if (!pick.ok) return { llm: err(toPlanLlmFailure('settings', pick.error)), tts: err(pick.error), ttsVoice: FALLBACK_VOICE };
  const voice = pick.value.tts.voice;
  const used = await settings.paidUsageThisMonthNtd(deps.now());
  if (!used.ok) return { llm: err(toPlanLlmFailure('usage', used.error)), tts: err(used.error), ttsVoice: voice };
  const llm = deps.providers.resolve('llm', pick.value, used.value);
  return {
    llm: llm.ok ? ok({ llm: llm.value, model: pick.value.llm.model }) : err(toPlanLlmFailure('resolve', llm.error)),
    tts: deps.providers.resolve('tts', pick.value, used.value),
    ttsVoice: voice,
  };
}

/**
 * POST /plan/today：冪等補做或直接回傳今天的計畫（ARCHITECTURE §4.13.2、§5.1）。不收 body。
 * pending、ready、failed 三種都是 200；只有還沒拿到計畫列之前的錯誤才回錯誤狀態碼（§11.2 v1.12）。
 */
export const postPlanToday: PlanRoute = async (_req, ctx, deps) => {
  const today = toTaipeiPlanDate(deps.now());
  if (!today.ok) return failure({ kind: 'internal', message: 'cannot compute today' });

  // 用量接線（ARCHITECTURE §4.15.6、ADR-019 決定 4）：本檔唯一的 resolve 呼叫點。
  // 讀設定、解析、取用量、resolve 的失敗都放進 `llm`，交給 preparePlan 在認領成功後才寫 failed（§4.13.4）。
  const { llm, tts, ttsVoice } = await resolveProviders(ctx, deps);
  const userDb = deps.userDb(ctx);

  const plan = await preparePlan(
    {
      store: deps.planStore(ctx),
      llm,
      tts,
      ttsVoice,
      ttsStore: deps.ttsStore(ctx),
      recordCall: (r) => userDb.insertProviderCall(r),
      fetch: deps.fetch,
      now: deps.now,
      log: () => undefined,
      logLine: () => undefined,
    },
    ctx.userId,
    today.value,
  );
  if (!plan.ok) return failure(plan.error);

  const body = DailyPlanSchema.safeParse(plan.value);
  if (!body.success) return failure({ kind: 'internal', message: 'plan failed its own schema' });
  return new Response(JSON.stringify(body.data), { status: 200, headers: JSON_HEADERS });
};
