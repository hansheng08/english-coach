import { ArticleIdSchema, CardIdSchema, PlanDateSchema, UserIdSchema, type PlanFailure } from '@english-coach/contracts';
import { expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { planDbClientFrom, type DbResponse, type PlanDbClient, type PlanQuery } from './client.ts';
import { listProfileUserIds } from './service-db.ts';
import { makeTestPlanStore } from './test/fakes.ts';
import { planStoreFrom, type PlanStore } from './plan-store.ts';

const USER = UserIdSchema.parse('00000000-0000-4000-8000-0000000000aa');
const PLAN_DATE = PlanDateSchema.parse('2026-11-28');
const CLAIMED_AT = '2026-11-28T05:00:00.000Z';
const STALE_BEFORE = '2026-11-28T04:57:00.000Z';

type Op = { readonly method: string; readonly args: readonly unknown[] };
type Call = { readonly table: string; readonly ops: Op[] };

/** A client that records every chain and answers each with `respond`. */
function recording(respond: (call: Call) => DbResponse<unknown>): { client: PlanDbClient; calls: Call[] } {
  const calls: Call[] = [];
  const client: PlanDbClient = {
    from: (table) => {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const q: PlanQuery = {
        then: (onfulfilled, onrejected) => Promise.resolve(respond(call)).then(onfulfilled, onrejected),
        select: (...args) => (call.ops.push({ method: 'select', args }), q),
        insert: (...args) => (call.ops.push({ method: 'insert', args }), q),
        upsert: (...args) => (call.ops.push({ method: 'upsert', args }), q),
        update: (...args) => (call.ops.push({ method: 'update', args }), q),
        eq: (...args) => (call.ops.push({ method: 'eq', args }), q),
        is: (...args) => (call.ops.push({ method: 'is', args }), q),
        not: (...args) => (call.ops.push({ method: 'not', args }), q),
        lt: (...args) => (call.ops.push({ method: 'lt', args }), q),
        gte: (...args) => (call.ops.push({ method: 'gte', args }), q),
        lte: (...args) => (call.ops.push({ method: 'lte', args }), q),
        or: (...args) => (call.ops.push({ method: 'or', args }), q),
        order: (...args) => (call.ops.push({ method: 'order', args }), q),
        limit: (...args) => (call.ops.push({ method: 'limit', args }), q),
        maybeSingle: (...args) => (call.ops.push({ method: 'maybeSingle', args }), q),
      };
      return q;
    },
  };
  return { client, calls };
}

const emptyAnswer = (call: Call): DbResponse<unknown> => ({
  data: call.ops.some((o) => o.method === 'maybeSingle') ? null : [],
  error: null,
});

const has = (call: Call, method: string, ...args: readonly unknown[]): boolean =>
  call.ops.some((o) => o.method === method && args.every((a, i) => o.args[i] === a));

const USER_TABLES = ['card', 'card_review', 'daily_plan', 'profile', 'evening_answer', 'question', 'news_article'];
const OR_OWN_OR_SHARED = `user_id.eq.${USER},user_id.is.null`;

/** CLAUDE.md §5 #15 / §4.12.5: every query on a user table carries the user id (questions: own or shared). */
function scopedToUser(call: Call): boolean {
  if (!USER_TABLES.includes(call.table)) return true;
  if (has(call, 'eq', 'user_id', USER)) return true;
  if (call.table === 'question' && has(call, 'or', OR_OWN_OR_SHARED)) return true;
  const row = call.ops.find((o) => o.method === 'upsert' || o.method === 'insert')?.args[0];
  return typeof row === 'object' && row !== null && 'user_id' in row && row.user_id === USER;
}

const FAILURE: PlanFailure = {
  step: 'news',
  error: { kind: 'news_unavailable', message: 'none', retryable: true },
  timeout_sec: null,
  failed_at: CLAIMED_AT,
};

const everyMethod = (store: PlanStore): readonly (() => Promise<unknown>)[] => [
  () => store.insertPending({ planDate: PLAN_DATE, plannedCategory: 'ai', claimedAt: CLAIMED_AT }),
  () => store.readPlan(PLAN_DATE),
  () => store.reclaim({ planDate: PLAN_DATE, claimedAt: CLAIMED_AT, staleBefore: STALE_BEFORE }),
  () =>
    store.complete({
      planDate: PLAN_DATE,
      claimedAt: CLAIMED_AT,
      actualCategory: 'ai',
      categorySkipped: [],
      articleId: ArticleIdSchema.parse('33333333-3333-4333-8333-333333333333'),
      isFallbackArticle: false,
      shadowItems: [],
      tonightQuestionId: null,
    }),
  () => store.claimNoonLease({ planDate: PLAN_DATE, noonClaimedAt: CLAIMED_AT, staleBefore: STALE_BEFORE }),
  () =>
    store.freezeNoon({
      planDate: PLAN_DATE,
      lease: CLAIMED_AT,
      preparedAt: CLAIMED_AT,
      cardIds: [CardIdSchema.parse('11111111-1111-4111-8111-111111111111')],
      noonItems: [],
      seedRemaining: null,
      reason: null,
    }),
  () => store.failNoon({ planDate: PLAN_DATE, lease: CLAIMED_AT, failure: FAILURE }),
  () => store.fail({ planDate: PLAN_DATE, claimedAt: CLAIMED_AT, failure: FAILURE }),
  () => store.readNewsSettings(),
  () => store.readProviderSettings(),
  () => store.listNewsSources(),
  () => store.isArticleUsed({ url: 'https://example.invalid/a', sha256: 'a'.repeat(64) }),
  () =>
    store.insertArticle({
      sourceId: 's',
      category: 'ai',
      url: 'https://example.invalid/a',
      sha256: 'a'.repeat(64),
      title: 't',
      publishedAt: CLAIMED_AT,
      content: { rewritten_text: 'x', sentences: ['x'], chunks: [] },
    }),
  () => store.readFallbackArticle('ai'),
  () => store.listCardCandidates(),
  () => store.listQuestionCandidates(),
  () => store.readRewriteSource(PLAN_DATE),
];

describe('PlanStore queries carry user_id (§4.12.5)', () => {
  it('(AC-T25-6) (TC-23) readFallbackArticle: unread only, planned category first, newest first; reclaim and complete keep their conditions', async () => {
    const { client, calls } = recording(emptyAnswer);
    const store = planStoreFrom(client, USER);
    expectOk(await store.readFallbackArticle('software'));
    const [first, second] = calls;
    expect(first?.table).toBe('news_article');
    for (const call of [first, second]) {
      expect(call && has(call, 'eq', 'user_id', USER)).toBe(true);
      expect(call && has(call, 'is', 'read_at', null)).toBe(true);
      expect(call?.ops.some((o) => o.method === 'order' && o.args[0] === 'published_at' && JSON.stringify(o.args[1]) === '{"ascending":false}')).toBe(true);
    }
    expect(first && has(first, 'eq', 'category', 'software')).toBe(true);
    expect(second && has(second, 'eq', 'category')).toBe(false);

    const more = recording(() => ({ data: [{ plan_date: '2026-11-28' }], error: null }));
    const s2 = planStoreFrom(more.client, USER);
    expect(expectOk(await s2.reclaim({ planDate: PLAN_DATE, claimedAt: CLAIMED_AT, staleBefore: STALE_BEFORE }))).toBe(true);
    const reclaim = more.calls[0];
    expect(reclaim && has(reclaim, 'eq', 'user_id', USER) && has(reclaim, 'eq', 'plan_date', PLAN_DATE)).toBe(true);
    expect(reclaim && has(reclaim, 'or', `status.eq.failed,and(status.eq.pending,claimed_at.lt."${STALE_BEFORE}")`)).toBe(true);
    expect(reclaim?.ops.find((o) => o.method === 'update')?.args[0]).toEqual({ status: 'pending', error: null, failure: null, claimed_at: CLAIMED_AT });

    const done = recording(() => ({ data: [], error: null }));
    const s3 = planStoreFrom(done.client, USER);
    expect(expectOk(await s3.complete(everyArgsComplete()))).toBe(false);
    const complete = done.calls[0];
    expect(complete && has(complete, 'eq', 'status', 'pending') && has(complete, 'eq', 'claimed_at', CLAIMED_AT)).toBe(true);
    expect(complete && has(complete, 'eq', 'user_id', USER)).toBe(true);
  });

  it('(AC-T25-17) (AC-T25-18) (TC-27) every query of every function on a user table has eq user_id (questions: the or filter)', async () => {
    const { client, calls } = recording(emptyAnswer);
    const store = planStoreFrom(client, USER);
    for (const run of everyMethod(store)) await run();
    expect(calls.length).toBeGreaterThan(12);
    for (const call of calls) expect(scopedToUser(call), `${call.table} ${JSON.stringify(call.ops)}`).toBe(true);
    const tables = new Set(calls.map((c) => c.table));
    for (const t of ['daily_plan', 'profile', 'news_article', 'card', 'question', 'evening_answer']) expect(tables.has(t), t).toBe(true);
  });

  it('(AC-T25-18) (TC-27) a ready plan reads its article and question with user_id too', async () => {
    const respond = (call: Call): DbResponse<unknown> => {
      if (call.table === 'daily_plan') {
        return {
          data: {
            plan_date: '2026-11-28',
            planned_category: 'ai',
            actual_category: 'ai',
            category_skipped: [],
            article_id: '33333333-3333-4333-8333-333333333333',
            is_fallback_article: false,
            shadow_items: [],
            noon_items: [],
            card_ids: [],
            tonight_question_id: '44444444-4444-4444-8444-444444444444',
            status: 'ready',
            failure: null,
            claimed_at: CLAIMED_AT,
            seed_remaining: null,
          },
          error: null,
        };
      }
      if (call.table === 'news_article') {
        return {
          data: { id: '33333333-3333-4333-8333-333333333333', source_id: 'src', title: 'T', original_url: 'https://example.invalid/a', rewritten_text: 'x', sentences: ['x'], chunks: [] },
          error: null,
        };
      }
      if (call.table === 'news_source') return { data: { id: 'src', name: 'Source' }, error: null };
      return { data: { id: '44444444-4444-4444-8444-444444444444', text: 'Tell me.', category: 'intro', cited_experience: null, retired: false }, error: null };
    };
    const { client, calls } = recording(respond);
    const stored = expectOk(await planStoreFrom(client, USER).readPlan(PLAN_DATE));
    expect(stored?.plan.status).toBe('ready');
    expect(stored?.plan.status === 'ready' ? stored.plan.article.sourceName : null).toBe('Source');
    expect(calls.map((c) => c.table)).toEqual(['daily_plan', 'news_article', 'news_source', 'question']);
    for (const call of calls) expect(scopedToUser(call), call.table).toBe(true);
  });

  describe('tonightQuestion.citedExperience', () => {
    const QID = '44444444-4444-4444-8444-444444444444';
    const readWith = async (questionRow: unknown, questionId: string | null = QID) => {
      const respond = (call: Call): DbResponse<unknown> => {
        if (call.table === 'daily_plan') {
          return {
            data: {
              plan_date: '2026-11-28',
              planned_category: 'ai',
              actual_category: 'ai',
              category_skipped: [],
              article_id: '33333333-3333-4333-8333-333333333333',
              is_fallback_article: false,
              shadow_items: [],
              noon_items: [],
              card_ids: [],
              tonight_question_id: questionId,
              status: 'ready',
              failure: null,
              claimed_at: CLAIMED_AT,
              seed_remaining: null,
            },
            error: null,
          };
        }
        if (call.table === 'news_article') {
          return { data: { id: '33333333-3333-4333-8333-333333333333', source_id: 'src', title: 'T', original_url: 'https://example.invalid/a', rewritten_text: 'x', sentences: ['x'], chunks: [] }, error: null };
        }
        if (call.table === 'news_source') return { data: { id: 'src', name: 'Source' }, error: null };
        return { data: questionRow, error: null };
      };
      const rec = recording(respond);
      const result = await planStoreFrom(rec.client, USER).readPlan(PLAN_DATE);
      return { result, calls: rec.calls };
    };
    const qrow = (over: Record<string, unknown>): Record<string, unknown> => ({
      id: QID,
      text: 'Tell me.',
      category: 'behavioral',
      cited_experience: 'Led the Acme migration',
      retired: false,
      ...over,
    });
    const tonight = (r: Awaited<ReturnType<typeof readWith>>['result']) => {
      const stored = expectOk(r);
      return stored?.plan.status === 'ready' ? stored.plan.tonightQuestion : undefined;
    };

    it('(AC-T60-2) (TC-3) a resume question carries its cited experience', async () => {
      const { result } = await readWith(qrow({}));
      expect(tonight(result)).toEqual({ id: QID, text: 'Tell me.', category: 'behavioral', citedExperience: 'Led the Acme migration' });
    });

    it('(AC-T60-2) (TC-4) a bank question has citedExperience null', async () => {
      const { result } = await readWith(qrow({ cited_experience: null }));
      expect(tonight(result)?.citedExperience).toBeNull();
    });

    it('(AC-T60-3) (TC-5) a retired resume question keeps id, text, category but drops the citation', async () => {
      const { result } = await readWith(qrow({ retired: true }));
      const q = tonight(result);
      expect(q).toEqual({ id: QID, text: 'Tell me.', category: 'behavioral', citedExperience: null });
      expect(JSON.stringify(expectOk(result))).not.toContain('Acme');
    });

    it('(AC-T60-4) (TC-6) the question query selects cited_experience and retired, is own-or-shared, has no retired filter, tables in order', async () => {
      const { calls } = await readWith(qrow({}));
      expect(calls.map((c) => c.table)).toEqual(['daily_plan', 'news_article', 'news_source', 'question']);
      const q = calls[3];
      const select = q?.ops.find((o) => o.method === 'select')?.args[0];
      expect(select).toBe('id, text, category, cited_experience, retired');
      expect(q && has(q, 'or', OR_OWN_OR_SHARED)).toBe(true);
      expect(q?.ops.some((o) => o.args[0] === 'retired')).toBe(false);
    });

    it('(AC-T60-4) (TC-7) a malformed question row is a shapeError, not null', async () => {
      for (const bad of [
        { id: QID, text: 'Tell me.', category: 'behavioral', retired: false },
        { id: QID, text: 'Tell me.', category: 'behavioral', cited_experience: null },
        qrow({ retired: 'false' }),
      ]) {
        const { result } = await readWith(bad);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.kind).toBe('db_failed'); // shapeError 的 kind
      }
    });

    it('(AC-T60-4) (TC-8) no tonight_question_id: question is not queried and tonightQuestion is null', async () => {
      const { result, calls } = await readWith(qrow({}), null);
      expect(calls.map((c) => c.table)).toEqual(['daily_plan', 'news_article', 'news_source']);
      expect(tonight(result)).toBeNull();
    });
  });

  it('(AC-T56-4) (TC-6) a ready row reads provider_meta and fallback_reason as camelCase meta and fallbackReason; null stays null', async () => {
    const readyRow = (extra: Record<string, unknown>): Record<string, unknown> => ({
      plan_date: '2026-11-28',
      planned_category: 'ai',
      actual_category: 'ai',
      category_skipped: [],
      article_id: '33333333-3333-4333-8333-333333333333',
      is_fallback_article: true,
      shadow_items: [],
      noon_items: [],
      card_ids: [],
      tonight_question_id: null,
      status: 'ready',
      failure: null,
      claimed_at: CLAIMED_AT,
      seed_remaining: null,
      ...extra,
    });
    const readWith = async (extra: Record<string, unknown>) => {
      const respond = (call: Call): DbResponse<unknown> => {
        if (call.table === 'daily_plan') return { data: readyRow(extra), error: null };
        if (call.table === 'news_article') {
          return { data: { id: '33333333-3333-4333-8333-333333333333', source_id: 'src', title: 'T', original_url: 'https://example.invalid/a', rewritten_text: 'x', sentences: ['x'], chunks: [] }, error: null };
        }
        return { data: { id: 'src', name: 'Source' }, error: null };
      };
      const stored = expectOk(await planStoreFrom(recording(respond).client, USER).readPlan(PLAN_DATE));
      return stored?.plan.status === 'ready' ? stored.plan : null;
    };

    const nulls = await readWith({ provider_meta: null, fallback_reason: null });
    expect(nulls?.meta).toBeNull();
    expect(nulls?.fallbackReason).toBeNull();

    const reason = { step: 'rewrite', error: { kind: 'unavailable', message: 'down', retryable: true }, timeout_sec: null, failed_at: CLAIMED_AT };
    const filled = await readWith({
      provider_meta: { llm_provider: 'gemini', llm_model: 'gemini-3.5-flash-lite', tts_provider: null, tts_voice: null },
      fallback_reason: reason,
    });
    expect(filled?.meta).toEqual({ llmProvider: 'gemini', llmModel: 'gemini-3.5-flash-lite', ttsProvider: null, ttsVoice: null });
    expect(filled?.fallbackReason).toEqual(reason);
  });

  it('(AC-T25-17) (TC-27) readRewriteSource: Taipei previous day, kind first, diagnosis not null, newest one row', async () => {
    const { client, calls } = recording(() => ({ data: { diagnosis: { senior: [] }, upgrade_chunks: [] }, error: null }));
    const r = expectOk(await planStoreFrom(client, USER).readRewriteSource(PLAN_DATE));
    expect(r).toEqual({ diagnosis: { senior: [] }, upgradeChunks: [] });
    const call = calls[0];
    expect(call?.table).toBe('evening_answer');
    expect(call?.ops.find((o) => o.method === 'select')?.args[0]).toBe('diagnosis, upgrade_chunks');
    expect(call && has(call, 'eq', 'user_id', USER) && has(call, 'eq', 'kind', 'first')).toBe(true);
    expect(call && has(call, 'not', 'diagnosis', 'is', null)).toBe(true);
    expect(call && has(call, 'gte', 'created_at', '2026-11-27T00:00:00+08:00')).toBe(true);
    expect(call && has(call, 'lt', 'created_at', '2026-11-28T00:00:00+08:00')).toBe(true);
    expect(call?.ops.some((o) => o.method === 'order' && o.args[0] === 'created_at' && JSON.stringify(o.args[1]) === '{"ascending":false}')).toBe(true);
    expect(call && has(call, 'limit', 1)).toBe(true);
  });

  it('(AC-T57-1) (TC-1) readProviderSettings selects only settings with user_id; no row or null settings is {}; a read error is db_failed', async () => {
    const custom = { llm: { provider: 'gemini', model: 'gemini-3.8-flash' } };
    const withRow = recording(() => ({ data: { settings: custom }, error: null }));
    expect(expectOk(await planStoreFrom(withRow.client, USER).readProviderSettings())).toEqual(custom);
    const call = withRow.calls[0];
    expect(call?.table).toBe('profile');
    expect(call?.ops.find((o) => o.method === 'select')?.args).toEqual(['settings']);
    expect(call && has(call, 'eq', 'user_id', USER)).toBe(true);

    const noRow = recording(() => ({ data: null, error: null }));
    expect(expectOk(await planStoreFrom(noRow.client, USER).readProviderSettings())).toEqual({});
    const nullSettings = recording(() => ({ data: { settings: null }, error: null }));
    expect(expectOk(await planStoreFrom(nullSettings.client, USER).readProviderSettings())).toEqual({});

    const broken = recording(() => ({ data: null, error: { code: '42501', message: 'secret row text' } }));
    const failed = await planStoreFrom(broken.client, USER).readProviderSettings();
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error.kind).toBe('db_failed');
  });

  it('(AC-T57-1) (TC-2) makeTestPlanStore without an override answers readProviderSettings with not stubbed', async () => {
    const r = await makeTestPlanStore().readProviderSettings();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain('not stubbed:');
  });

  it('(AC-T57-5) complete writes provider_meta in snake_case and fallback_reason in the same update', async () => {
    const { client, calls } = recording(() => ({ data: [{ plan_date: '2026-11-28' }], error: null }));
    const meta = { llmProvider: 'gemini', llmModel: 'gemini-3.8-flash', ttsProvider: null, ttsVoice: null } as const;
    expectOk(await planStoreFrom(client, USER).complete({ ...everyArgsComplete(), meta, fallbackReason: FAILURE }));
    const update = calls[0]?.ops.find((o) => o.method === 'update')?.args[0];
    expect(update).toMatchObject({
      status: 'ready',
      provider_meta: { llm_provider: 'gemini', llm_model: 'gemini-3.8-flash', tts_provider: null, tts_voice: null },
      fallback_reason: FAILURE,
    });
  });

  it('(AC-T25-18) (TC-27) listProfileUserIds selects only user_id', async () => {
    const { client, calls } = recording(() => ({ data: [{ user_id: USER }], error: null }));
    expect(expectOk(await listProfileUserIds(client))).toEqual([USER]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.table).toBe('profile');
    expect(calls[0]?.ops).toEqual([{ method: 'select', args: ['user_id'] }]);
  });

  it('(AC-T25-18) (TC-27) errors are db_failed with no row data in the message', async () => {
    const { client } = recording(() => ({ data: null, error: { code: '42501', message: 'secret row text' } }));
    const r = await planStoreFrom(client, USER).readNewsSettings();
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('secret row text');
  });

  it('(AC-T25-18) planDbClientFrom hands the supabase builder through and never throws on an odd one', async () => {
    const marker = { tag: 'builder' };
    expect(planDbClientFrom({ from: () => marker }).from('x')).toBe(marker);
    const broken = planDbClientFrom({ from: () => 1 }).from('x');
    const res = await broken.select('a').eq('b', 'c').order('d').limit(1).maybeSingle();
    expect(res.error?.message).toBe('unexpected query builder');
  });
});

describe('noon lease, freeze and fail (§4.14.6)', () => {
  const LEASE = '2026-11-28T05:00:00.123456+00:00';
  const updateOf = (call: Call | undefined): unknown => call?.ops.find((o) => o.method === 'update')?.args[0];

  it('(AC-T61-6) (TC-9) claimNoonLease: unfrozen and (no lease or stale) only, returns the RETURNING string as is', async () => {
    const { client, calls } = recording(() => ({ data: [{ noon_claimed_at: LEASE }], error: null }));
    const lease = expectOk(await planStoreFrom(client, USER).claimNoonLease({ planDate: PLAN_DATE, noonClaimedAt: CLAIMED_AT, staleBefore: STALE_BEFORE }));
    expect(lease).toBe(LEASE);
    const call = calls[0];
    expect(call?.table).toBe('daily_plan');
    expect(updateOf(call)).toEqual({ noon_claimed_at: CLAIMED_AT });
    expect(call && has(call, 'eq', 'user_id', USER) && has(call, 'eq', 'plan_date', PLAN_DATE)).toBe(true);
    expect(call && has(call, 'is', 'noon_prepared_at', null)).toBe(true);
    expect(call && has(call, 'or', `noon_claimed_at.is.null,noon_claimed_at.lt.${STALE_BEFORE}`)).toBe(true);
    expect(call && has(call, 'select', 'noon_claimed_at')).toBe(true);

    const none = recording(() => ({ data: [], error: null }));
    expect(expectOk(await planStoreFrom(none.client, USER).claimNoonLease({ planDate: PLAN_DATE, noonClaimedAt: CLAIMED_AT, staleBefore: STALE_BEFORE }))).toBeNull();
  });

  it('(AC-T61-6) (TC-9) freezeNoon writes the list, the reason and the clears in one update, matching the lease string untouched', async () => {
    const { client, calls } = recording(() => ({ data: [{ plan_date: '2026-11-28' }], error: null }));
    const cardIds = [CardIdSchema.parse('11111111-1111-4111-8111-111111111111')];
    const frozen = await planStoreFrom(client, USER).freezeNoon({
      planDate: PLAN_DATE,
      lease: LEASE,
      preparedAt: CLAIMED_AT,
      cardIds,
      noonItems: [],
      seedRemaining: null,
      reason: 'no_consent',
    });
    expect(expectOk(frozen)).toBe(true);
    const call = calls[0];
    expect(updateOf(call)).toEqual({
      card_ids: cardIds,
      noon_items: [],
      seed_remaining: null,
      noon_prepared_at: CLAIMED_AT,
      noon_failure: null,
      noon_fallback_reason: 'no_consent',
      noon_claimed_at: null,
    });
    expect(call && has(call, 'eq', 'user_id', USER) && has(call, 'eq', 'plan_date', PLAN_DATE)).toBe(true);
    expect(call && has(call, 'is', 'noon_prepared_at', null)).toBe(true);
    expect(call && has(call, 'eq', 'noon_claimed_at', LEASE)).toBe(true);

    const lost = recording(() => ({ data: [], error: null }));
    const none = await planStoreFrom(lost.client, USER).freezeNoon({ planDate: PLAN_DATE, lease: LEASE, preparedAt: CLAIMED_AT, cardIds: [], noonItems: [], seedRemaining: null, reason: null });
    expect(expectOk(none)).toBe(false);
  });

  it('(AC-T61-6) (TC-9) failNoon writes noon_failure and releases the lease only for the holder', async () => {
    const { client, calls } = recording(() => ({ data: [{ plan_date: '2026-11-28' }], error: null }));
    expect(expectOk(await planStoreFrom(client, USER).failNoon({ planDate: PLAN_DATE, lease: LEASE, failure: FAILURE }))).toBe(true);
    const call = calls[0];
    expect(updateOf(call)).toEqual({ noon_failure: FAILURE, noon_claimed_at: null });
    expect(call && has(call, 'eq', 'user_id', USER) && has(call, 'eq', 'plan_date', PLAN_DATE)).toBe(true);
    expect(call && has(call, 'is', 'noon_prepared_at', null)).toBe(true);
    expect(call && has(call, 'eq', 'noon_claimed_at', LEASE)).toBe(true);
  });

  it('(AC-T61-6) (TC-9) complete() writes none of the four noon columns and requires noon_prepared_at is not null; reclaim never touches noon_*', async () => {
    const done = recording(() => ({ data: [], error: null }));
    expectOk(await planStoreFrom(done.client, USER).complete(everyArgsComplete()));
    const written = Object.keys(updateOf(done.calls[0]) as Record<string, unknown>);
    for (const column of ['card_ids', 'noon_items', 'seed_remaining', 'noon_fallback_reason', 'noon_prepared_at', 'noon_claimed_at', 'noon_failure']) {
      expect(written).not.toContain(column);
    }
    expect(done.calls[0] && has(done.calls[0], 'not', 'noon_prepared_at', 'is', null)).toBe(true);
    expect(done.calls[0] && has(done.calls[0], 'eq', 'user_id', USER)).toBe(true);

    const re = recording(() => ({ data: [], error: null }));
    expectOk(await planStoreFrom(re.client, USER).reclaim({ planDate: PLAN_DATE, claimedAt: CLAIMED_AT, staleBefore: STALE_BEFORE }));
    expect(Object.keys(updateOf(re.calls[0]) as Record<string, unknown>).some((k) => k.startsWith('noon_'))).toBe(false);
  });

  const readRow = async (columns: Readonly<Record<string, unknown>>, status: 'failed' | 'pending' = 'failed') => {
    const respond = (): DbResponse<unknown> => ({
      data: { status, claimed_at: CLAIMED_AT, failure: FAILURE, plan_date: '2026-11-28', ...columns },
      error: null,
    });
    return planStoreFrom(recording(respond).client, USER).readPlan(PLAN_DATE);
  };

  it('(AC-T61-6) readPlan returns the four noon columns as stored, and the frozen list only when frozen', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const frozen = expectOk(
      await readRow({
        noon_prepared_at: LEASE,
        noon_claimed_at: null,
        noon_failure: null,
        noon_fallback_reason: 'resolve_failed',
        card_ids: [id],
        noon_items: [],
        seed_remaining: 3,
      }),
    );
    expect(frozen?.noon).toEqual({ preparedAt: LEASE, claimedAt: null, failure: null, fallbackReason: 'resolve_failed' });
    expect(frozen?.frozen).toEqual({ cardIds: [id], noonItems: [], seedRemaining: 3 });

    const open = expectOk(await readRow({ noon_prepared_at: null, noon_claimed_at: LEASE, noon_failure: FAILURE }));
    expect(open?.noon).toEqual({ preparedAt: null, claimedAt: LEASE, failure: FAILURE, fallbackReason: null });
    expect(open?.frozen).toBeNull();
  });

  it('(AC-T61-6) (TC-10) noon_fallback_reason: null and a legal value are returned; bogus and the empty string are db_failed', async () => {
    const ready = {
      status: 'ready',
      article_id: '33333333-3333-4333-8333-333333333333',
      is_fallback_article: false,
      planned_category: 'ai',
      actual_category: 'ai',
      category_skipped: [],
      shadow_items: [],
      noon_items: [],
      card_ids: [],
      tonight_question_id: null,
      seed_remaining: null,
      noon_prepared_at: LEASE,
    };
    const respondFor = (reason: unknown) => (call: Call): DbResponse<unknown> => {
      if (call.table === 'daily_plan') return { data: { claimed_at: CLAIMED_AT, plan_date: '2026-11-28', ...ready, noon_fallback_reason: reason }, error: null };
      if (call.table === 'news_article') {
        return { data: { id: ready.article_id, source_id: 'src', title: 'T', original_url: 'https://example.invalid/a', rewritten_text: 'x', sentences: ['x'], chunks: [] }, error: null };
      }
      return { data: { id: 'src', name: 'Source' }, error: null };
    };
    const read = (reason: unknown) => planStoreFrom(recording(respondFor(reason)).client, USER).readPlan(PLAN_DATE);
    const asReason = (r: Awaited<ReturnType<typeof read>>) => {
      const stored = expectOk(r);
      return stored?.plan.status === 'ready' ? stored.plan.noonFallbackReason : 'not ready';
    };
    expect(asReason(await read(null))).toBeNull();
    expect(asReason(await read('no_consent'))).toBe('no_consent');
    for (const bad of ['bogus', '']) {
      const r = await read(bad);
      expect(r.ok ? null : r.error.kind).toBe('db_failed');
    }
  });
});

/** A `recording` client with an `rpc` that records every call (function name and arguments) and answers each with `respond`. */
function recordingWithRpc(respond: (fn: string, args: Readonly<Record<string, unknown>>) => DbResponse<unknown>) {
  const base = recording(emptyAnswer);
  const rpcCalls: { readonly fn: string; readonly args: Readonly<Record<string, unknown>> }[] = [];
  const client: PlanDbClient = {
    from: (table) => base.client.from(table),
    rpc: (fn, args) => {
      rpcCalls.push({ fn, args });
      return Promise.resolve(respond(fn, args));
    },
  };
  return { client, calls: base.calls, rpcCalls };
}

const CARD_ROW = {
  id: '11111111-1111-4111-8111-111111111111',
  chunk: 'seed one',
  example_en: 'This is a seed example.',
  meaning_zh: '種子',
  synonyms: [],
  state: 'collected',
  correct_count: 0,
  interval_step: 0,
  due_date: null,
  priority_new: false,
  created_at: '2026-11-28T00:00:00Z',
  source_type: 'seed',
  chunk_key: 'seed one', // the generated column comes back with the row and is ignored (§4.22.8)
  seed_chunk_id: 'e2500000-0000-4000-8000-000000000001',
  user_id: USER,
};

describe('T-025b: seed top up, unused seed count, enrich write-back (ARCHITECTURE §4.22.6, §4.17)', () => {
  it('(AC-T25-29) (TC-43) the new functions only reach card with user_id, and every rpc carries p_user_id from the store, never a caller value', async () => {
    const { client, calls, rpcCalls } = recordingWithRpc((fn) => ({ data: fn === 'count_unused_seeds' ? 3 : [], error: null }));
    const store = planStoreFrom(client, USER);
    expectOk(await store.topUpSeedCards(4));
    expectOk(await store.countUnusedSeeds());
    expect(calls.every(scopedToUser)).toBe(true);
    expect(rpcCalls.map((c) => c.fn)).toEqual(['top_up_seed_cards', 'count_unused_seeds']);
    expect(rpcCalls.every((c) => c.args['p_user_id'] === USER)).toBe(true);
    // The existing coverage list also holds: every other method stays scoped.
    const all = recordingWithRpc(() => ({ data: [], error: null }));
    for (const call of everyMethod(planStoreFrom(all.client, USER))) await call();
    expect(all.calls.every(scopedToUser)).toBe(true);
  });

  it('(AC-T25-20) (TC-61) top_up_seed_cards gets exactly p_user_id and p_limit; an array becomes cards in order; null and an object are db_failed; no seed_chunk query, no upsert, no chunk_key is sent', async () => {
    const second = { ...CARD_ROW, id: '22222222-2222-4222-8222-222222222222', chunk: 'seed two' };
    const good = recordingWithRpc(() => ({ data: [CARD_ROW, second], error: null }));
    const cards = expectOk(await planStoreFrom(good.client, USER).topUpSeedCards(7));
    expect(good.rpcCalls).toEqual([{ fn: 'top_up_seed_cards', args: { p_user_id: USER, p_limit: 7 } }]);
    expect(cards.map((c) => c.chunk)).toEqual(['seed one', 'seed two']);
    expect(cards[0]).toMatchObject({ sourceType: 'seed', exampleEn: 'This is a seed example.', meaningZh: '種子' });
    expect(good.calls).toEqual([]); // no from() at all: nothing on seed_chunk, no upsert
    expect(JSON.stringify(good.rpcCalls)).not.toContain('chunk_key');

    const empty = recordingWithRpc(() => ({ data: [], error: null }));
    expect(expectOk(await planStoreFrom(empty.client, USER).topUpSeedCards(3))).toEqual([]);
    for (const data of [null, { not: 'an array' }, ['row'], [{ ...CARD_ROW, state: 'bogus' }]]) {
      const bad = recordingWithRpc(() => ({ data, error: null }));
      const r = await planStoreFrom(bad.client, USER).topUpSeedCards(3);
      expect(r.ok ? null : r.error.kind).toBe('db_failed');
    }
    const failed = recordingWithRpc(() => ({ data: null, error: { code: '42501', message: 'x' } }));
    const r = await planStoreFrom(failed.client, USER).topUpSeedCards(3);
    expect(r.ok ? null : r.error).toEqual({ kind: 'db_failed', message: 'top_up_seed_cards failed (42501)' });
  });

  it('(AC-T25-27) (TC-61) count_unused_seeds gets exactly p_user_id; a non-negative integer is the count; anything else is db_failed', async () => {
    const good = recordingWithRpc(() => ({ data: 10, error: null }));
    expect(expectOk(await planStoreFrom(good.client, USER).countUnusedSeeds())).toBe(10);
    expect(good.rpcCalls).toEqual([{ fn: 'count_unused_seeds', args: { p_user_id: USER } }]);
    for (const data of [null, [10], '10', 1.5, -1, { count: 3 }]) {
      const r = await planStoreFrom(recordingWithRpc(() => ({ data, error: null })).client, USER).countUnusedSeeds();
      expect(r.ok ? null : r.error.kind).toBe('db_failed');
    }
  });

  it('(AC-T25-21) enrichCards calls apply_card_enrichment per card with p_user_id and returns how many were written; one failing card is skipped', async () => {
    const a = '11111111-1111-4111-8111-111111111111';
    const b = '22222222-2222-4222-8222-222222222222';
    const rec = recordingWithRpc((_, args) => (args['p_card_id'] === b ? { data: null, error: { code: 'X', message: 'x' } } : { data: { ...CARD_ROW, id: a, source_sentence: null, tts_path: null, generated_by: null, mastered_at: null }, error: null }));
    const enrichment = { exampleEn: 'An example sentence for this card today.', meaningZh: null, synonyms: ['x y', 'z w'], generatedBy: 'gemini-3.5-flash-lite' };
    const written = expectOk(
      await planStoreFrom(rec.client, USER).enrichCards([
        { cardId: CardIdSchema.parse(a), enrichment },
        { cardId: CardIdSchema.parse(b), enrichment },
      ]),
    );
    expect(written).toBe(1);
    expect(rec.rpcCalls.map((c) => [c.fn, c.args['p_user_id'], c.args['p_card_id']])).toEqual([
      ['apply_card_enrichment', USER, a],
      ['apply_card_enrichment', USER, b],
    ]);
  });

  it('(AC-T25-43) (TC-66) without an rpc on the client the three functions return err instead of throwing', async () => {
    const { client } = recording(emptyAnswer);
    const store = planStoreFrom({ from: (table) => client.from(table) }, USER);
    const none = { exampleEn: null, meaningZh: null, synonyms: null, generatedBy: null };
    const results = [
      await store.topUpSeedCards(1),
      await store.countUnusedSeeds(),
      await store.enrichCards([{ cardId: CardIdSchema.parse(CARD_ROW.id), enrichment: none }]),
    ];
    for (const r of results) expect(r.ok).toBe(false);
  });

  it('(AC-T25-34) (TC-48) reclaim quotes the ISO time after claimed_at.lt. and has no unquoted form', async () => {
    const { client, calls } = recording(() => ({ data: [{ plan_date: PLAN_DATE }], error: null }));
    expectOk(await planStoreFrom(client, USER).reclaim({ planDate: PLAN_DATE, claimedAt: CLAIMED_AT, staleBefore: STALE_BEFORE }));
    const filter = String(calls[0]?.ops.find((o) => o.method === 'or')?.args[0]);
    expect(filter).toBe(`status.eq.failed,and(status.eq.pending,claimed_at.lt."${STALE_BEFORE}")`);
    expect(filter).toContain('claimed_at.lt."');
    expect(filter).not.toContain(`claimed_at.lt.${STALE_BEFORE}`);
    expect(filter.endsWith('")')).toBe(true);
  });
});

describe('planDbClientFrom with rpc (T-025b)', () => {
  const sb = (rpc: (fn: string, args: Readonly<Record<string, unknown>>) => unknown) => ({ from: () => ({}), rpc });

  it('(AC-T25-43) (TC-66) with an rpc it forwards the call and returns its { data, error }; an unexpected value or a rejection becomes an error, never an exception', async () => {
    const forwarded = planDbClientFrom(sb(() => Promise.resolve({ data: 5, error: null })));
    expect(await forwarded.rpc?.('count_unused_seeds', { p_user_id: USER })).toEqual({ data: 5, error: null });
    const replies: readonly (() => unknown)[] = [
      () => 'nope',
      () => Promise.resolve({ data: 1 }),
      () => Promise.resolve(null),
      () => Promise.reject(new Error('boom')),
      () => {
        throw new Error('sync boom');
      },
    ];
    for (const reply of replies) {
      const result = await planDbClientFrom(sb(reply)).rpc?.('x', {});
      expect(result?.error).not.toBeNull();
      expect(result?.data).toBeNull();
    }
  });

  it('(AC-T25-43) (TC-66) without an rpc the client has none; a client built from a literal { from } still type-checks', () => {
    const literal: PlanDbClient = { from: (table) => recording(emptyAnswer).client.from(table) };
    expect('rpc' in literal).toBe(false);
    expect('rpc' in planDbClientFrom({ from: () => ({}) })).toBe(false);
  });
});

function everyArgsComplete(): Parameters<PlanStore['complete']>[0] {
  return {
    planDate: PLAN_DATE,
    claimedAt: CLAIMED_AT,
    actualCategory: 'ai',
    categorySkipped: [],
    articleId: ArticleIdSchema.parse('33333333-3333-4333-8333-333333333333'),
    isFallbackArticle: false,
    shadowItems: [],
    tonightQuestionId: null,
  };
}
