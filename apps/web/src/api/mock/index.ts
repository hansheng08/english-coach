import {
  DEFAULT_TTS_VOICE,
  err,
  NtdSchema,
  ok,
  SettingsPatchSchema,
  SettingsSchema,
  SlotStartSchema,
  StoragePathSchema,
} from '@english-coach/contracts';
import type { AppError, Settings, SettingsPatch, SettingsResponse } from '@english-coach/contracts';
import type { ApiClient, ApiRuntime } from '../client';
import { DEMO_USER_ID, demoSession } from './fixtures/demo-session';

export const MOCK_MARKER = '__EC_MOCK__';
/** public/mock/tts.wav（約 0.1 秒的靜音）。 */
export const MOCK_TTS_URL = '/mock/tts.wav';
const MOCK_TTS_DURATION_MS = 100;
export const MOCK_SCENARIOS = ['default', 'empty', 'error', 'fallback-article', 'prep-pending', 'offline'] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

const isScenario = (name: string): name is MockScenario => (MOCK_SCENARIOS as readonly string[]).includes(name);

/** `?scenario=<名稱>`：沒有參數 → default；不認得 → default，並把原字串放在 unknown。 */
export function parseScenario(search: string): { readonly scenario: MockScenario; readonly unknown: string | null } {
  const raw = new URLSearchParams(search).get('scenario');
  if (raw === null || raw === '') return { scenario: 'default', unknown: null };
  if (isScenario(raw)) return { scenario: raw, unknown: null };
  return { scenario: 'default', unknown: raw };
}

/** mock 的「本月付費用量（估算）」。 */
export const MOCK_PAID_USAGE_NTD = NtdSchema.parse(42);

function mergeMockPatch(current: Settings, patch: SettingsPatch): Settings {
  return {
    ...current,
    llm: overlay(current.llm, patch.llm),
    stt: overlay(current.stt, patch.stt),
    pronunciation: overlay(current.pronunciation, patch.pronunciation),
    tts: overlay(current.tts, patch.tts),
    cards: overlay(current.cards, patch.cards),
    srs: patch.srs ?? current.srs,
    news: patch.news ?? current.news,
    ui: { m2_seen: [...new Set([...current.ui.m2_seen, ...(patch.ui?.m2_seen ?? [])])].sort((a, b) => a - b) },
  };
}

function overlay<T extends object>(base: T, part: { readonly [K in keyof T]?: T[K] | undefined } | undefined): T {
  if (part === undefined) return base;
  return { ...base, ...Object.fromEntries(Object.entries(part).filter(([, v]) => v !== undefined)) };
}

const issuesOf = (e: { readonly issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[] }): AppError => ({
  kind: 'validation',
  message: 'invalid request',
  issues: e.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
});

/** 資料在記憶體、不發任何網路請求。`error` 讓登入與存設定失敗；其他已知名稱暫同 default。 */
export function createMockApi(search: string): ApiRuntime {
  const { scenario, unknown } = parseScenario(search);
  let settings = SettingsSchema.parse({});
  let slotStart = SlotStartSchema.parse({});
  const snapshot = (): SettingsResponse => ({ settings, slotStart, paidUsageThisMonthNtd: MOCK_PAID_USAGE_NTD });
  const client: ApiClient = {
    getSettings: () => Promise.resolve(ok(snapshot())),
    saveSettings: (raw) => {
      if (scenario === 'error') return Promise.resolve(err({ kind: 'internal', message: 'mock scenario "error": save failed' }));
      const patch = SettingsPatchSchema.safeParse(raw);
      if (!patch.success) return Promise.resolve(err(issuesOf(patch.error)));
      let next = mergeMockPatch(settings, patch.data);
      if (patch.data.paid !== undefined) {
        next = patch.data.paid.consent
          ? { ...next, paid_consent_at: new Date().toISOString(), monthly_paid_cap_ntd: patch.data.paid.monthly_cap_ntd ?? null }
          : { ...next, paid_consent_at: null, monthly_paid_cap_ntd: null };
      }
      const valid = SettingsSchema.safeParse(next);
      if (!valid.success) return Promise.resolve(err(issuesOf(valid.error)));
      settings = valid.data;
      slotStart = patch.data.slot_start ?? slotStart;
      return Promise.resolve(ok(snapshot()));
    },
    getSession: () => Promise.resolve(demoSession()),
    signInWithPassword: () =>
      Promise.resolve(
        scenario === 'error' ? err({ kind: 'unauthenticated', message: 'mock scenario "error": invalid credentials' }) : demoSession(),
      ),
    signOut: () => Promise.resolve(ok(undefined)),
    // 不發網路請求：一律回同一個極短的靜音檔（apps/web/public/mock/tts.wav）。
    tts: () =>
      Promise.resolve(
        ok({
          audioUrl: MOCK_TTS_URL,
          path: StoragePathSchema.parse(`${DEMO_USER_ID}/${'0'.repeat(64)}.mp3`),
          durationMs: MOCK_TTS_DURATION_MS,
          cached: true,
          meta: { ttsProvider: 'azure-speech' as const, voice: DEFAULT_TTS_VOICE },
        }),
      ),
    ttsSignedUrl: () => Promise.resolve(ok(MOCK_TTS_URL)),
  };
  return { client, preview: { marker: MOCK_MARKER, unknownScenario: unknown } };
}
