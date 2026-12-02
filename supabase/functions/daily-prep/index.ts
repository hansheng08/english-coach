import { denoEnv } from '../_shared/config/deno-env.ts';
import { loadSupabaseSecretEnv } from '../_shared/config/env.ts';
import { sumPaidUsageThisMonthNtd } from '../_shared/db/paid-usage.ts';
import { planStoreFrom } from '../_shared/db/plan-store.ts';
import { insertProviderCall } from '../_shared/db/provider-call.ts';
import { createServiceClient, listProfileUserIds } from '../_shared/db/service-db.ts';
import { createProviders, realFetch } from '../_shared/providers/wiring.ts';
import { createDailyPrepHandler } from './handler.ts';
import { makePrepareUser } from './prepare-user.ts';

// 只做組裝（ARCHITECTURE §4.12.1）：secret client 只在這裡建立；使用者資料的查詢都經 planStoreFrom(client.plan, userId)。
const now = (): Date => new Date();

Deno.serve(
  createDailyPrepHandler({
    env: loadSupabaseSecretEnv(denoEnv),
    open: (env) => {
      const client = createServiceClient(env);
      const providers = createProviders({ env: denoEnv, fetch: realFetch });
      return {
        listUserIds: () => listProfileUserIds(client.plan),
        prepare: makePrepareUser({
          usage: (userId, at) => sumPaidUsageThisMonthNtd(client.plan, userId, at),
          providers,
          storeFor: (userId) => planStoreFrom(client.plan, userId),
          recordCall: (userId, r) => insertProviderCall(client.plan, userId, r),
          fetch: realFetch,
          now,
          log: (line) => {
            console.log(line);
          },
        }),
      };
    },
    now,
    log: (line) => {
      console.log(line);
    },
  }),
);
