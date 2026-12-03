import { err, map, type AppError, type Ntd, type Result, type UserId } from '@english-coach/contracts';
import type { PlanStore } from '../_shared/db/plan-store.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import type { FetchLike } from '../_shared/news/http.ts';
import { runPrepare, type PlanDeps } from '../_shared/plan/prepare.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { parseProviderPick } from '../_shared/settings/provider-settings.ts';
import type { DailyPrepSession } from './handler.ts';

export type PrepareUserDeps = {
  readonly usage: (userId: UserId, now: Date) => Promise<Result<Ntd, AppError>>;
  readonly providers: Registry;
  readonly storeFor: (userId: UserId) => PlanStore;
  /** 寫一筆 provider_call，帶該使用者的 id（§4.12.5）。 */
  readonly recordCall: (userId: UserId, r: ProviderCallRecord) => Promise<Result<null, AppError>>;
  readonly fetch: FetchLike;
  readonly now: () => Date;
  readonly log: (line: string) => void;
};

/**
 * 每位使用者：讀自己的設定、解析成一份 `pick`、算一次本月付費用量，再用同一份 `pick` 與用量 resolve `llm` 與 `tts`（§4.13.4）。
 * 任何一步失敗都不退回預設值或 0，而是把錯誤放進 `PlanDeps`，由 `runPrepare` 在認領成功後才處理；已備好的計畫不看它。
 */
export const makePrepareUser =
  (deps: PrepareUserDeps): DailyPrepSession['prepare'] =>
  async (userId, planDate) => {
    const store = deps.storeFor(userId);
    const read = await store.readProviderSettings();
    const pick = read.ok ? parseProviderPick(read.value) : err(read.error);
    const used = pick.ok ? await deps.usage(userId, deps.now()) : err(pick.error);

    let llm: PlanDeps['llm'];
    let tts: PlanDeps['tts'];
    if (pick.ok && used.ok) {
      llm = map(deps.providers.resolve('llm', pick.value, used.value), (provider) => ({ llm: provider, model: pick.value.llm.model }));
      tts = deps.providers.resolve('tts', pick.value, used.value);
    } else {
      const failure: AppError = !pick.ok ? pick.error : !used.ok ? used.error : { kind: 'internal', message: 'unreachable' };
      llm = err(failure);
      tts = err(failure);
    }

    return runPrepare(
      {
        store,
        llm,
        tts,
        recordCall: (r) => deps.recordCall(userId, r),
        fetch: deps.fetch,
        now: deps.now,
        log: () => undefined,
        logLine: deps.log,
      },
      userId,
      planDate,
      { noonBeforeFail: true },
    );
  };
