// Schemas for the `settings.*` JSON columns: SrsSettingsSchema (T-008) and NewsSettingsSchema (T-049).
import { z } from 'zod';
import {
  LlmModelIdSchema,
  NEWS_CATEGORIES,
  NewsCategorySchema,
  NtdSchema,
  PlanDateSchema,
  ProviderIdSchema,
  SttModelIdSchema,
  VoiceIdSchema,
  type NewsCategory,
} from './ids.ts';
import { DEFAULT_TTS_VOICE } from './tts.ts';

const DaysSchema = z.number().int().min(1).max(365);

/** 間隔複習設定（ARCHITECTURE §4.2）；預設值只寫在這裡，其他程式一律從設定讀。 */
export const SrsSettingsSchema = z
  .object({
    step_days: z.tuple([DaysSchema, DaysSchema, DaysSchema]).default([3, 7, 14]),
    after_last_days: DaysSchema.default(14),
    forgot_days: DaysSchema.default(1),
  })
  .superRefine((s, ctx) => {
    const [first, second, third] = s.step_days;
    if (second <= first) {
      ctx.addIssue({ code: 'custom', path: ['step_days', 1], message: 'step_days must be strictly increasing' });
    }
    if (third <= second) {
      ctx.addIssue({ code: 'custom', path: ['step_days', 2], message: 'step_days must be strictly increasing' });
    }
    if (s.after_last_days < third) {
      ctx.addIssue({
        code: 'custom',
        path: ['after_last_days'],
        message: 'after_last_days must be >= step_days[2]',
      });
    }
    if (s.forgot_days > first) {
      ctx.addIssue({ code: 'custom', path: ['forgot_days'], message: 'forgot_days must be <= step_days[0]' });
    }
  });

export type SrsSettings = z.infer<typeof SrsSettingsSchema>;

/** 每次 parse 都回新的陣列（預設順序＝NEWS_CATEGORIES，不另寫字串）。 */
const defaultRotationOrder = (): [NewsCategory, NewsCategory, NewsCategory] => [
  NEWS_CATEGORIES[0],
  NEWS_CATEGORIES[1],
  NEWS_CATEGORIES[2],
];

/** 每日新聞類別輪替設定（ARCHITECTURE §11.2、ADR-011 決定 6）；預設值只寫在這裡，其他程式一律從設定讀。 */
export const NewsSettingsSchema = z
  .object({
    rotation_order: z
      .tuple([NewsCategorySchema, NewsCategorySchema, NewsCategorySchema])
      .default(defaultRotationOrder),
    anchor_date: PlanDateSchema.prefault('2026-11-22'),
    lookback_hours: z.number().int().min(1).max(168).default(48),
  })
  .superRefine((s, ctx) => {
    if (new Set(s.rotation_order).size !== s.rotation_order.length) {
      ctx.addIssue({ code: 'custom', path: ['rotation_order'], message: 'rotation_order must list each category once' });
    }
  });

export type NewsSettings = z.infer<typeof NewsSettingsSchema>;

/**
 * TTS 設定（ARCHITECTURE §4.15.1、§4.19）：只有 `provider`、`voice`。T-020 的 SettingsSchema 會把它組進去，形狀不變。
 * 預設值只寫在這裡；`voice` 的預設是 `DEFAULT_TTS_VOICE`。
 */
export const TtsSettingsSchema = z.object({
  provider: ProviderIdSchema.default('gemini'),
  voice: VoiceIdSchema.default(DEFAULT_TTS_VOICE),
});

export type TtsSettings = z.infer<typeof TtsSettingsSchema>;

// ---- T-020：整份設定（ARCHITECTURE §4.15.1）----

const LlmProviderIdSchema = z.enum(['gemini', 'gemini-paid']);
const SttProviderIdSchema = z.enum(['groq', 'gemini', 'gemini-paid', 'azure-speech', 'azure-speech-paid']);
const SpeechProviderIdSchema = z.enum(['azure-speech', 'azure-speech-paid']);
const TtsProviderIdSchema = z.enum(['azure-speech', 'azure-speech-paid', 'gemini', 'gemini-paid']);
const M2SeenSchema = z.array(z.union([z.literal(15), z.literal(60)]));

export const MONTHLY_PAID_CAP_NTD_MAX = 1000;
/** 只給設定頁表單預填，不是寫入預設值（§4.15.5）。 */
export const MONTHLY_PAID_CAP_NTD_PREFILL = 300;
export const MonthlyPaidCapNtdSchema = z.number().int().min(0).max(MONTHLY_PAID_CAP_NTD_MAX).brand<'Ntd'>();

const ProviderGroupsShape = {
  llm: z.object({
    provider: LlmProviderIdSchema.default('gemini'),
    model: LlmModelIdSchema.default('gemini-3.5-flash-lite'),
    diagnose_model: LlmModelIdSchema.nullable().default(null),
  }),
  stt: z.object({
    provider: SttProviderIdSchema.default('groq'),
    model: SttModelIdSchema.default('whisper-large-v3-turbo'),
  }),
  pronunciation: z.object({
    provider: SpeechProviderIdSchema.default('azure-speech'),
    scoring: z.boolean().default(true),
  }),
  tts: z.object({
    provider: TtsProviderIdSchema.default('gemini'),
    voice: VoiceIdSchema.default(DEFAULT_TTS_VOICE),
  }),
};

export const ProviderSettingsSchema = z.object({
  llm: ProviderGroupsShape.llm.prefault({}),
  stt: ProviderGroupsShape.stt.prefault({}),
  pronunciation: ProviderGroupsShape.pronunciation.prefault({}),
  tts: ProviderGroupsShape.tts.prefault({}),
});
export type ProviderSettings = z.infer<typeof ProviderSettingsSchema>;

const voiceMatchesProvider = (provider: string, voice: string): boolean =>
  voice.startsWith('azure:') ? provider.startsWith('azure-speech') : provider.startsWith('gemini');

export const SettingsSchema = ProviderSettingsSchema.extend({
  srs: SrsSettingsSchema.prefault({}),
  news: NewsSettingsSchema.prefault({}),
  cards: z.object({ prefetch: z.boolean().default(true) }).prefault({}),
  ui: z.object({ m2_seen: M2SeenSchema.default([]), shadow_auto_listen: z.boolean().default(false) }).prefault({}),
  paid_consent_at: z.iso.datetime({ offset: true }).nullable().default(null),
  monthly_paid_cap_ntd: MonthlyPaidCapNtdSchema.nullable().default(null),
}).superRefine((s, ctx) => {
  if (!voiceMatchesProvider(s.tts.provider, s.tts.voice)) {
    ctx.addIssue({ code: 'custom', path: ['tts', 'voice'], message: 'tts.voice must belong to tts.provider' });
  }
  if (s.paid_consent_at !== null && s.monthly_paid_cap_ntd === null) {
    ctx.addIssue({ code: 'custom', path: ['monthly_paid_cap_ntd'], message: 'monthly_paid_cap_ntd is required when consent is given' });
  }
});
export type Settings = z.infer<typeof SettingsSchema>;

// ---- slot_start（§4.15.3；UI 是 T-047）----

/** "HH:MM"，24 小時制，分鐘必須是 5 的倍數（Q-37）。 */
export const SlotTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5][05]$/);
export const SLOT_START_DEFAULTS = { morning: '07:30', noon: '12:30', evening: '21:00' } as const;

const toMinutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export const SlotStartSchema = z
  .object({
    morning: SlotTimeSchema.default(SLOT_START_DEFAULTS.morning),
    noon: SlotTimeSchema.default(SLOT_START_DEFAULTS.noon),
    evening: SlotTimeSchema.default(SLOT_START_DEFAULTS.evening),
  })
  .superRefine((s, ctx) => {
    if (toMinutes(s.morning) + 30 > toMinutes(s.noon)) {
      ctx.addIssue({ code: 'custom', path: ['noon'], message: 'noon must be at least 30 minutes after morning' });
    }
    if (toMinutes(s.noon) + 20 > toMinutes(s.evening)) {
      ctx.addIssue({ code: 'custom', path: ['evening'], message: 'evening must be at least 20 minutes after noon' });
    }
    if (toMinutes(s.evening) > 23 * 60 + 25) {
      ctx.addIssue({ code: 'custom', path: ['evening'], message: 'evening must be 23:25 or earlier' });
    }
  });
export type SlotStart = z.infer<typeof SlotStartSchema>;

// ---- POST /settings 的 patch（§4.15.2）----

export const SettingsPatchSchema = z
  .object({
    // patch 的欄位不帶預設值：沒送的鍵必須保持「沒送」，才能逐鍵覆蓋。
    llm: z
      .object({ provider: LlmProviderIdSchema, model: LlmModelIdSchema, diagnose_model: LlmModelIdSchema.nullable() })
      .partial()
      .strict()
      .optional(),
    stt: z.object({ provider: SttProviderIdSchema, model: SttModelIdSchema }).partial().strict().optional(),
    pronunciation: z.object({ provider: SpeechProviderIdSchema, scoring: z.boolean() }).partial().strict().optional(),
    tts: z.object({ provider: TtsProviderIdSchema, voice: VoiceIdSchema }).partial().strict().optional(),
    cards: z.object({ prefetch: z.boolean() }).partial().strict().optional(),
    srs: SrsSettingsSchema.optional(),
    news: NewsSettingsSchema.optional(),
    ui: z
      .object({ m2_seen: M2SeenSchema.optional(), shadow_auto_listen: z.boolean().optional() })
      .strict()
      .refine((u) => u.m2_seen !== undefined || u.shadow_auto_listen !== undefined, { message: 'ui needs at least one key' })
      .optional(),
    slot_start: SlotStartSchema.optional(),
    paid: z
      .object({
        consent: z.boolean(),
        monthly_cap_ntd: MonthlyPaidCapNtdSchema.nullable().optional(),
      })
      .strict()
      .superRefine((p, ctx) => {
        if (p.consent && (p.monthly_cap_ntd === undefined || p.monthly_cap_ntd === null)) {
          ctx.addIssue({ code: 'custom', path: ['monthly_cap_ntd'], message: 'monthly_cap_ntd is required when consent is true' });
        }
      })
      .optional(),
  })
  .strict();
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

export const SettingsResponseSchema = z.object({
  settings: SettingsSchema,
  slotStart: SlotStartSchema,
  paidUsageThisMonthNtd: NtdSchema,
});
export type SettingsResponse = z.infer<typeof SettingsResponseSchema>;
