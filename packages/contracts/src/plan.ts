// daily_plan 的跨網路與 jsonb 形狀（ARCHITECTURE §4.13.1、§4.14.1、§5.9.2；T-025a）。
import { z } from 'zod';
import { ApiErrorBodySchema } from './errors.ts';
import {
  ArticleIdSchema,
  CardIdSchema,
  LlmModelIdSchema,
  NewsCategorySchema,
  PlanDateSchema,
  ProviderIdSchema,
  QuestionIdSchema,
  StoragePathSchema,
  VoiceIdSchema,
} from './ids.ts';
import { NewsChunkSchema } from './news.ts';

/** daily_plan.shadow_items 的一個元素（jsonb 的鍵用 snake_case）；陣列位置就是 item_index（0～4）。 */
export const ShadowItemSchema = z.object({
  source: z.enum(['news', 'rewrite']),
  text: z.string().min(1),
  tts_path: StoragePathSchema.nullable(),
});
export type ShadowItem = z.infer<typeof ShadowItemSchema>;
export const ShadowItemsSchema = z.array(ShadowItemSchema).max(5);

/** daily_plan.noon_items 的一個元素（jsonb，snake_case）。欄位是 null＝那部分素材缺少。 */
export const NoonItemSchema = z.object({
  card_id: CardIdSchema,
  plain_en: z.string().nullable(),
  cloze_en: z.string().nullable(),
  distractors: z.array(z.string()).length(3).nullable(),
  context_zh: z.string().nullable(),
  blocks: z.array(z.string()).min(3).max(6).nullable(),
  shuffled_order: z.array(z.number().int().min(0)).nullable(),
});
export type NoonItem = z.infer<typeof NoonItemSchema>;
export const NoonItemsSchema = z.array(NoonItemSchema).max(25);

/** 中午素材 LLM 的回應（ARCHITECTURE §4.14.3）：只檢查形狀，不 strict（外部回應）；內容規則在 `buildNoonItem` 逐張檢查。 */
export const NoonMaterialResponseSchema = z.object({
  items: z.array(
    z.object({
      i: z.number().int(),
      plain_en: z.string(),
      distractors: z.array(z.string()),
      context_zh: z.string(),
      blocks: z.array(z.string()),
    }),
  ),
});
export type NoonMaterialResponse = z.infer<typeof NoonMaterialResponseSchema>;
export type NoonMaterialItem = NoonMaterialResponse['items'][number];

export const PLAN_FAILURE_STEPS = ['news', 'rewrite', 'cards', 'noon', 'tts', 'save', 'internal'] as const;
export const PlanFailureSchema = z.object({
  step: z.enum(PLAN_FAILURE_STEPS),
  error: ApiErrorBodySchema.shape.error,
  timeout_sec: z.number().int().positive().nullable(),
  failed_at: z.iso.datetime({ offset: true }),
});
export type PlanFailure = z.infer<typeof PlanFailureSchema>;

export const DAILY_PLAN_STATUSES = ['pending', 'ready', 'failed'] as const;

/** 本次備料實際送出請求用到的名稱（§4.8.5、§4.13.4）。沒送出該能力的請求就是 null；不得用設定或預設值補。 */
export const PlanMetaSchema = z.object({
  llmProvider: ProviderIdSchema.nullable(),
  llmModel: LlmModelIdSchema.nullable(),
  ttsProvider: ProviderIdSchema.nullable(),
  ttsVoice: VoiceIdSchema.nullable(),
});
export type PlanMeta = z.infer<typeof PlanMetaSchema>;

/** 中午名單走了「沒有 LLM」路徑的原因（§4.14.6 v1.23）。寫入與 DB check ④只用這些值。 */
export const NOON_FALLBACK_REASONS = [
  'settings_read_failed',
  'usage_read_failed',
  'no_consent',
  'monthly_cap_reached',
  'resolve_failed',
  'llm_batch_failed',
] as const;
export const NoonFallbackReasonSchema = z.enum(NOON_FALLBACK_REASONS);
export type NoonFallbackReason = (typeof NOON_FALLBACK_REASONS)[number];

/**
 * 回應 parse：缺鍵或 null 得 null；已知值原樣；其他字串（含空字串）收成 'unknown'。
 * 'unknown' 只存在於 parse 結果，伺服器不得寫入或輸出（§4.14.6）。
 */
export const NoonFallbackReasonFieldSchema = z.preprocess(
  (v) => (v === undefined ? null : v),
  z.union([
    z.null(),
    NoonFallbackReasonSchema,
    z.string().transform(() => 'unknown' as const),
  ]),
);
export type NoonFallbackReasonParsed = NoonFallbackReason | 'unknown' | null;

/** POST /plan/today 的回應（跨網路）。最外層 camelCase；裡面重用既有的 jsonb 形狀。 */
export const DailyPlanSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending'), planDate: PlanDateSchema }),
  z.object({ status: z.literal('failed'), planDate: PlanDateSchema, failure: PlanFailureSchema }),
  z.object({
    status: z.literal('ready'),
    planDate: PlanDateSchema,
    plannedCategory: NewsCategorySchema,
    actualCategory: NewsCategorySchema,
    categorySkipped: z.array(NewsCategorySchema),
    isFallbackArticle: z.boolean(),
    article: z.object({
      id: ArticleIdSchema,
      title: z.string(),
      sourceName: z.string(),
      originalUrl: z.string(),
      rewrittenText: z.string(),
      sentences: z.array(z.string()),
      chunks: z.array(NewsChunkSchema),
    }),
    shadowItems: ShadowItemsSchema,
    noonItems: NoonItemsSchema,
    cardIds: z.array(CardIdSchema).max(25),
    tonightQuestion: z
      .object({
        id: QuestionIdSchema,
        text: z.string(),
        category: z.enum(['intro', 'behavioral', 'technical']),
        citedExperience: z.string().nullable(),
      })
      .nullable(),
    seedRemaining: z.number().int().min(0).nullable(),
    meta: PlanMetaSchema.nullable().default(null),
    fallbackReason: PlanFailureSchema.nullable().default(null),
    noonFallbackReason: NoonFallbackReasonFieldSchema,
  }),
]);
export type DailyPlan = z.infer<typeof DailyPlanSchema>;

/** POST /noon/today 的請求本體；`{}` 等於 `retry: false`。 */
export const NoonTodayRequestSchema = z.strictObject({ retry: z.boolean().default(false) });
export type NoonTodayRequest = z.infer<typeof NoonTodayRequestSchema>;

/** POST /noon/today 的回應（跨網路；z.object，多的鍵丟掉）。 */
export const NoonTodaySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending'), planDate: PlanDateSchema }),
  z.object({
    status: z.literal('ready'),
    planDate: PlanDateSchema,
    cardIds: z.array(CardIdSchema).max(25),
    noonItems: NoonItemsSchema,
    seedRemaining: z.number().int().min(0).nullable(),
    noonFallbackReason: NoonFallbackReasonFieldSchema,
  }),
  z.object({ status: z.literal('failed'), planDate: PlanDateSchema, failure: PlanFailureSchema }),
]);
export type NoonToday = z.infer<typeof NoonTodaySchema>;

/** evening_answer.failure（jsonb）。status = 'failed' 若且唯若有值（既有 check）。 */
export const ANSWER_FAILURE_STEPS = ['upload', 'stt', 'diagnose', 'chunks'] as const;
export const AnswerFailureSchema = z.object({
  step: z.enum(ANSWER_FAILURE_STEPS),
  error: ApiErrorBodySchema.shape.error,
  failed_at: z.iso.datetime({ offset: true }),
  attempt: z.number().int().min(1),
});
export type AnswerFailure = z.infer<typeof AnswerFailureSchema>;
