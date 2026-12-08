// 付費同意的唯一寫入入口（ARCHITECTURE §4.9 第 1 點、CLAUDE.md §5 第 14 條）：用 secret 金鑰呼叫 `set_paid_consent()`。
// 只有 `supabase/functions/api/**` 可以 import 本檔（ADR-008 修訂 4 第 17 條）；user_id 一律來自 AuthContext。
import { err, ok, tryCatchAsync, type AppError, type Ntd, type Result, type UserId } from '@english-coach/contracts';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseSecretEnv } from '../config/env.ts';
import type { AuthContext } from './auth.ts';
import { runDb, type DbResponse } from './client.ts';

/** `set_paid_consent` 用到的最小 client 介面（`rpc`）。 */
export interface ConsentClient {
  rpc(fn: 'set_paid_consent', args: Readonly<Record<string, unknown>>): PromiseLike<DbResponse<unknown>>;
}

/** 撤回同意（`consent = false`）時 `capNtd` 一律不送（函式會把兩個鍵一起刪掉）。 */
export async function setPaidConsent(
  client: ConsentClient,
  userId: UserId,
  consent: boolean,
  capNtd: Ntd | null,
): Promise<Result<null, AppError>> {
  const res = await runDb('set paid consent', () =>
    client.rpc('set_paid_consent', {
      p_user_id: userId,
      p_granted: consent,
      p_monthly_cap_ntd: consent ? capNtd : null,
    }),
  );
  if (!res.ok) return err(res.error);
  return ok(null);
}

/** api/index.ts 的接線：secret client 在這裡才建立，不傳出去。 */
export function createPaidConsentSetter(
  ctx: AuthContext,
  env: SupabaseSecretEnv,
): (consent: boolean, capNtd: Ntd | null) => Promise<Result<null, AppError>> {
  return async (consent, capNtd) => {
    const made = await tryCatchAsync(
      () =>
        Promise.resolve(
          createClient(env.url, env.secretKey, {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          }),
        ),
      (): AppError => ({ kind: 'internal', message: 'secret client unavailable' }),
    );
    if (!made.ok) return err(made.error);
    const sb = made.value;
    return setPaidConsent({ rpc: (fn, args) => sb.rpc(fn, args) }, ctx.userId, consent, capNtd);
  };
}
