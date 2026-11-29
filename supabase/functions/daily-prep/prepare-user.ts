import { err, map, type AppError, type Ntd, type Result, type UserId } from '@english-coach/contracts';
import type { PlanStore } from '../_shared/db/plan-store.ts';
import type { FetchLike } from '../_shared/news/http.ts';
import { runPrepare } from '../_shared/plan/prepare.ts';
import { DEFAULT_SETTINGS, type Registry } from '../_shared/providers/registry.ts';
import type { DailyPrepSession } from './handler.ts';

export type PrepareUserDeps = {
  readonly usage: (userId: UserId, now: Date) => Promise<Result<Ntd, AppError>>;
  readonly providers: Registry;
  readonly storeFor: (userId: UserId) => PlanStore;
  readonly fetch: FetchLike;
  readonly now: () => Date;
};

/** 每個使用者先讀本月付費用量再 resolve；讀不到就回錯誤，不退回 0（ARCHITECTURE §4.12.5）。 */
export const makePrepareUser =
  (deps: PrepareUserDeps): DailyPrepSession['prepare'] =>
  async (userId, planDate) => {
    const now = deps.now();
    const used = await deps.usage(userId, now);
    if (!used.ok) return err(used.error);
    const llm = map(deps.providers.resolve('llm', DEFAULT_SETTINGS, used.value), (provider) => ({
      llm: provider,
      model: DEFAULT_SETTINGS.llm.model,
    }));
    return runPrepare(
      { store: deps.storeFor(userId), llm, fetch: deps.fetch, now: deps.now, log: () => undefined },
      userId,
      planDate,
    );
  };
