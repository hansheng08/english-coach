import {
  httpStatusOf,
  SettingsPatchSchema,
  SettingsResponseSchema,
  SettingsSchema,
  SlotStartSchema,
  toApiErrorBody,
  type AppError,
  type ValidationIssue,
} from '@english-coach/contracts';
import type { AuthContext } from '../_shared/db/auth.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import { mergeSettings } from '../_shared/settings/merge.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依。 */
type SettingsRouteDeps = {
  readonly now: () => Date;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
};
type SettingsRoute = (req: Request, ctx: AuthContext, deps: SettingsRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

const toIssues = (issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string; readonly code: string; readonly keys?: readonly string[] }[], prefix: readonly string[] = []): ValidationIssue[] =>
  issues.map((i) => ({
    path: [...prefix, ...i.path.map(String)].join('.'),
    message: i.code === 'unrecognized_keys' && i.keys !== undefined ? `unrecognized keys: ${i.keys.join(', ')}` : i.message,
  }));

const validation = (issues: ValidationIssue[]): Response =>
  failure({ kind: 'validation', message: 'invalid request', issues });

/** 讀取＋補預設值＋回應；GET 與 POST 共用（§4.15.2 回應、§4.15.6）。 */
async function respond(store: SettingsStore, now: Date): Promise<Response> {
  const read = await store.read();
  if (!read.ok) return failure(read.error);
  const settings = SettingsSchema.safeParse(read.value.settings);
  const slotStart = SlotStartSchema.safeParse(read.value.slotStart);
  // 讀到不合格的值（理論上不會）→ internal，不默默換成預設值（§4.15.1）。
  if (!settings.success || !slotStart.success) return failure({ kind: 'internal', message: 'stored settings are invalid' });
  const usage = await store.paidUsageThisMonthNtd(now);
  if (!usage.ok) return failure(usage.error);
  const body = SettingsResponseSchema.safeParse({ settings: settings.data, slotStart: slotStart.data, paidUsageThisMonthNtd: usage.value });
  if (!body.success) return failure({ kind: 'internal', message: 'settings response failed its own schema' });
  return new Response(JSON.stringify(body.data), { status: 200, headers: JSON_HEADERS });
}

/** GET /settings：每次即時加總本月用量（§4.15.6）。 */
export const getSettings: SettingsRoute = (_req, ctx, deps) => respond(deps.settingsStore(ctx), deps.now());

/**
 * POST /settings（§4.15.2）：patch → read → 合併 → 整份驗證 → paid（先）→ write → 回應。
 * 任何一步失敗都不寫後面的步驟；paid 成功而 write 失敗時回 500（付費同意已生效，下次 GET 可見）。
 */
export const postSettings: SettingsRoute = async (req, ctx, deps) => {
  let json: unknown;
  try {
    json = (await req.json()) as unknown;
  } catch {
    return validation([{ path: 'body', message: 'body must be JSON' }]);
  }
  const patch = SettingsPatchSchema.safeParse(json);
  if (!patch.success) return validation(toIssues(patch.error.issues));

  const store = deps.settingsStore(ctx);
  const read = await store.read();
  if (!read.ok) return failure(read.error);
  const current = SettingsSchema.safeParse(read.value.settings);
  const currentSlot = SlotStartSchema.safeParse(read.value.slotStart);
  if (!current.success || !currentSlot.success) return failure({ kind: 'internal', message: 'stored settings are invalid' });

  const merged = SettingsSchema.safeParse(mergeSettings(current.data, patch.data));
  if (!merged.success) return validation(toIssues(merged.error.issues));

  if (patch.data.paid !== undefined) {
    const paid = await store.setPaidConsent(patch.data.paid.consent, patch.data.paid.monthly_cap_ntd ?? null);
    if (!paid.ok) return failure(paid.error);
  }
  const written = await store.write(merged.data, patch.data.slot_start ?? null);
  if (!written.ok) return failure(written.error);

  return respond(store, deps.now());
};
