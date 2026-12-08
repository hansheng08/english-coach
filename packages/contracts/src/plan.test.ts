import { describe, expect, expectTypeOf, it } from 'vitest';
import { APP_ERROR_KINDS } from './errors.ts';
import {
  AnswerFailureSchema,
  DailyPlanSchema,
  NOON_FALLBACK_REASONS,
  NoonFallbackReasonFieldSchema,
  NoonFallbackReasonSchema,
  NoonItemSchema,
  NoonItemsSchema,
  NoonMaterialResponseSchema,
  NoonTodayRequestSchema,
  NoonTodaySchema,
  PLAN_FAILURE_STEPS,
  PlanFailureSchema,
  PlanMetaSchema,
  ShadowItemsSchema,
  type DailyPlan,
  type NoonFallbackReason,
  type NoonFallbackReasonParsed,
  type PlanFailure,
  type PlanMeta,
} from './plan.ts';

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';
const UUID_C = '33333333-3333-4333-8333-333333333333';

const failure = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  step: 'news',
  error: { kind: 'news_unavailable', message: 'none', retryable: true },
  timeout_sec: null,
  failed_at: '2026-11-28T05:00:00+08:00',
  ...over,
});

const noonItem = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  card_id: UUID_A,
  plain_en: null,
  cloze_en: null,
  distractors: null,
  context_zh: null,
  blocks: null,
  shuffled_order: null,
  ...over,
});

const ready = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  status: 'ready',
  planDate: '2026-11-28',
  plannedCategory: 'ai',
  actualCategory: 'software',
  categorySkipped: ['ai'],
  isFallbackArticle: false,
  article: {
    id: UUID_B,
    title: 'T',
    sourceName: 'S',
    originalUrl: 'https://example.com/a',
    rewrittenText: 'text',
    sentences: ['one'],
    chunks: [{ chunk: 'drive adoption', meaning_zh: '推動採用', sentence_index: 0 }],
  },
  shadowItems: [{ source: 'news', text: 'A sentence.', tts_path: null }],
  noonItems: [noonItem()],
  cardIds: [UUID_A],
  tonightQuestion: { id: UUID_C, text: 'Tell me about yourself.', category: 'intro', citedExperience: null },
  seedRemaining: null,
  meta: null,
  fallbackReason: null,
  noonFallbackReason: null,
  ...over,
});

describe('daily_plan.error check list', () => {
  it('(AC-T25-15) (TC-24) APP_ERROR_KINDS is the list the migration check and tooling/t025a-static.test.ts spell out', () => {
    expect([...APP_ERROR_KINDS]).toEqual([
      'quota_exhausted',
      'rate_limited',
      'unavailable',
      'timeout',
      'auth',
      'region_blocked',
      'invalid_response',
      'not_configured',
      'paid_not_allowed',
      'validation',
      'unauthenticated',
      'not_found',
      'conflict',
      'storage_failed',
      'db_failed',
      'news_unavailable',
      'plan_not_ready',
      'internal',
    ]);
  });
});

describe('plan contracts', () => {
  it('(AC-T60-1) (TC-1) tonightQuestion accepts citedExperience string, null, and tonightQuestion null', () => {
    const q = (citedExperience: string | null) => ({ id: UUID_C, text: 'Q', category: 'intro', citedExperience });
    expect(DailyPlanSchema.safeParse(ready({ tonightQuestion: q('Led a team') })).success).toBe(true);
    expect(DailyPlanSchema.safeParse(ready({ tonightQuestion: q(null) })).success).toBe(true);
    expect(DailyPlanSchema.safeParse(ready({ tonightQuestion: null })).success).toBe(true);
  });

  it('(AC-T60-1) (TC-2) tonightQuestion without citedExperience or with a number is rejected', () => {
    expect(DailyPlanSchema.safeParse(ready({ tonightQuestion: { id: UUID_C, text: 'Q', category: 'intro' } })).success).toBe(false);
    expect(DailyPlanSchema.safeParse(ready({ tonightQuestion: { id: UUID_C, text: 'Q', category: 'intro', citedExperience: 5 } })).success).toBe(false);
  });

  it('(AC-T60-6) (TC-10) (AC-T60-7) (TC-11) the default ready fixture already carries citedExperience and parses', () => {
    const fixture = ready();
    expect(fixture['tonightQuestion']).not.toBeNull();
    expect(fixture['tonightQuestion']).toHaveProperty('citedExperience', null);
    const parsed = DailyPlanSchema.safeParse(fixture);
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.status === 'ready') {
      expect(parsed.data.tonightQuestion).not.toBeNull();
      expect(parsed.data.tonightQuestion).toHaveProperty('citedExperience', null);
    } else {
      expect.fail('fixture should parse as a ready plan');
    }
  });

  it('(AC-T25-1) (TC-1) DailyPlanSchema accepts pending, ready and failed (with failure)', () => {
    expect(DailyPlanSchema.safeParse({ status: 'pending', planDate: '2026-11-28' }).success).toBe(true);
    expect(DailyPlanSchema.safeParse(ready()).success).toBe(true);
    expect(DailyPlanSchema.safeParse({ status: 'failed', planDate: '2026-11-28', failure: failure() }).success).toBe(true);
  });

  it('(AC-T25-1) (TC-1) failed needs failure; errorKind alone is rejected', () => {
    expect(DailyPlanSchema.safeParse({ status: 'failed', planDate: '2026-11-28', errorKind: 'internal' }).success).toBe(false);
  });

  it('(AC-T25-1) (TC-1) PlanFailureSchema: steps, timeout_sec positive, failed_at with offset', () => {
    expect(PLAN_FAILURE_STEPS).toContain('news');
    expect(PlanFailureSchema.safeParse(failure({ step: 'rss' })).success).toBe(false);
    expect(PlanFailureSchema.safeParse(failure({ timeout_sec: 0 })).success).toBe(false);
    expect(PlanFailureSchema.safeParse(failure({ timeout_sec: 30 })).success).toBe(true);
    expect(PlanFailureSchema.safeParse(failure({ failed_at: '2026-11-28 05:00' })).success).toBe(false);
  });

  it('(AC-T25-1) (TC-1) shadowItems max 5, noonItems max 25', () => {
    const shadow = { source: 'news', text: 'x', tts_path: null };
    expect(ShadowItemsSchema.safeParse(Array.from({ length: 5 }, () => shadow)).success).toBe(true);
    expect(ShadowItemsSchema.safeParse(Array.from({ length: 6 }, () => shadow)).success).toBe(false);
    expect(NoonItemsSchema.safeParse(Array.from({ length: 25 }, () => noonItem())).success).toBe(true);
    expect(NoonItemsSchema.safeParse(Array.from({ length: 26 }, () => noonItem())).success).toBe(false);
  });

  it('(AC-T25-1) (TC-1) distractors must be exactly 3, blocks 3 to 6', () => {
    expect(NoonItemSchema.safeParse(noonItem({ distractors: ['a', 'b', 'c'] })).success).toBe(true);
    expect(NoonItemSchema.safeParse(noonItem({ distractors: ['a', 'b'] })).success).toBe(false);
    expect(NoonItemSchema.safeParse(noonItem({ blocks: ['a', 'b', 'c'] })).success).toBe(true);
    expect(NoonItemSchema.safeParse(noonItem({ blocks: ['a', 'b'] })).success).toBe(false);
  });

  it('(AC-T25-1) (TC-1) NoonItemSchema has no temp_example_en or temp_meaning_zh', () => {
    expect(Object.keys(NoonItemSchema.shape)).not.toContain('temp_example_en');
    expect(Object.keys(NoonItemSchema.shape)).not.toContain('temp_meaning_zh');
  });

  it('(AC-T25-1) (TC-1) ready seedRemaining: null and 3 pass, -1 fails', () => {
    expect(DailyPlanSchema.safeParse(ready({ seedRemaining: null })).success).toBe(true);
    expect(DailyPlanSchema.safeParse(ready({ seedRemaining: 3 })).success).toBe(true);
    expect(DailyPlanSchema.safeParse(ready({ seedRemaining: -1 })).success).toBe(false);
  });

  it('(AC-T56-3) (TC-5) ready parses with meta and fallbackReason null; a PlanMeta of four nulls parses', () => {
    expect(DailyPlanSchema.safeParse(ready({ meta: null, fallbackReason: null })).success).toBe(true);
    expect(PlanMetaSchema.safeParse({ llmProvider: null, llmModel: null, ttsProvider: null, ttsVoice: null }).success).toBe(true);
  });

  it('(AC-T56-3) (TC-5) ready parses with a full PlanMeta and a valid PlanFailure as fallbackReason', () => {
    const meta = { llmProvider: 'gemini', llmModel: 'gemini-3.5-flash-lite', ttsProvider: 'azure-speech', ttsVoice: 'azure:en-US-AvaNeural' };
    const parsed = DailyPlanSchema.safeParse(ready({ meta, fallbackReason: failure({ step: 'rewrite' }), isFallbackArticle: true }));
    expect(parsed.success).toBe(true);
    expect(PlanFailureSchema.safeParse(failure({ step: 'rewrite' })).success).toBe(true);
  });

  it('(AC-T56-5) (TC-7) a missing meta or fallbackReason key parses as null', () => {
    const without = (...keys: string[]): Record<string, unknown> =>
      Object.fromEntries(Object.entries(ready()).filter(([k]) => !keys.includes(k)));
    for (const keys of [['meta'], ['fallbackReason'], ['meta', 'fallbackReason']]) {
      const parsed = DailyPlanSchema.safeParse(without(...keys));
      expect(parsed.success).toBe(true);
      if (parsed.success && parsed.data.status === 'ready') {
        expect(parsed.data.meta).toBeNull();
        expect(parsed.data.fallbackReason).toBeNull();
      }
    }
    expect(DailyPlanSchema.safeParse(ready({ meta: null, fallbackReason: null })).success).toBe(true);
    const ids = (n: number): string[] => Array.from({ length: n }, () => UUID_A);
    expect(DailyPlanSchema.safeParse(without('meta', 'fallbackReason')).success).toBe(true);
    expect(DailyPlanSchema.safeParse(ready({ cardIds: ids(25) })).success).toBe(true);
    expect(DailyPlanSchema.safeParse(ready({ cardIds: ids(26) })).success).toBe(false);
  });

  it('(AC-T56-3) (TC-5) a missing key and a bad step are rejected', () => {
    expect(PlanMetaSchema.safeParse({ llmProvider: null, llmModel: null, ttsProvider: null }).success).toBe(false);
    expect(DailyPlanSchema.safeParse(ready({ fallbackReason: failure({ step: 'rss' }) })).success).toBe(false);
  });

  it('(AC-T56-7) (TC-9) an extra key is dropped and parse succeeds; a missing key or bad step still fails', () => {
    const four = { llmProvider: null, llmModel: null, ttsProvider: null, ttsVoice: null };
    const meta = PlanMetaSchema.safeParse({ ...four, extra: 1 });
    expect(meta.success).toBe(true);
    if (meta.success) expect('extra' in meta.data).toBe(false);
    const plan = DailyPlanSchema.safeParse(ready({ meta: { ...four, extra: 1 } }));
    expect(plan.success).toBe(true);
    if (plan.success && plan.data.status === 'ready') expect(plan.data.meta && 'extra' in plan.data.meta).toBe(false);
    expect(PlanMetaSchema.safeParse({ llmProvider: null, llmModel: null, ttsProvider: null }).success).toBe(false);
    expect(DailyPlanSchema.safeParse(ready({ fallbackReason: failure({ step: 'rss' }) })).success).toBe(false);
  });

  it('(AC-T56-8) (TC-10) ready DailyPlan keeps meta and fallbackReason as required nullable fields', () => {
    type Ready = Extract<DailyPlan, { status: 'ready' }>;
    expectTypeOf<Ready['meta']>().toEqualTypeOf<PlanMeta | null>();
    expectTypeOf<Ready['fallbackReason']>().toEqualTypeOf<PlanFailure | null>();
    expectTypeOf<undefined>().not.toExtend<Ready['meta']>();
  });

  it('(AC-T61-4) (TC-6) NoonTodayRequestSchema: {} is retry false; unknown keys (including userId) and non-booleans fail', () => {
    expect(NoonTodayRequestSchema.parse({})).toEqual({ retry: false });
    expect(NoonTodayRequestSchema.parse({ retry: true })).toEqual({ retry: true });
    expect(NoonTodayRequestSchema.safeParse({ retry: true, userId: 'x' }).success).toBe(false);
    expect(NoonTodayRequestSchema.safeParse({ retry: 'yes' }).success).toBe(false);
  });

  const noonReady = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    status: 'ready',
    planDate: '2026-11-28',
    cardIds: [UUID_A],
    noonItems: [noonItem()],
    seedRemaining: null,
    noonFallbackReason: null,
    ...over,
  });

  it('(AC-T61-4) (TC-7) NoonTodaySchema accepts pending, ready and failed; 26 card ids fail', () => {
    expect(NoonTodaySchema.safeParse({ status: 'pending', planDate: '2026-11-28' }).success).toBe(true);
    expect(NoonTodaySchema.safeParse(noonReady()).success).toBe(true);
    expect(NoonTodaySchema.safeParse({ status: 'failed', planDate: '2026-11-28', failure: failure() }).success).toBe(true);
    expect(NoonTodaySchema.safeParse(noonReady({ cardIds: Array.from({ length: 26 }, () => UUID_A) })).success).toBe(false);
  });

  it('(AC-T61-4) (TC-7) the response strips extra keys, and only ready carries noonFallbackReason', () => {
    const extra = NoonTodaySchema.safeParse(noonReady({ surprise: 1 }));
    expect(extra.success && 'surprise' in extra.data).toBe(false);
    const failed = NoonTodaySchema.safeParse({ status: 'failed', planDate: '2026-11-28', failure: failure(), noonFallbackReason: 'no_consent' });
    expect(failed.success && 'noonFallbackReason' in failed.data).toBe(false);
    const pending = NoonTodaySchema.safeParse({ status: 'pending', planDate: '2026-11-28', noonFallbackReason: 'no_consent' });
    expect(pending.success && 'noonFallbackReason' in pending.data).toBe(false);
    const planReady = DailyPlanSchema.safeParse(ready({ noonFallbackReason: 'no_consent' }));
    expect(planReady.success && planReady.data.status === 'ready' ? planReady.data.noonFallbackReason : 'x').toBe('no_consent');
    const planFailed = DailyPlanSchema.safeParse({ status: 'failed', planDate: '2026-11-28', failure: failure(), noonFallbackReason: 'no_consent' });
    expect(planFailed.success && 'noonFallbackReason' in planFailed.data).toBe(false);
    const planPending = DailyPlanSchema.safeParse({ status: 'pending', planDate: '2026-11-28', noonFallbackReason: 'no_consent' });
    expect(planPending.success && 'noonFallbackReason' in planPending.data).toBe(false);
  });

  it('(AC-T61-5) (TC-8) NOON_FALLBACK_REASONS lists the six values in order; NoonFallbackReasonSchema accepts only those', () => {
    expect([...NOON_FALLBACK_REASONS]).toEqual([
      'settings_read_failed',
      'usage_read_failed',
      'no_consent',
      'monthly_cap_reached',
      'resolve_failed',
      'llm_batch_failed',
    ]);
    for (const value of NOON_FALLBACK_REASONS) expect(NoonFallbackReasonSchema.safeParse(value).success).toBe(true);
    for (const bad of ['unknown', 'bogus', '', null]) expect(NoonFallbackReasonSchema.safeParse(bad).success).toBe(false);
  });

  it('(AC-T61-5) (TC-8) NoonFallbackReasonFieldSchema: missing and null are null, known values stay, anything else is unknown', () => {
    expect(NoonFallbackReasonFieldSchema.parse(undefined)).toBeNull();
    expect(NoonFallbackReasonFieldSchema.parse(null)).toBeNull();
    for (const value of NOON_FALLBACK_REASONS) expect(NoonFallbackReasonFieldSchema.parse(value)).toBe(value);
    expect(NoonFallbackReasonFieldSchema.parse('x')).toBe('unknown');
    expect(NoonFallbackReasonFieldSchema.parse('')).toBe('unknown');
    // a missing key on a response still parses (the front end tolerates an older server)
    const keyless = ready();
    delete keyless['noonFallbackReason'];
    const withoutKey = DailyPlanSchema.safeParse(keyless);
    expect(withoutKey.success && withoutKey.data.status === 'ready' ? withoutKey.data.noonFallbackReason : 'x').toBeNull();
    expectTypeOf<NoonFallbackReasonParsed>().toEqualTypeOf<NoonFallbackReason | 'unknown' | null>();
  });

  it('(AC-T25-23) (TC-36) NoonMaterialResponseSchema checks the shape only and is not strict: extra keys pass, missing or mistyped keys fail', () => {
    const item = { i: 0, plain_en: 'p', distractors: ['a', 'b', 'c'], context_zh: '情境', blocks: ['x', 'y', 'z'] };
    expect(NoonMaterialResponseSchema.safeParse({ items: [item, { ...item, i: 1, thoughtSignature: 's' }], extra: 1 }).success).toBe(true);
    expect(NoonMaterialResponseSchema.safeParse({ items: [] }).success).toBe(true);
    expect(NoonMaterialResponseSchema.safeParse({ items: [{ ...item, distractors: 'a' }] }).success).toBe(false);
    expect(NoonMaterialResponseSchema.safeParse({ items: [{ i: 0, plain_en: 'p' }] }).success).toBe(false);
    expect(NoonMaterialResponseSchema.safeParse({ items: [{ ...item, i: 1.5 }] }).success).toBe(false);
    // The content rules (counts, wording) are not in the schema: an item with two distractors still has the right shape.
    expect(NoonMaterialResponseSchema.safeParse({ items: [{ ...item, distractors: ['a', 'b'] }] }).success).toBe(true);
  });

  it('(AC-T25-1) (TC-1) AnswerFailureSchema accepts a valid failure and rejects attempt 0', () => {
    const base = { step: 'stt', error: { kind: 'timeout', message: 'm', retryable: true }, failed_at: '2026-11-28T05:00:00Z', attempt: 1 };
    expect(AnswerFailureSchema.safeParse(base).success).toBe(true);
    expect(AnswerFailureSchema.safeParse({ ...base, attempt: 0 }).success).toBe(false);
  });
});
