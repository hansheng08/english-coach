// SettingsStore：GET／POST /settings 的資料入口（ARCHITECTURE §4.15）。使用者 client、受 RLS 限制；
// 付費同意只經 paid-consent.ts（secret 金鑰）。對外只有回 Result 的函式，不交出 client（ADR-008 修訂 1）。
import { err, ok, type AppError, type Ntd, type Result, type Settings, type SlotStart, type UserId } from '@english-coach/contracts';
import type { SupabaseEnv, SupabaseSecretEnv } from '../config/env.ts';
import type { AuthContext } from './auth.ts';
import { createUserClient, runDb, type DbResponse, type PlanDbClient } from './client.ts';
import { createPaidConsentSetter } from './paid-consent.ts';
import { sumPaidUsageThisMonthNtd } from './paid-usage.ts';

type Res<T> = Promise<Result<T, AppError>>;

export type SettingsStore = {
  readonly read: () => Res<{ readonly settings: unknown; readonly slotStart: unknown }>;
  /** 付費鍵保留原值：送出的 jsonb 不含 `paid_consent_at`、`monthly_paid_cap_ntd`，由 `write_profile_settings()` 用 `settings || …` 寫回。 */
  readonly write: (settings: Settings, slotStart: SlotStart | null) => Res<null>;
  readonly setPaidConsent: (consent: boolean, capNtd: Ntd | null) => Res<null>;
  readonly paidUsageThisMonthNtd: (now: Date) => Res<Ntd>;
};

/** SettingsStore 用到的 client：查詢鏈（讀 profile、加總用量）與 `rpc`。 */
export type SettingsDbClient = {
  readonly plan: PlanDbClient;
  rpc(fn: 'write_profile_settings', args: Readonly<Record<string, unknown>>): PromiseLike<DbResponse<unknown>>;
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function settingsStoreFrom(
  client: SettingsDbClient,
  userId: UserId,
  setPaid: SettingsStore['setPaidConsent'],
): SettingsStore {
  return {
    read: async () => {
      const res = await runDb('select profile settings', () =>
        client.plan.from('profile').select('settings, slot_start').eq('user_id', userId).maybeSingle(),
      );
      if (!res.ok) return err(res.error);
      const row: unknown = res.value;
      if (row === null || row === undefined) return ok({ settings: {}, slotStart: {} });
      if (!isRecord(row)) return err({ kind: 'db_failed', message: 'select profile returned an unexpected shape' });
      return ok({ settings: row['settings'] ?? {}, slotStart: row['slot_start'] ?? {} });
    },
    write: async (settings, slotStart) => {
      const rest = Object.fromEntries(
        Object.entries(settings).filter(([key]) => key !== 'paid_consent_at' && key !== 'monthly_paid_cap_ntd'),
      );
      const res = await runDb('write profile settings', () =>
        client.rpc('write_profile_settings', { p_settings: rest, p_slot_start: slotStart }),
      );
      return res.ok ? ok(null) : err(res.error);
    },
    setPaidConsent: setPaid,
    paidUsageThisMonthNtd: (now) => sumPaidUsageThisMonthNtd(client.plan, userId, now),
  };
}

/** api/index.ts 的接線。`secretEnv` 失敗時，只有付費同意會回 internal；其他方法照常。 */
export function createSettingsStore(
  ctx: AuthContext,
  env: SupabaseEnv,
  secretEnv: Result<SupabaseSecretEnv, AppError>,
): SettingsStore {
  const user = createUserClient(ctx, env);
  const setPaid: SettingsStore['setPaidConsent'] = secretEnv.ok
    ? createPaidConsentSetter(ctx, secretEnv.value)
    : () => Promise.resolve(err(secretEnv.error));
  return settingsStoreFrom({ plan: user.plan, rpc: (fn, args) => user.rpc(fn, args) }, ctx.userId, setPaid);
}
