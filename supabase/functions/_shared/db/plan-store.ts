// PlanStore：備料（daily-prep、POST /plan/today）要讀寫的資料（ARCHITECTURE §4.13.2、§4.12.5、§4.6）。
// 使用者 client 與 secret client 共用同一個實作；碰到使用者資料表的每一次查詢都帶 `eq('user_id', userId)`（CLAUDE.md §5 第 15 條）。
// 錯誤訊息只有操作名稱與 Postgres 錯誤碼，不含資料。
import {
  ArticleIdSchema,
  CardIdSchema,
  CardScheduleSchema,
  CardSourceTypeSchema,
  DailyPlanSchema,
  err,
  NewsCategorySchema,
  NewsChunkSchema,
  NewsSettingsSchema,
  NoonFallbackReasonSchema,
  NoonItemsSchema,
  ok,
  PlanDateSchema,
  PlanFailureSchema,
  LlmModelIdSchema,
  ProviderIdSchema,
  QuestionIdSchema,
  VoiceIdSchema,
  type AppError,
  type ArticleId,
  type CardEnrichment,
  type CardId,
  type CardSourceType,
  type DailyPlan,
  type NewsArticleContent,
  type NewsCategory,
  type NewsChunk,
  type NewsSettings,
  type NoonFallbackReason,
  type NoonItem,
  type PlanDate,
  type PlanFailure,
  type PlanMeta,
  type QuestionId,
  type Result,
  type ShadowItem,
  type UserId,
} from '@english-coach/contracts';
import { addDays, toTaipeiPlanDate, type CardCandidate, type QuestionCandidate } from '@english-coach/domain';
import { z } from 'zod';
import type { SupabaseEnv } from '../config/env.ts';
import type { NewsSource } from '../news/types.ts';
import type { AuthContext } from './auth.ts';
import { applyCardEnrichment } from './cards.ts';
import { createUserClient, runDb, type DbResponse, type PlanDbClient } from './client.ts';

/** `daily_plan` 的中午欄位原值（時間字串不經 `Date` 轉換；憑證＝`claimedAt` 原字串，§4.14.6）。 */
export type StoredNoon = {
  readonly preparedAt: string | null;
  readonly claimedAt: string | null;
  readonly failure: PlanFailure | null;
  readonly fallbackReason: NoonFallbackReason | null;
};

/** 中午名單三欄（凍結後才有意義）。 */
export type NoonList = {
  readonly cardIds: readonly CardId[];
  readonly noonItems: readonly NoonItem[];
  readonly seedRemaining: number | null;
};

/** `frozen` 只在 `noon.preparedAt` 不是 null 時有值（不論 `status`）。 */
export type StoredPlan = {
  readonly plan: DailyPlan;
  readonly claimedAt: string;
  readonly noon: StoredNoon;
  readonly frozen: NoonList | null;
};

export type ArticleInsert = {
  readonly sourceId: string;
  readonly category: NewsCategory;
  readonly url: string;
  readonly sha256: string;
  readonly title: string;
  readonly publishedAt: string;
  readonly content: NewsArticleContent;
};

export type CompleteInput = {
  readonly planDate: PlanDate;
  readonly claimedAt: string;
  readonly actualCategory: NewsCategory;
  readonly categorySkipped: readonly NewsCategory[];
  readonly articleId: ArticleId;
  readonly isFallbackArticle: boolean;
  readonly shadowItems: readonly ShadowItem[];
  readonly tonightQuestionId: QuestionId | null;
  /** 實際送出請求用到的名稱；沒送出就是 null（§4.13.4）。和「完成」同一個 update。 */
  readonly meta?: PlanMeta;
  /** 供應商錯誤讓計畫退回舊文章的原因；其他情況 null（§4.13.4）。 */
  readonly fallbackReason?: PlanFailure | null;
};

/** 沒有新文章時退回的舊文章：跟讀句與語塊要從它來。 */
export type FallbackArticle = {
  readonly id: ArticleId;
  readonly category: NewsCategory;
  readonly sentences: readonly string[];
  readonly chunks: readonly NewsChunk[];
};

/** 選卡用：排程欄位＋中午素材要的欄位（不含 card 的其他欄）。 */
export type PlanCard = {
  readonly candidate: CardCandidate;
  readonly chunk: string;
  readonly exampleEn: string | null;
  readonly meaningZh: string | null;
  readonly sourceType: CardSourceType;
  /** 中午素材要送給 LLM 的同義替換；沒讀到就是空陣列（選填，以字面值建 `PlanCard` 的既有測試不必補）。 */
  readonly synonyms?: readonly string[] | undefined;
};

/** 前一晚首答的診斷；形狀由呼叫端用 contracts 的 evening schema 解析（§4.6）。 */
export type RewriteSource = { readonly diagnosis: unknown; readonly upgradeChunks: unknown };

type Res<T> = Promise<Result<T, AppError>>;

export type PlanStore = {
  /** 搶認領：`insert … on conflict do nothing`；true＝這次插入成功（搶到）。 */
  readonly insertPending: (input: { readonly planDate: PlanDate; readonly plannedCategory: NewsCategory; readonly claimedAt: string }) => Res<boolean>;
  readonly readPlan: (planDate: PlanDate) => Res<StoredPlan | null>;
  /** `failed`，或 `pending` 而且 `claimed_at < staleBefore` → 改回 pending 並寫 claimedAt；true＝搶到。 */
  readonly reclaim: (input: { readonly planDate: PlanDate; readonly claimedAt: string; readonly staleBefore: string }) => Res<boolean>;
  /** 條件 `status = 'pending' and claimed_at = claimedAt`；false＝被別人接手。 */
  readonly complete: (input: CompleteInput) => Res<boolean>;
  /**
   * 搶中午租約（§4.14.6）：回 `RETURNING` 的 `noon_claimed_at` 原字串（＝憑證）；null＝已凍結或別人持有未過期的租約。
   * 呼叫端以 `deps.now()` 算 `noonClaimedAt`、`staleBefore`。
   */
  readonly claimNoonLease: (input: { readonly planDate: PlanDate; readonly noonClaimedAt: string; readonly staleBefore: string }) => Res<string | null>;
  /** 凍結名單：憑證原樣比對；false＝租約已被接手或已凍結（自己的結果丟掉）。 */
  readonly freezeNoon: (input: {
    readonly planDate: PlanDate;
    readonly lease: string;
    readonly preparedAt: string;
    readonly cardIds: readonly CardId[];
    readonly noonItems: readonly NoonItem[];
    readonly seedRemaining: number | null;
    readonly reason: NoonFallbackReason | null;
  }) => Res<boolean>;
  /** 記錄中午失敗並放租約：憑證原樣比對；false＝沒持有租約，不寫。 */
  readonly failNoon: (input: { readonly planDate: PlanDate; readonly lease: string; readonly failure: PlanFailure }) => Res<boolean>;
  readonly fail: (input: { readonly planDate: PlanDate; readonly claimedAt: string; readonly failure: PlanFailure }) => Res<boolean>;
  readonly readNewsSettings: () => Res<NewsSettings>;
  /** `profile.settings` 原值（只 select `settings`、帶 `user_id`）；沒有列或沒有 settings → `{}`；解析由呼叫端（`parseProviderPick`）做。 */
  readonly readProviderSettings: () => Res<unknown>;
  readonly listNewsSources: () => Res<readonly NewsSource[]>;
  readonly isArticleUsed: (key: { readonly url: string; readonly sha256: string }) => Res<boolean>;
  readonly insertArticle: (input: ArticleInsert) => Res<ArticleId>;
  readonly readFallbackArticle: (planned: NewsCategory) => Res<FallbackArticle | null>;
  readonly listCardCandidates: () => Res<readonly PlanCard[]>;
  /**
   * 種子補位（ARCHITECTURE §4.22.6）：只呼叫 rpc `top_up_seed_cards`（`p_user_id` 取自 store，`p_limit` 是 `limit`）；回插入成功的卡，依函式的順序（batch → id）。
   * 回的張數少於 `limit` 不算失敗。回形狀不符 → `db_failed`。
   */
  readonly topUpSeedCards: (limit: number) => Res<readonly PlanCard[]>;
  /** 還沒轉成卡、也沒被其他來源同一語塊佔用的種子數（rpc `count_unused_seeds`）；回的不是非負整數 → `db_failed`。 */
  readonly countUnusedSeeds: () => Res<number>;
  /** 逐張 `applyCardEnrichment`（只補空欄位）；回成功張數，單張失敗略過。沒有 `rpc` 時 `err`。 */
  readonly enrichCards: (results: readonly { readonly cardId: CardId; readonly enrichment: CardEnrichment }[]) => Res<number>;
  readonly listQuestionCandidates: () => Res<readonly QuestionCandidate[]>;
  readonly readRewriteSource: (planDate: PlanDate) => Res<RewriteSource | null>;
};

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);

const shapeError = (op: string): AppError => ({ kind: 'db_failed', message: `${op} returned an unexpected shape` });

async function selectRows(op: string, query: PromiseLike<{ data: unknown; error: { code?: string | undefined; message: string } | null }>): Res<readonly Readonly<Record<string, unknown>>[]> {
  const res = await runDb(op, () => query);
  if (!res.ok) return err(res.error);
  if (!Array.isArray(res.value)) return err(shapeError(op));
  const rows: readonly unknown[] = res.value;
  const out: Readonly<Record<string, unknown>>[] = [];
  for (const row of rows) {
    if (!isRecord(row)) return err(shapeError(op));
    out.push(row);
  }
  return ok(out);
}

async function selectOne(op: string, query: PromiseLike<{ data: unknown; error: { code?: string | undefined; message: string } | null }>): Res<Readonly<Record<string, unknown>> | null> {
  const res = await runDb(op, () => query);
  if (!res.ok) return err(res.error);
  if (res.value === null) return ok(null);
  return isRecord(res.value) ? ok(res.value) : err(shapeError(op));
}

const NewsSourceRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  feed_url: z.string(),
  category: NewsCategorySchema,
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  fetch_mode: z.enum(['rss_full', 'rss_then_page']),
  include_url_pattern: z.string().nullable(),
  enabled: z.boolean(),
});

const CardRowSchema = z.object({
  id: CardIdSchema,
  chunk: z.string(),
  example_en: z.string().nullable(),
  meaning_zh: z.string().nullable(),
  state: z.string(),
  correct_count: z.number(),
  interval_step: z.number(),
  due_date: z.string().nullable(),
  priority_new: z.boolean(),
  created_at: z.string(),
  source_type: CardSourceTypeSchema,
  synonyms: z.array(z.string()).nullable().optional(),
});

const QuestionRowSchema = z.object({
  id: QuestionIdSchema,
  source: z.enum(['resume', 'bank']),
  category: z.enum(['intro', 'behavioral', 'technical']),
  retired: z.boolean(),
});

/** readPlan 的今晚題目附加欄位：缺鍵或型別不對一律 shapeError，不補預設值。 */
const TonightQuestionExtraSchema = z.object({ cited_experience: z.string().nullable(), retired: z.boolean() });

const AnswerRowSchema =z.object({ question_id: z.string(), created_at: z.string() });

const PLAN_COLUMNS =
  'plan_date, planned_category, actual_category, category_skipped, article_id, is_fallback_article, shadow_items, noon_items, card_ids, tonight_question_id, status, failure, claimed_at, seed_remaining, provider_meta, fallback_reason, noon_prepared_at, noon_claimed_at, noon_failure, noon_fallback_reason';

/** daily_plan.provider_meta（jsonb，snake_case）。 */
const ProviderMetaRowSchema = z.object({
  llm_provider: ProviderIdSchema.nullable(),
  llm_model: LlmModelIdSchema.nullable(),
  tts_provider: ProviderIdSchema.nullable(),
  tts_voice: VoiceIdSchema.nullable(),
});

const ARTICLE_COLUMNS = 'id, source_id, title, original_url, rewritten_text, sentences, chunks';

const TAIPEI_MIDNIGHT = 'T00:00:00+08:00';

/** `createUserDb(ctx)` 的同類：使用者 client（受 RLS 限制），user_id 取自 AuthContext。 */
export function createPlanStore(ctx: AuthContext, env: SupabaseEnv): PlanStore {
  return planStoreFrom(createUserClient(ctx, env).plan, ctx.userId);
}

export function planStoreFrom(client: PlanDbClient, userId: UserId): PlanStore {
  const mine = (table: string) => client.from(table);
  const orOwnOrShared = `user_id.eq.${userId},user_id.is.null`;

  const readReadyParts = async (row: Readonly<Record<string, unknown>>): Res<DailyPlan> => {
    // 不走 NoonFallbackReasonFieldSchema：庫裡的非法值要回 db_failed，不能被收成 'unknown' 再輸出（§4.14.6）。
    const reason = NoonFallbackReasonSchema.nullable().safeParse(row['noon_fallback_reason'] ?? null);
    if (!reason.success) return err(shapeError('select daily_plan'));
    const articleId = row['article_id'];
    if (typeof articleId !== 'string') return err(shapeError('select daily_plan'));
    const article = await selectOne(
      'select news_article',
      mine('news_article').select(ARTICLE_COLUMNS).eq('id', articleId).eq('user_id', userId).maybeSingle(),
    );
    if (!article.ok) return err(article.error);
    if (article.value === null) return err(shapeError('select news_article'));
    const sourceId = article.value['source_id'];
    const source =
      typeof sourceId === 'string' ? await selectOne('select news_source', mine('news_source').select('id, name').eq('id', sourceId).maybeSingle()) : ok(null);
    if (!source.ok) return err(source.error);
    const questionId = row['tonight_question_id'];
    const question =
      typeof questionId === 'string'
        ? await selectOne(
            'select question',
            mine('question').select('id, text, category, cited_experience, retired').eq('id', questionId).or(orOwnOrShared).maybeSingle(),
          )
        : ok(null);
    if (!question.ok) return err(question.error);
    const extra = question.value === null ? null : TonightQuestionExtraSchema.safeParse(question.value);
    if (extra !== null && !extra.success) return err(shapeError('select question'));
    const citedExperience = extra === null || extra.data.retired ? null : extra.data.cited_experience;
    const rawMeta = row['provider_meta'] ?? null;
    const metaRow = rawMeta === null ? null : ProviderMetaRowSchema.safeParse(rawMeta);
    if (metaRow !== null && !metaRow.success) return err(shapeError('select daily_plan'));
    const meta =
      metaRow === null
        ? null
        : {
            llmProvider: metaRow.data.llm_provider,
            llmModel: metaRow.data.llm_model,
            ttsProvider: metaRow.data.tts_provider,
            ttsVoice: metaRow.data.tts_voice,
          };
    const parsed = DailyPlanSchema.safeParse({
      status: 'ready',
      planDate: row['plan_date'],
      plannedCategory: row['planned_category'],
      actualCategory: row['actual_category'],
      categorySkipped: row['category_skipped'],
      isFallbackArticle: row['is_fallback_article'],
      article: {
        id: article.value['id'],
        title: article.value['title'],
        sourceName: source.value?.['name'] ?? '',
        originalUrl: article.value['original_url'],
        rewrittenText: article.value['rewritten_text'],
        sentences: article.value['sentences'],
        chunks: article.value['chunks'],
      },
      shadowItems: row['shadow_items'],
      noonItems: row['noon_items'],
      cardIds: row['card_ids'],
      tonightQuestion:
        question.value === null
          ? null
          : { id: question.value['id'], text: question.value['text'], category: question.value['category'], citedExperience },
      seedRemaining: row['seed_remaining'] ?? null,
      meta,
      fallbackReason: row['fallback_reason'] ?? null,
      noonFallbackReason: reason.data,
    });
    return parsed.success ? ok(parsed.data) : err(shapeError('select daily_plan'));
  };

  const NoonColumnsSchema = z.object({
    noon_prepared_at: z.string().nullable(),
    noon_claimed_at: z.string().nullable(),
    noon_failure: PlanFailureSchema.nullable(),
    noon_fallback_reason: NoonFallbackReasonSchema.nullable(),
  });
  const FrozenColumnsSchema = z.object({
    card_ids: z.array(CardIdSchema).max(25),
    noon_items: NoonItemsSchema,
    seed_remaining: z.number().int().min(0).nullable(),
  });

  /** 四個中午欄（缺列或 SQL null 當 null）與凍結的名單；不合形狀一律 db_failed。 */
  const readNoonParts = (row: Readonly<Record<string, unknown>>): Result<{ noon: StoredNoon; frozen: NoonList | null }, AppError> => {
    const cols = NoonColumnsSchema.safeParse({
      noon_prepared_at: row['noon_prepared_at'] ?? null,
      noon_claimed_at: row['noon_claimed_at'] ?? null,
      noon_failure: row['noon_failure'] ?? null,
      noon_fallback_reason: row['noon_fallback_reason'] ?? null,
    });
    if (!cols.success) return err(shapeError('select daily_plan'));
    const noon: StoredNoon = {
      preparedAt: cols.data.noon_prepared_at,
      claimedAt: cols.data.noon_claimed_at,
      failure: cols.data.noon_failure,
      fallbackReason: cols.data.noon_fallback_reason,
    };
    if (noon.preparedAt === null) return ok({ noon, frozen: null });
    const list = FrozenColumnsSchema.safeParse({
      card_ids: row['card_ids'],
      noon_items: row['noon_items'],
      seed_remaining: row['seed_remaining'] ?? null,
    });
    if (!list.success) return err(shapeError('select daily_plan'));
    return ok({
      noon,
      frozen: { cardIds: list.data.card_ids, noonItems: list.data.noon_items, seedRemaining: list.data.seed_remaining },
    });
  };

  const readPlan: PlanStore['readPlan'] = async (planDate) => {
    const row = await selectOne(
      'select daily_plan',
      mine('daily_plan').select(PLAN_COLUMNS).eq('user_id', userId).eq('plan_date', planDate).maybeSingle(),
    );
    if (!row.ok) return err(row.error);
    if (row.value === null) return ok(null);
    const claimedAt = row.value['claimed_at'];
    if (typeof claimedAt !== 'string') return err(shapeError('select daily_plan'));
    const parts = readNoonParts(row.value);
    if (!parts.ok) return err(parts.error);
    const { noon, frozen } = parts.value;
    const status = row.value['status'];
    if (status === 'pending') return ok({ plan: { status: 'pending', planDate }, claimedAt, noon, frozen });
    if (status === 'failed') {
      const failure = PlanFailureSchema.safeParse(row.value['failure']);
      if (!failure.success) return err(shapeError('select daily_plan'));
      return ok({ plan: { status: 'failed', planDate, failure: failure.data }, claimedAt, noon, frozen });
    }
    if (status !== 'ready') return err(shapeError('select daily_plan'));
    const plan = await readReadyParts(row.value);
    if (!plan.ok) return err(plan.error);
    return ok({ plan: plan.value, claimedAt, noon, frozen });
  };

  /** 一列 `card`（snake_case；多出的欄位如 `chunk_key` 忽略）→ `PlanCard`；形狀不符 → `db_failed`。 */
  const planCardFrom = (row: unknown, op: string): Result<PlanCard, AppError> => {
    const parsed = CardRowSchema.safeParse(row);
    if (!parsed.success) return err(shapeError(op));
    const r = parsed.data;
    const schedule = CardScheduleSchema.safeParse({
      state: r.state,
      correctCount: r.correct_count,
      intervalStep: r.interval_step,
      dueDate: r.due_date,
    });
    const createdAtMs = Date.parse(r.created_at);
    if (!schedule.success || Number.isNaN(createdAtMs)) return err(shapeError(op));
    return ok({
      candidate: { cardId: r.id, schedule: schedule.data, priorityNew: r.priority_new, createdAtMs },
      chunk: r.chunk,
      exampleEn: r.example_en,
      meaningZh: r.meaning_zh,
      sourceType: r.source_type,
      synonyms: r.synonyms ?? [],
    });
  };

  /** 沒有 `rpc` 的 client（舊式字面值）呼叫它時得到 `error`，不丟例外。 */
  const rpcOf = (fn: string, args: Readonly<Record<string, unknown>>): PromiseLike<DbResponse<unknown>> =>
    client.rpc?.(fn, args) ?? Promise.resolve({ data: null, error: { message: 'this client has no rpc' } });
  const callRpc = (fn: string, args: Readonly<Record<string, unknown>>): Res<unknown> => runDb(fn, () => rpcOf(fn, args));

  return {
    insertPending: async ({ planDate, plannedCategory, claimedAt }) => {
      const rows = await selectRows(
        'insert daily_plan',
        mine('daily_plan')
          .upsert(
            { user_id: userId, plan_date: planDate, planned_category: plannedCategory, status: 'pending', claimed_at: claimedAt },
            { onConflict: 'user_id,plan_date', ignoreDuplicates: true },
          )
          .select('plan_date'),
      );
      return rows.ok ? ok(rows.value.length > 0) : err(rows.error);
    },

    readPlan,

    reclaim: async ({ planDate, claimedAt, staleBefore }) => {
      const rows = await selectRows(
        'update daily_plan',
        mine('daily_plan')
          .update({ status: 'pending', error: null, failure: null, claimed_at: claimedAt })
          .eq('user_id', userId)
          .eq('plan_date', planDate)
          .or(`status.eq.failed,and(status.eq.pending,claimed_at.lt."${staleBefore}")`)
          .select('plan_date'),
      );
      return rows.ok ? ok(rows.value.length > 0) : err(rows.error);
    },

    complete: async (input) => {
      const rows = await selectRows(
        'update daily_plan',
        mine('daily_plan')
          .update({
            status: 'ready',
            actual_category: input.actualCategory,
            category_skipped: [...input.categorySkipped],
            article_id: input.articleId,
            is_fallback_article: input.isFallbackArticle,
            shadow_items: [...input.shadowItems],
            tonight_question_id: input.tonightQuestionId,
            ...(input.meta === undefined
              ? {}
              : {
                  provider_meta: {
                    llm_provider: input.meta.llmProvider,
                    llm_model: input.meta.llmModel,
                    tts_provider: input.meta.ttsProvider,
                    tts_voice: input.meta.ttsVoice,
                  },
                }),
            ...(input.fallbackReason === undefined ? {} : { fallback_reason: input.fallbackReason }),
            error: null,
            failure: null,
          })
          .eq('user_id', userId)
          .eq('plan_date', input.planDate)
          .eq('status', 'pending')
          .eq('claimed_at', input.claimedAt)
          .not('noon_prepared_at', 'is', null)
          .select('plan_date'),
      );
      return rows.ok ? ok(rows.value.length > 0) : err(rows.error);
    },

    claimNoonLease: async ({ planDate, noonClaimedAt, staleBefore }) => {
      const rows = await selectRows(
        'update daily_plan',
        mine('daily_plan')
          .update({ noon_claimed_at: noonClaimedAt })
          .eq('user_id', userId)
          .eq('plan_date', planDate)
          .is('noon_prepared_at', null)
          .or(`noon_claimed_at.is.null,noon_claimed_at.lt.${staleBefore}`)
          .select('noon_claimed_at'),
      );
      if (!rows.ok) return err(rows.error);
      const first = rows.value[0];
      if (first === undefined) return ok(null);
      const lease = first['noon_claimed_at'];
      return typeof lease === 'string' ? ok(lease) : err(shapeError('update daily_plan'));
    },

    freezeNoon: async ({ planDate, lease, preparedAt, cardIds, noonItems, seedRemaining, reason }) => {
      const rows = await selectRows(
        'update daily_plan',
        mine('daily_plan')
          .update({
            card_ids: [...cardIds],
            noon_items: [...noonItems],
            seed_remaining: seedRemaining,
            noon_prepared_at: preparedAt,
            noon_failure: null,
            noon_fallback_reason: reason,
            noon_claimed_at: null,
          })
          .eq('user_id', userId)
          .eq('plan_date', planDate)
          .is('noon_prepared_at', null)
          .eq('noon_claimed_at', lease)
          .select('plan_date'),
      );
      return rows.ok ? ok(rows.value.length > 0) : err(rows.error);
    },

    failNoon: async ({ planDate, lease, failure }) => {
      const rows = await selectRows(
        'update daily_plan',
        mine('daily_plan')
          .update({ noon_failure: failure, noon_claimed_at: null })
          .eq('user_id', userId)
          .eq('plan_date', planDate)
          .is('noon_prepared_at', null)
          .eq('noon_claimed_at', lease)
          .select('plan_date'),
      );
      return rows.ok ? ok(rows.value.length > 0) : err(rows.error);
    },

    fail: async ({ planDate, claimedAt, failure }) => {
      const rows = await selectRows(
        'update daily_plan',
        mine('daily_plan')
          .update({ status: 'failed', error: failure.error.kind, failure })
          .eq('user_id', userId)
          .eq('plan_date', planDate)
          .eq('status', 'pending')
          .eq('claimed_at', claimedAt)
          .select('plan_date'),
      );
      return rows.ok ? ok(rows.value.length > 0) : err(rows.error);
    },

    readNewsSettings: async () => {
      const row = await selectOne('select profile', mine('profile').select('settings').eq('user_id', userId).maybeSingle());
      if (!row.ok) return err(row.error);
      const settings = row.value?.['settings'];
      const news = isRecord(settings) ? settings['news'] : undefined;
      const parsed = NewsSettingsSchema.safeParse(news ?? {});
      return parsed.success ? ok(parsed.data) : err({ kind: 'internal', message: 'profile.settings.news is invalid' });
    },

    readProviderSettings: async () => {
      const row = await selectOne('select profile', mine('profile').select('settings').eq('user_id', userId).maybeSingle());
      if (!row.ok) return err(row.error);
      const settings = row.value?.['settings'];
      return ok(settings ?? {});
    },

    listNewsSources: async () => {
      const rows = await selectRows(
        'select news_source',
        mine('news_source').select('id, name, feed_url, category, priority, fetch_mode, include_url_pattern, enabled'),
      );
      if (!rows.ok) return err(rows.error);
      const sources: NewsSource[] = [];
      for (const row of rows.value) {
        const parsed = NewsSourceRowSchema.safeParse(row);
        if (!parsed.success) return err(shapeError('select news_source'));
        const r = parsed.data;
        sources.push({
          id: r.id,
          name: r.name,
          feedUrl: r.feed_url,
          category: r.category,
          priority: r.priority,
          fetchMode: r.fetch_mode,
          includeUrlPattern: r.include_url_pattern,
          enabled: r.enabled,
        });
      }
      return ok(sources);
    },

    isArticleUsed: async ({ url, sha256 }) => {
      const byUrl = await selectRows(
        'select news_article',
        mine('news_article').select('id').eq('user_id', userId).eq('original_url', url).limit(1),
      );
      if (!byUrl.ok) return err(byUrl.error);
      if (byUrl.value.length > 0) return ok(true);
      const byHash = await selectRows(
        'select news_article',
        mine('news_article').select('id').eq('user_id', userId).eq('original_sha256', sha256).limit(1),
      );
      return byHash.ok ? ok(byHash.value.length > 0) : err(byHash.error);
    },

    insertArticle: async (input) => {
      const row = await selectOne(
        'insert news_article',
        mine('news_article')
          .insert({
            user_id: userId,
            source_id: input.sourceId,
            category: input.category,
            original_url: input.url,
            original_sha256: input.sha256,
            title: input.title,
            published_at: input.publishedAt,
            rewritten_text: input.content.rewritten_text,
            sentences: input.content.sentences,
            chunks: input.content.chunks,
          })
          .select('id')
          .maybeSingle(),
      );
      if (!row.ok) return err(row.error);
      const id = ArticleIdSchema.safeParse(row.value?.['id']);
      return id.success ? ok(id.data) : err(shapeError('insert news_article'));
    },

    readFallbackArticle: async (planned) => {
      const columns = 'id, category, sentences, chunks';
      const preferred = await selectRows(
        'select news_article',
        mine('news_article')
          .select(columns)
          .eq('user_id', userId)
          .is('read_at', null)
          .eq('category', planned)
          .order('published_at', { ascending: false })
          .limit(1),
      );
      if (!preferred.ok) return err(preferred.error);
      const chosen =
        preferred.value.length > 0
          ? preferred
          : await selectRows(
              'select news_article',
              mine('news_article').select(columns).eq('user_id', userId).is('read_at', null).order('published_at', { ascending: false }).limit(1),
            );
      if (!chosen.ok) return err(chosen.error);
      const row = chosen.value[0];
      if (row === undefined) return ok(null);
      const id = ArticleIdSchema.safeParse(row['id']);
      const category = NewsCategorySchema.safeParse(row['category']);
      const sentences = z.array(z.string()).safeParse(row['sentences']);
      const chunks = z.array(NewsChunkSchema).safeParse(row['chunks']);
      return id.success && category.success && sentences.success && chunks.success
        ? ok({ id: id.data, category: category.data, sentences: sentences.data, chunks: chunks.data })
        : err(shapeError('select news_article'));
    },

    listCardCandidates: async () => {
      const rows = await selectRows(
        'select card',
        mine('card')
          .select('id, chunk, example_en, meaning_zh, synonyms, state, correct_count, interval_step, due_date, priority_new, created_at, source_type')
          .eq('user_id', userId)
          .or('state.eq.collected,state.eq.learning,state.eq.reviewing'),
      );
      if (!rows.ok) return err(rows.error);
      const cards: PlanCard[] = [];
      for (const row of rows.value) {
        const card = planCardFrom(row, 'select card');
        if (!card.ok) return err(card.error);
        cards.push(card.value);
      }
      return ok(cards);
    },

    topUpSeedCards: async (limit) => {
      const res = await callRpc('top_up_seed_cards', { p_user_id: userId, p_limit: limit });
      if (!res.ok) return err(res.error);
      if (!Array.isArray(res.value)) return err(shapeError('top_up_seed_cards'));
      const rows: readonly unknown[] = res.value;
      const cards: PlanCard[] = [];
      for (const row of rows) {
        const card = planCardFrom(row, 'top_up_seed_cards');
        if (!card.ok) return err(card.error);
        cards.push(card.value);
      }
      return ok(cards);
    },

    countUnusedSeeds: async () => {
      const res = await callRpc('count_unused_seeds', { p_user_id: userId });
      if (!res.ok) return err(res.error);
      const count = z.number().int().min(0).safeParse(res.value);
      return count.success ? ok(count.data) : err(shapeError('count_unused_seeds'));
    },

    enrichCards: async (results) => {
      if (client.rpc === undefined) return err({ kind: 'internal', message: 'this client has no rpc' });
      let written = 0;
      for (const { cardId, enrichment } of results) {
        const applied = await applyCardEnrichment({ from: mine, rpc: rpcOf }, userId, cardId, enrichment);
        if (applied.ok) written += 1;
      }
      return ok(written);
    },

    listQuestionCandidates: async () => {
      const questions = await selectRows(
        'select question',
        mine('question').select('id, source, category, retired').or(orOwnOrShared).eq('retired', false),
      );
      if (!questions.ok) return err(questions.error);
      const answers = await selectRows(
        'select evening_answer',
        mine('evening_answer').select('question_id, created_at').eq('user_id', userId).eq('kind', 'first'),
      );
      if (!answers.ok) return err(answers.error);
      const asked = new Map<string, { count: number; last: PlanDate | null }>();
      for (const row of answers.value) {
        const a = AnswerRowSchema.safeParse(row);
        if (!a.success) return err(shapeError('select evening_answer'));
        const date = toTaipeiPlanDate(new Date(a.data.created_at));
        if (!date.ok) return err(shapeError('select evening_answer'));
        const prev = asked.get(a.data.question_id);
        const last = prev?.last === null || prev?.last === undefined || date.value > prev.last ? date.value : prev.last;
        asked.set(a.data.question_id, { count: (prev?.count ?? 0) + 1, last });
      }
      const out: QuestionCandidate[] = [];
      for (const row of questions.value) {
        const q = QuestionRowSchema.safeParse(row);
        if (!q.success) return err(shapeError('select question'));
        const stat = asked.get(q.data.id);
        out.push({
          questionId: q.data.id,
          source: q.data.source,
          category: q.data.category,
          retired: q.data.retired,
          timesAsked: stat?.count ?? 0,
          lastAskedDate: stat?.last ?? null,
        });
      }
      return ok(out);
    },

    readRewriteSource: async (planDate) => {
      const day = PlanDateSchema.safeParse(planDate);
      const previous = day.success ? addDays(day.data, -1) : null;
      if (previous === null || !previous.ok) return err({ kind: 'internal', message: 'cannot compute the previous day' });
      const row = await selectOne(
        'select evening_answer',
        mine('evening_answer')
          .select('diagnosis, upgrade_chunks')
          .eq('user_id', userId)
          .eq('kind', 'first')
          .not('diagnosis', 'is', null)
          .gte('created_at', `${previous.value}${TAIPEI_MIDNIGHT}`)
          .lt('created_at', `${planDate}${TAIPEI_MIDNIGHT}`)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      );
      if (!row.ok) return err(row.error);
      if (row.value === null) return ok(null);
      return ok({ diagnosis: row.value['diagnosis'], upgradeChunks: row.value['upgrade_chunks'] });
    },
  };
}
