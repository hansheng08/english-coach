import {
  err,
  ok,
  normalizeTtsText,
  StoragePathSchema,
  toApiErrorBody,
  TtsSettingsSchema,
  UserIdSchema,
  type TtsProvider,
  type LlmProvider,
  type AppError,
  type LlmRequest,
  type NewsCategory,
  type ProviderError,
  type Result,
} from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import { FEEDS, FIXTURE_NOW, fakeFetch, recordedWeb, type Route } from '../news/test/fixtures.ts';
import { goodRaw } from '../news/test/rewrite-samples.ts';
import { JUDGE_PROMPT } from '../news/rewrite.ts';
import type { NewsSource } from '../news/types.ts';
import { makeTestTtsStore } from '../db/test/fakes.ts';
import { ttsObjectPath, ttsRepairPath } from '../tts/cache.ts';
import { makeWav } from '../tts/test/wav-fixture.ts';
import {
  claimPlan,
  CLAIM_LEASE_SECONDS,
  noonFallbackFromLlmFailure,
  PREGENERATE_TTS_TIMEOUT_MS,
  preparePlan,
  runPrepare,
  toPlanLlmFailure,
} from './prepare.ts';
import {
  cardId,
  date,
  dbFailed,
  defaultFallback,
  dueCard,
  memStore,
  newCard,
  questionId,
  type MemOptions,
} from './test/mem-store.ts';
import { makeTestPlanDeps } from './test/plan-deps.ts';

const USER = UserIdSchema.parse('00000000-0000-4000-8000-0000000000aa');

const PLAN_DATE = date('2026-11-24'); // anchor 2026-11-22 + 2 days → semiconductor
const NOW = FIXTURE_NOW; // 2026-11-24T13:00:00Z (Taipei 21:00)
const MODEL = 'gemini-3.5-flash-lite' as const;

const source = (id: string, category: NewsSource['category'], priority: 1 | 2 | 3, feedUrl: string, fetchMode: NewsSource['fetchMode'] = 'rss_full'): NewsSource => ({
  id,
  name: id,
  feedUrl,
  category,
  priority,
  fetchMode,
  includeUrlPattern: null,
  enabled: true,
});
const SOURCES: readonly NewsSource[] = [
  source('tns-ai', 'ai', 1, FEEDS.tnsAi.url),
  source('sdtimes', 'software', 1, FEEDS.sdTimes.url),
  source('semieng', 'semiconductor', 1, FEEDS.semiEngineering.url),
];

const perr = (kind: ProviderError['kind']): ProviderError =>
  kind === 'rate_limited'
    ? { kind, provider: 'gemini', capability: 'llm', message: 'fake', retryAfterSec: 30 }
    : kind === 'quota_exhausted'
      ? { kind, provider: 'gemini', capability: 'llm', message: 'fake', retryAfterSec: null }
      : kind === 'paid_not_allowed'
        ? { kind, provider: 'gemini', capability: 'llm', message: 'fake', reason: 'no_consent' }
        : { kind, provider: 'gemini', capability: 'llm', message: 'fake' };

type LlmScript = { readonly judge?: Result<boolean, ProviderError>; readonly rewrite?: Result<unknown, ProviderError> };

/** A fake LlmProvider that answers the judge prompt and the rewrite prompt separately (validated by the request's own schema, like an adapter). */
function scriptedLlm(script: LlmScript = {}): { llm: LlmProvider; judged: () => number; rewritten: () => number } {
  let judged = 0;
  let rewritten = 0;
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      const isJudge = req.system === JUDGE_PROMPT;
      if (isJudge) judged += 1;
      else rewritten += 1;
      const reply = isJudge
        ? (script.judge ?? ok(true))
        : (script.rewrite ?? ok(goodRaw()));
      if (!reply.ok) return Promise.resolve(err(reply.error));
      const raw = isJudge ? { category_match: reply.value } : reply.value;
      const parsed = req.schema.safeParse(raw);
      return Promise.resolve(parsed.success ? ok(parsed.data) : err(perr('invalid_response')));
    },
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
  return { llm, judged: () => judged, rewritten: () => rewritten };
}

function setup(opts: MemOptions & { readonly web?: Record<string, Route>; readonly script?: LlmScript | 'none' } = {}) {
  const { store, state } = memStore({ sources: SOURCES, ...opts });
  const web = fakeFetch(opts.web ?? {});
  const llm = opts.script === 'none' ? null : scriptedLlm(opts.script ?? {});
  const deps = makeTestPlanDeps({
    store,
    llm: llm === null ? err(toPlanLlmFailure('resolve', perr('not_configured'))) : ok({ llm: llm.llm, model: MODEL }),
    fetch: web.fetch,
    now: () => NOW,
  });
  return { deps, state, store, web, llm };
}

const run = async (s: ReturnType<typeof setup>) => preparePlan(s.deps, USER, PLAN_DATE);

describe('claimPlan (§4.13.2)', () => {
  const ago = (sec: number): string => new Date(NOW.getTime() - sec * 1000).toISOString();
  const pending = (claimedAt: string) => ({ plan: { status: 'pending' as const, planDate: PLAN_DATE }, claimedAt });

  it('(AC-T25-3) (TC-5) a successful insert is claimed with the claimedAt that was written', async () => {
    const s = setup();
    const r = expectOk(await claimPlan(s.deps, USER, PLAN_DATE));
    expect(r).toEqual({ kind: 'claimed', claimedAt: NOW.toISOString() });
    expect(s.state.inserted[0]?.claimedAt).toBe(NOW.toISOString());
  });

  it('(AC-T25-3) (TC-5) a ready plan is existing and nothing is written', async () => {
    const s = setup({ fallback: ok(defaultFallback('semiconductor')) });
    expect(expectOk(await run(s)).status).toBe('ready'); // the first run completes the plan
    const again = expectOk(await claimPlan(s.deps, USER, PLAN_DATE));
    expect(again.kind).toBe('existing');
    expect(again.kind === 'existing' ? again.plan.status : null).toBe('ready');
    expect(s.state.reclaimed).toHaveLength(0);
    expect(s.state.completed).toHaveLength(1);
  });

  it('(AC-T25-3) (TC-5) failed and an expired pending (181 s) are reclaimed; the lease constant is 180', async () => {
    expect(CLAIM_LEASE_SECONDS).toBe(180);
    const failure = { step: 'news' as const, error: toApiErrorBody({ kind: 'internal', message: 'm' }).error, timeout_sec: null, failed_at: NOW.toISOString() };
    const failed = setup({ row: { plan: { status: 'failed', planDate: PLAN_DATE, failure }, claimedAt: ago(5) } });
    expect(expectOk(await claimPlan(failed.deps, USER, PLAN_DATE)).kind).toBe('claimed');
    const expired = setup({ row: pending(ago(181)) });
    expect(expectOk(await claimPlan(expired.deps, USER, PLAN_DATE)).kind).toBe('claimed');
    expect(expired.state.reclaimed[0]).toEqual({
      planDate: PLAN_DATE,
      claimedAt: NOW.toISOString(),
      staleBefore: ago(180),
    });
  });

  it('(AC-T25-3) (TC-5) an expired pending whose reclaim loses is existing pending; a 179 s pending is existing pending without reclaim', async () => {
    const lost = setup({ row: pending(ago(181)), reclaimResult: false });
    expect(expectOk(await claimPlan(lost.deps, USER, PLAN_DATE))).toEqual({ kind: 'existing', plan: { status: 'pending', planDate: PLAN_DATE } });
    const fresh = setup({ row: pending(ago(179)) });
    expect(expectOk(await claimPlan(fresh.deps, USER, PLAN_DATE))).toEqual({ kind: 'existing', plan: { status: 'pending', planDate: PLAN_DATE } });
    expect(fresh.state.reclaimed).toHaveLength(0);
  });
});

describe('the writes of preparePlan', () => {
  it('(AC-T25-4) (TC-6) when complete returns false the result is thrown away and readPlan is returned; fail false too', async () => {
    const taken = { status: 'pending' as const, planDate: PLAN_DATE };
    const a = setup({ fallback: ok(defaultFallback('semiconductor')), completeResult: ok(false) });
    const afterA = await run(a);
    expect(a.state.completed).toHaveLength(1);
    // readPlan still returns the row the claim wrote (pending), the competing result is not overwritten.
    expect(expectOk(afterA)).toEqual(taken);

    const b = setup({ cards: [], overrides: { listCardCandidates: () => Promise.resolve(err(dbFailed())) }, failResult: ok(false) });
    const afterB = await run(b);
    expect(b.state.failed).toHaveLength(1);
    expect(expectOk(afterB)).toEqual(taken);
  });

  it('(AC-T25-4) (TC-7) a db error becomes failed + failure (step cards, then save); error column equals failure.error.kind', async () => {
    const cards = setup({ fallback: ok(defaultFallback('semiconductor')), overrides: { listCardCandidates: () => Promise.resolve(err(dbFailed())) } });
    const r1 = expectOk(await run(cards));
    expect(r1.status).toBe('failed');
    const f1 = cards.state.failed[0]?.failure;
    expect(f1).toMatchObject({ step: 'cards', timeout_sec: null, failed_at: NOW.toISOString() });
    expect(f1?.error.kind).toBe('db_failed');
    expect(r1.status === 'failed' ? r1.failure : null).toEqual(f1);

    const save = setup({ fallback: ok(defaultFallback('semiconductor')), completeResult: err(dbFailed()) });
    const r2 = expectOk(await run(save));
    expect(r2.status).toBe('failed');
    const f2 = save.state.failed[0]?.failure;
    expect(f2).toMatchObject({ step: 'save', timeout_sec: null, failed_at: NOW.toISOString() });
    expect(f2?.error.kind).toBe('db_failed');
  });
});

describe('news selection (§11.2, §11.3.5)', () => {
  it('(AC-T25-5) (TC-8) news_unavailable moves to the next category and is recorded in category_skipped', async () => {
    const semiconductorFeeds = new Set<string>([FEEDS.semiEngineering.url, FEEDS.eeNews.url, FEEDS.semiDigest.url]);
    const routes = Object.fromEntries(Object.entries(recordedWeb()).filter(([url]) => !semiconductorFeeds.has(url)));
    const s = setup({ web: routes });
    const plan = expectOk(await run(s));
    expect(plan.status).toBe('ready');
    const done = s.state.completed[0];
    expect(done?.actualCategory).toBe('ai');
    expect(done?.categorySkipped).toEqual(['semiconductor']);
    expect(done?.isFallbackArticle).toBe(false);
    expect(s.state.inserted[0]?.plannedCategory).toBe('semiconductor');
  });

  it('(AC-T25-5) (TC-9) planned_category follows rotation_order from the anchor date (day 0, 1, 2)', async () => {
    const seen: NewsCategory[] = [];
    for (const d of ['2026-11-22', '2026-11-23', '2026-11-24']) {
      const s = setup();
      await claimPlan(s.deps, USER, date(d));
      const planned = s.state.inserted[0]?.plannedCategory;
      if (planned !== undefined) seen.push(planned);
    }
    expect(seen).toEqual(['ai', 'software', 'semiconductor']);
  });

  it('(AC-T25-6) (TC-10) a failing judge, a failing rewrite and a missing LLM all use the older article and do not try the next category', async () => {
    const cases: readonly (readonly [string, LlmScript | 'none'])[] = [
      ['judge rate_limited', { judge: err(perr('rate_limited')) }],
      ['rewrite invalid_response', { rewrite: ok({ sentences: [], chunks: [] }) }],
      ['llm not_configured', 'none'],
    ];
    for (const [name, script] of cases) {
      const s = setup({ web: recordedWeb(), script, fallback: ok(defaultFallback('semiconductor')) });
      const plan = expectOk(await run(s));
      expect(plan.status, name).toBe('ready');
      expect(s.state.completed[0]?.isFallbackArticle, name).toBe(true);
      const asked = s.web.calls.map((c) => c.url);
      expect(asked.some((u) => u.includes('thenewstack.io/ai')), name).toBe(false);
      expect(asked.some((u) => u.includes('sdtimes.com')), name).toBe(false);
    }
  });

  it('(AC-T25-6) (TC-11) three empty categories use the unread older article of the planned category; skipped lists all three', async () => {
    const asked: NewsCategory[] = [];
    const s = setup({
      overrides: {
        readFallbackArticle: (planned) => {
          asked.push(planned);
          return Promise.resolve(ok(defaultFallback(planned)));
        },
      },
    });
    expectOk(await run(s));
    expect(asked).toEqual(['semiconductor']);
    const done = s.state.completed[0];
    expect(done?.isFallbackArticle).toBe(true);
    expect(done?.actualCategory).toBe('semiconductor');
    expect(done?.categorySkipped).toEqual(['semiconductor', 'ai', 'software']);
  });

  it('(AC-T25-6) (TC-12) no article at all is failed: step news / news_unavailable, or step rewrite with the LLM error and 30 s', async () => {
    const none = setup({ fallback: ok(null) });
    const r1 = expectOk(await run(none));
    expect(r1.status).toBe('failed');
    const f1 = none.state.failed[0]?.failure;
    expect(f1?.step).toBe('news');
    expect(f1?.error.kind).toBe('news_unavailable');
    expect(f1?.timeout_sec).toBeNull();

    const slow = setup({ web: recordedWeb(), script: { rewrite: err(perr('timeout')) }, fallback: ok(null) });
    const r2 = expectOk(await run(slow));
    expect(r2.status).toBe('failed');
    const f2 = slow.state.failed[0]?.failure;
    expect(f2?.step).toBe('rewrite');
    expect(f2?.error.kind).toBe('timeout');
    expect(f2?.timeout_sec).toBe(30);
    for (const [s, f] of [
      [none, f1],
      [slow, f2],
    ] as const) {
      expect(s.state.failed[0]?.failure.error.kind).toBe(f?.error.kind);
    }
  });

  it('(AC-T25-7) (TC-13) the new article is written with the candidate and rewrite fields', async () => {
    const s = setup({ web: recordedWeb() });
    expectOk(await run(s));
    const a = s.state.articles[0];
    expect(a).toBeDefined();
    expect(a?.sourceId).toBe('semieng');
    expect(a?.category).toBe('semiconductor');
    expect(a?.url).toBe('https://semiengineering.com/sample-chiplet-test/');
    expect(a?.title).toBe('Sample chiplet test story');
    expect(a?.publishedAt).toBe('2026-11-24T08:00:00.000Z');
    expect(a?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a?.content.sentences).toHaveLength(18);
    expect(a?.content.chunks).toHaveLength(5);
    expect(a?.content.rewritten_text.length).toBeGreaterThan(0);
  });
});

const ARTICLE_CHUNKS = [{ chunk: 'drive adoption', meaning_zh: '推動採用', sentence_index: 0 }];
const article = (sentences: readonly string[]) => ({ ...defaultFallback('semiconductor'), sentences, chunks: ARTICLE_CHUNKS });
const s6 = (tail: string): string => `one two three four five ${tail}`;

describe('shadow items (§4.6)', () => {
  it('(AC-T25-8) (TC-14) 5 of 8 sentences: chunk sentences first, too-short one dropped, tts_path null, all news', async () => {
    const sentences = [
      s6('alpha'),
      s6('beta'),
      'short one only four',
      `Costs drive adoption of ${s6('gamma')}`,
      s6('delta'),
      `They drive adoption of ${s6('epsilon')}`,
      s6('zeta'),
      s6('eta'),
    ];
    const s = setup({ fallback: ok(article(sentences)) });
    expectOk(await run(s));
    const items = s.state.completed[0]?.shadowItems ?? [];
    expect(items).toHaveLength(5);
    expect(items[0]?.text).toContain('drive adoption');
    expect(items[1]?.text).toContain('drive adoption');
    expect(items.map((i) => i.text)).not.toContain('short one only four');
    expect(items.every((i) => i.tts_path === null && i.source === 'news')).toBe(true);
  });

  const senior = (texts: readonly string[]) => texts.map((text) => ({ text, source: null }));
  const upgrade = (chunk: string) => ({ chunk, meaning_zh: '意思', example_en: `We ${chunk} now.`, senior_index: 0 });
  const FIVE = ['a1 a2 a3 a4 a5 a6', 'b1 b2 b3 b4 b5 b6', 'c1 c2 c3 c4 c5 c6', 'd1 d2 d3 d4 d5 d6', 'e1 e2 e3 e4 e5 e6'];
  const SENIOR_TEXTS = ['first plain sentence with six words', 'second line has the keep going chunk', 'third plain sentence with six words'];

  it('(AC-T25-8) (AC-T25-17) (TC-26) a parsable first-answer diagnosis gives 3 news + 2 rewrite sentences, chunk sentence first', async () => {
    const s = setup({
      fallback: ok(article(FIVE.concat(['f1 f2 f3 f4 f5 f6']))),
      rewriteSource: ok({
        diagnosis: { senior: senior(SENIOR_TEXTS) },
        upgradeChunks: [upgrade('keep going'), upgrade('plain one'), upgrade('plain two')],
      }),
    });
    const plan = expectOk(await run(s));
    expect(plan.status).toBe('ready');
    const items = s.state.completed[0]?.shadowItems ?? [];
    expect(items.map((i) => i.source)).toEqual(['news', 'news', 'news', 'rewrite', 'rewrite']);
    expect(items[3]?.text).toBe('second line has the keep going chunk');
    expect(s.state.failed).toHaveLength(0);
  });

  it('(AC-T25-17) (TC-26) no row, a db error, or an unparsable senior / upgrade_chunks falls back to 5 news sentences and the plan stays ready', async () => {
    const cases: readonly NonNullable<MemOptions['rewriteSource']>[] = [
      ok(null),
      err(dbFailed()),
      ok({ diagnosis: { senior: 'nope' }, upgradeChunks: [upgrade('keep going'), upgrade('a b'), upgrade('c d')] }),
      ok({ diagnosis: { senior: senior(SENIOR_TEXTS) }, upgradeChunks: [{ chunk: 'keep going' }] }),
    ];
    for (const rewriteSource of cases) {
      const s = setup({ fallback: ok(article(FIVE.concat(['f1 f2 f3 f4 f5 f6']))), rewriteSource });
      const plan = expectOk(await run(s));
      expect(plan.status).toBe('ready');
      const items = s.state.completed[0]?.shadowItems ?? [];
      expect(items).toHaveLength(5);
      expect(items.every((i) => i.source === 'news')).toBe(true);
      expect(s.state.failed).toHaveLength(0);
    }
  });
});

describe('cards and noon items (§4.14.5)', () => {
  const fallback = ok(article([]));

  it('(AC-T25-9) (TC-15) a postponed old card is dropped and the 16th old card fills in; 25 cards', async () => {
    const cards = [
      dueCard(1, '2026-11-01', { exampleEn: null, meaningZh: null }),
      ...Array.from({ length: 14 }, (_, i) => dueCard(i + 2, `2026-11-${String(i + 2).padStart(2, '0')}`)),
      dueCard(16, '2026-11-20'),
      ...Array.from({ length: 10 }, (_, i) => newCard(i + 21)),
    ];
    const s = setup({ fallback, cards });
    expectOk(await run(s));
    const ids = s.state.noonFreezes[0]?.cardIds ?? [];
    expect(ids).not.toContain(cardId(1));
    expect(ids).toContain(cardId(16));
    expect(ids).toHaveLength(25);
  });

  it('(AC-T25-9) (TC-16) a postponed new card is replaced by the next new card; noon_items follow card_ids', async () => {
    const cards = [newCard(1, { exampleEn: null, meaningZh: null }), ...Array.from({ length: 25 }, (_, i) => newCard(i + 2))];
    const s = setup({ fallback, cards });
    expectOk(await run(s));
    const done = s.state.noonFreezes[0];
    expect(done?.cardIds).toHaveLength(25);
    expect(done?.cardIds).not.toContain(cardId(1));
    expect(done?.cardIds).toContain(cardId(26));
    expect(done?.noonItems.map((n) => n.card_id)).toEqual(done?.cardIds);
  });

  it('(AC-T25-9) (TC-17) fewer than 25 cards are written as they are; the plan is ready; seed_remaining is null; no card is written', async () => {
    const cards = [newCard(1), newCard(2, { exampleEn: null, meaningZh: null }), newCard(3)];
    const s = setup({ fallback, cards });
    const plan = expectOk(await run(s));
    expect(plan.status).toBe('ready');
    expect(plan.status === 'ready' ? plan.seedRemaining : 'x').toBeNull();
    const done = s.state.noonFreezes[0];
    expect(done?.cardIds).toEqual([cardId(1), cardId(3)]);
    expect(done?.seedRemaining).toBeNull();
    // T-025b: the seed top up runs (22 free slots, then 23 after the postponed card leaves) but this store has no seeds, so no card is converted or enriched.
    expect(s.state.topUps).toEqual([22, 23]);
    expect(s.state.converted).toEqual([]);
    expect(s.state.enrichWrites).toEqual([]);
  });

  it('(AC-T25-9) (TC-17) without an LLM the noon items hold only the rule-made cloze_en and no LLM call is made', async () => {
    const cards = [newCard(1)];
    const s = setup({ fallback, cards, script: 'none' });
    expectOk(await run(s));
    const item = s.state.noonFreezes[0]?.noonItems[0];
    expect(item).toMatchObject({ card_id: cardId(1), cloze_en: 'Rising costs ____ of chiplets.', plain_en: null, distractors: null });
    expect(s.llm).toBeNull();
  });
});

describe('tonight question (§4.5)', () => {
  const fallback = ok(article([]));
  const q = (n: number, source: 'resume' | 'bank') => ({
    questionId: questionId(n),
    source,
    category: 'intro' as const,
    retired: false,
    timesAsked: 0,
    lastAskedDate: null,
  });

  it('(AC-T25-10) (TC-18) a resume question wins; otherwise the bank question; none leaves null and the plan ready', async () => {
    const withResume = setup({ fallback, questions: ok([q(1, 'bank'), q(2, 'resume')]) });
    expectOk(await run(withResume));
    expect(withResume.state.completed[0]?.tonightQuestionId).toBe(questionId(2));

    const bankOnly = setup({ fallback, questions: ok([q(1, 'bank')]) });
    expectOk(await run(bankOnly));
    expect(bankOnly.state.completed[0]?.tonightQuestionId).toBe(questionId(1));

    const empty = setup({ fallback, questions: ok([]) });
    const plan = expectOk(await run(empty));
    expect(plan.status).toBe('ready');
    expect(empty.state.completed[0]?.tonightQuestionId).toBeNull();
  });
});

describe('runPrepare', () => {
  it('(AC-T25-14) (TC-5) reports existing when somebody else already holds the plan', async () => {
    const s = setup({ row: { plan: { status: 'pending', planDate: PLAN_DATE }, claimedAt: NOW.toISOString() } });
    const r = expectOk(await runPrepare(s.deps, USER, PLAN_DATE));
    expect(r.existing).toBe(true);
    expect(s.state.completed).toHaveLength(0);
  });

  it('(AC-T25-4) (TC-7) a failing store at the claim step is an error, not a failed plan', async () => {
    const s = setup({ overrides: { insertPending: () => Promise.resolve(err(dbFailed())) } });
    expect(expectErr(await run(s)).kind).toBe('db_failed');
  });

  it('(AC-T55-9) (TC-14) a claimed plan with paid_not_allowed is failed/rewrite and never reads the old article; not_configured still does', async () => {
    const blocked = setup({ web: recordedWeb(), fallback: ok(defaultFallback('semiconductor')) });
    const deps = { ...blocked.deps, llm: err(toPlanLlmFailure('resolve', perr('paid_not_allowed'))) };
    const plan = expectOk(await preparePlan(deps, USER, PLAN_DATE));
    expect(plan.status).toBe('failed');
    if (plan.status === 'failed') {
      expect(plan.failure.step).toBe('rewrite');
      expect(plan.failure.error.kind).toBe('paid_not_allowed');
    }
    expect(blocked.state.fallbackAsked).toEqual([]);
    expect(blocked.web.calls).toEqual([]);

    const control = setup({ web: recordedWeb(), script: 'none', fallback: ok(defaultFallback('semiconductor')) });
    expect(expectOk(await run(control)).status).toBe('ready');
    expect(control.state.completed[0]?.isFallbackArticle).toBe(true);
    expect(control.state.fallbackAsked).toEqual(['semiconductor']);
  });

  it('(AC-T55-3) (TC-6) a settings or usage error in llm is failed/internal with that error; no news is fetched', async () => {
    for (const kind of ['db_failed', 'internal'] as const) {
      const s = setup({ web: recordedWeb(), fallback: ok(defaultFallback('semiconductor')) });
      const deps = { ...s.deps, llm: err(toPlanLlmFailure('settings', { kind, message: 'x' })) };
      const plan = expectOk(await preparePlan(deps, USER, PLAN_DATE));
      expect(plan.status).toBe('failed');
      if (plan.status === 'failed') {
        expect(plan.failure.step).toBe('internal');
        expect(plan.failure.error.kind).toBe(kind);
      }
      expect(s.state.fallbackAsked).toEqual([]);
      expect(s.web.calls).toEqual([]);
    }
  });
});

describe('T-057 accounting, meta and fallback reason (§4.13.4)', () => {
  const recorded = (s: ReturnType<typeof setup>, result: Result<null, AppError> = ok(null)) => {
    const calls: ProviderCallRecord[] = [];
    const lines: string[] = [];
    const deps = {
      ...s.deps,
      recordCall: (r: ProviderCallRecord) => {
        calls.push(r);
        return Promise.resolve(result);
      },
      logLine: (line: string) => lines.push(line),
    };
    return { deps, calls, lines };
  };

  it('(AC-T57-4) (TC-5) every sent LLM request is one provider_call, success or failure; the judge and the failing rewrite give two rows', async () => {
    const s = setup({ web: recordedWeb(), script: { rewrite: err(perr('rate_limited')) }, fallback: ok(defaultFallback('semiconductor')) });
    const r = recorded(s);
    expect(expectOk(await preparePlan(r.deps, USER, PLAN_DATE)).status).toBe('ready');
    expect(r.calls).toHaveLength((s.llm?.judged() ?? 0) + (s.llm?.rewritten() ?? 0));
    expect(r.calls).toHaveLength(2);
    expect(r.calls.map((c) => c.errorKind)).toEqual([null, 'rate_limited']);
    expect(r.calls.every((c) => c.capability === 'llm' && c.provider === 'gemini' && c.tier === 'free' && c.model === MODEL)).toBe(true);
  });

  it('(AC-T57-4) (TC-5) a failed resolve sends nothing and records nothing; a recordCall error changes neither the plan nor the model name and logs one line', async () => {
    const none = setup({ web: recordedWeb(), script: 'none', fallback: ok(defaultFallback('semiconductor')) });
    const noneRec = recorded(none);
    expectOk(await preparePlan(noneRec.deps, USER, PLAN_DATE));
    expect(noneRec.calls).toHaveLength(0);

    const good = setup({ web: recordedWeb(), script: { rewrite: err(perr('rate_limited')) }, fallback: ok(defaultFallback('semiconductor')) });
    const okRec = recorded(good);
    const reference = expectOk(await preparePlan(okRec.deps, USER, PLAN_DATE));

    const broken = setup({ web: recordedWeb(), script: { rewrite: err(perr('rate_limited')) }, fallback: ok(defaultFallback('semiconductor')) });
    const failing = recorded(broken, err({ kind: 'db_failed', message: 'insert failed' }));
    const plan = expectOk(await preparePlan(failing.deps, USER, PLAN_DATE));
    expect(plan).toEqual(reference);
    expect(failing.lines).toEqual(['plan recordCall kind=db_failed', 'plan recordCall kind=db_failed']);
  });

  it('(AC-T57-5) (TC-7) a ready plan carries the sent provider and model, TTS names stay null, and a clean run has no fallback reason', async () => {
    const s = setup({ web: recordedWeb(), fallback: ok(defaultFallback('semiconductor')) });
    expectOk(await run(s));
    const done = s.state.completed[0];
    expect(done?.meta).toEqual({ llmProvider: 'gemini', llmModel: MODEL, ttsProvider: null, ttsVoice: null });
    expect(done?.fallbackReason).toBeNull();
  });

  it('(AC-T57-5) (TC-7) nothing sent means null names; a provider error that falls back to the old article has a reason; no news at all has none', async () => {
    const notSent = setup({ web: recordedWeb(), script: 'none', fallback: ok(defaultFallback('semiconductor')) });
    expectOk(await run(notSent));
    expect(notSent.state.completed[0]?.meta).toEqual({ llmProvider: null, llmModel: null, ttsProvider: null, ttsVoice: null });
    expect(notSent.state.completed[0]?.fallbackReason?.error.kind).toBe('not_configured');

    const sentThenFailed = setup({ web: recordedWeb(), script: { rewrite: err(perr('quota_exhausted')) }, fallback: ok(defaultFallback('semiconductor')) });
    const plan = expectOk(await run(sentThenFailed));
    const done = sentThenFailed.state.completed[0];
    expect(done?.isFallbackArticle).toBe(true);
    expect(done?.meta?.llmProvider).toBe('gemini');
    expect(done?.fallbackReason).toMatchObject({ step: 'rewrite', error: { kind: 'quota_exhausted' } });
    expect(plan.status === 'ready' && plan.fallbackReason?.error.kind).toBe('quota_exhausted');
    expect(plan.status === 'ready' && plan.meta?.llmModel).toBe(MODEL);

    const noNews = setup({ fallback: ok(defaultFallback('semiconductor')) });
    expectOk(await run(noNews));
    expect(noNews.state.completed[0]?.isFallbackArticle).toBe(true);
    expect(noNews.state.completed[0]?.fallbackReason).toBeNull();
    expect(noNews.state.completed[0]?.meta).toEqual({ llmProvider: null, llmModel: null, ttsProvider: null, ttsVoice: null });
  });

  it('(AC-T57-5) (TC-7) a failed plan writes no provider_meta: fail() has no meta and nothing was recorded', async () => {
    const s = setup({ web: recordedWeb() });
    const deps = { ...s.deps, llm: err(toPlanLlmFailure('settings', { kind: 'db_failed', message: 'settings' })) };
    const r = recorded({ ...s, deps });
    expect(expectOk(await preparePlan(r.deps, USER, PLAN_DATE)).status).toBe('failed');
    expect(s.state.completed).toEqual([]);
    expect(r.calls).toEqual([]);
  });

  it('(AC-T57-3) (TC-4) an existing ready plan is returned without looking at a broken llm cell', async () => {
    const first = setup({ web: recordedWeb(), fallback: ok(defaultFallback('semiconductor')) });
    expectOk(await run(first));
    const deps = { ...first.deps, llm: err(toPlanLlmFailure('settings', { kind: 'db_failed', message: 'settings' })), tts: err<AppError>({ kind: 'db_failed', message: 'settings' }) };
    const again = expectOk(await runPrepare(deps, USER, PLAN_DATE));
    expect(again.existing).toBe(true);
    expect(again.plan.status).toBe('ready');
    expect(first.state.failed).toEqual([]);
  });
});

describe('noon list: lease, freeze, then complete (§4.14.6)', () => {
  const fallback = ok(defaultFallback('semiconductor'));
  const failureAt = (plan: Awaited<ReturnType<typeof preparePlan>>) => {
    const value = expectOk(plan);
    return value.status === 'failed' ? value.failure : null;
  };
  const frozenRow = (n: number) => ({
    plan: { status: 'failed' as const, planDate: PLAN_DATE, failure: failureSample() },
    claimedAt: new Date(NOW.getTime() - 5000).toISOString(),
    noon: { preparedAt: NOW.toISOString(), claimedAt: null, failure: null, fallbackReason: null },
    frozen: { cardIds: [cardId(n)], noonItems: [], seedRemaining: null },
  });
  function failureSample() {
    return { step: 'news' as const, error: toApiErrorBody({ kind: 'internal', message: 'm' }).error, timeout_sec: null, failed_at: NOW.toISOString() };
  }

  it('(AC-T61-8) (TC-12) an unfrozen plan claims the lease, freezes, and only then completes', async () => {
    const s = setup({ fallback, cards: [newCard(1)] });
    expect(expectOk(await run(s)).status).toBe('ready');
    expect(s.state.calls).toEqual(['claimNoonLease', 'freezeNoon', 'complete']);
    expect(s.state.noonFreezes[0]?.lease).toBe(NOW.toISOString());
    expect(s.state.noonFreezes[0]?.cardIds).toEqual([cardId(1)]);
    expect(s.state.noonClaims[0]).toEqual({ planDate: PLAN_DATE, noonClaimedAt: NOW.toISOString(), staleBefore: new Date(NOW.getTime() - 180_000).toISOString() });
  });

  it('(AC-T61-8) (TC-12) a frozen plan uses the frozen list and never claims the lease', async () => {
    const s = setup({ fallback, cards: [newCard(1)], row: frozenRow(9) });
    const plan = expectOk(await run(s));
    expect(plan.status === 'ready' ? plan.cardIds : null).toEqual([cardId(9)]);
    expect(s.state.calls).toEqual(['complete']);
    expect(s.state.noonClaims).toEqual([]);
  });

  it('(AC-T61-8) (TC-13) the lease is held by someone else → failed, step noon, plan_not_ready, retryable; no noon_failure is written', async () => {
    const s = setup({ fallback, overrides: { claimNoonLease: () => Promise.resolve(ok(null)) } });
    const failure = failureAt(await run(s));
    expect(failure?.step).toBe('noon');
    expect(failure?.error).toMatchObject({ kind: 'plan_not_ready', retryable: true });
    expect(s.state.noonFails).toEqual([]);
    expect(s.state.completed).toEqual([]);
  });

  it('(AC-T61-8) (TC-13) the freeze changes 0 rows and a re-read is still unfrozen → the same noon failure', async () => {
    const s = setup({ fallback, overrides: { freezeNoon: () => Promise.resolve(ok(false)) } });
    const failure = failureAt(await run(s));
    expect(failure?.step).toBe('noon');
    expect(failure?.error.kind).toBe('plan_not_ready');
    expect(s.state.noonFails).toEqual([]);
  });

  it('(AC-T61-8) (TC-13) the freeze changes 0 rows and the re-read is frozen → the plan uses that list', async () => {
    const holder: { state?: ReturnType<typeof setup>['state'] } = {};
    const s = setup({
      fallback,
      overrides: {
        freezeNoon: () => {
          const row = holder.state?.row;
          if (holder.state !== undefined && row !== null && row !== undefined) {
            holder.state.row = {
              plan: row.plan,
              claimedAt: row.claimedAt,
              noon: { preparedAt: NOW.toISOString(), claimedAt: null, failure: null, fallbackReason: null },
              frozen: { cardIds: [cardId(7)], noonItems: [], seedRemaining: null },
            };
          }
          return Promise.resolve(ok(false));
        },
      },
    });
    holder.state = s.state;
    const plan = expectOk(await run(s));
    expect(plan.status === 'ready' ? plan.cardIds : null).toEqual([cardId(7)]);
  });

  it('(AC-T61-8) (TC-13) reading the candidate cards fails → failed at cards, noon_failure written, lease released', async () => {
    const s = setup({ fallback, overrides: { listCardCandidates: () => Promise.resolve(err(dbFailed())) } });
    const failure = failureAt(await run(s));
    expect(failure?.step).toBe('cards');
    expect(failure?.error.kind).toBe('db_failed');
    expect(s.state.noonFails).toHaveLength(1);
    expect(s.state.noonFails[0]?.lease).toBe(NOW.toISOString());
    expect(s.state.noonFails[0]?.failure.step).toBe('cards');
  });

  it('(AC-T61-8) (TC-13) the freeze write fails → failed at save, noon_failure written', async () => {
    const s = setup({ fallback, overrides: { freezeNoon: () => Promise.resolve(err(dbFailed())) } });
    const failure = failureAt(await run(s));
    expect(failure?.step).toBe('save');
    expect(failure?.error.kind).toBe('db_failed');
    expect(s.state.noonFails).toHaveLength(1);
    expect(s.state.noonFails[0]?.failure.step).toBe('save');
  });

  const newsFails = (s: ReturnType<typeof setup>) => ({ ...s.deps, llm: err(toPlanLlmFailure('resolve', perr('paid_not_allowed'))) });

  it('(AC-T61-9) (TC-14) daily-prep freezes the list before it writes the news failure, and the failure stays the news one', async () => {
    const s = setup({ web: recordedWeb(), cards: [newCard(1)] });
    const r = expectOk(await runPrepare(newsFails(s), USER, PLAN_DATE, { noonBeforeFail: true }));
    expect(r.plan.status === 'failed' ? r.plan.failure.step : null).toBe('rewrite');
    expect(s.state.calls).toEqual(['claimNoonLease', 'freezeNoon', 'fail']);
    expect(s.state.noonFreezes[0]?.cardIds).toEqual([cardId(1)]);
  });

  it('(AC-T61-9) (TC-14) POST /plan/today style (no noonBeforeFail) never claims the noon lease on a failure', async () => {
    const s = setup({ web: recordedWeb(), cards: [newCard(1)] });
    const plan = expectOk(await preparePlan(newsFails(s), USER, PLAN_DATE));
    expect(plan.status).toBe('failed');
    expect(s.state.noonClaims).toEqual([]);
    expect(s.state.calls).toEqual(['fail']);
  });

  it('(AC-T61-9) (TC-15) daily-prep cannot get the lease → the plan failure is unchanged and no noon_failure is written', async () => {
    const s = setup({ web: recordedWeb(), overrides: { claimNoonLease: () => Promise.resolve(ok(null)) } });
    const r = expectOk(await runPrepare(newsFails(s), USER, PLAN_DATE, { noonBeforeFail: true }));
    expect(r.plan.status === 'failed' ? r.plan.failure.step : null).toBe('rewrite');
    expect(s.state.noonFails).toEqual([]);
  });

  it('(AC-T61-9) (TC-15) daily-prep gets the lease but the freeze fails → the plan failure is unchanged and noon_failure is written', async () => {
    const s = setup({ web: recordedWeb(), overrides: { freezeNoon: () => Promise.resolve(err(dbFailed())) } });
    const r = expectOk(await runPrepare(newsFails(s), USER, PLAN_DATE, { noonBeforeFail: true }));
    expect(r.plan.status === 'failed' ? r.plan.failure.step : null).toBe('rewrite');
    expect(s.state.noonFails).toHaveLength(1);
    expect(s.state.noonFails[0]?.failure.step).toBe('save');
  });

  it('(AC-T61-12) (TC-20) the plan path with nothing for the LLM to do writes a null reason; the daily-prep path writes the reason of its no-LLM cause', async () => {
    const plan = setup({ fallback });
    expectOk(await run(plan));
    expect(plan.state.noonFreezes.map((f) => f.reason)).toEqual([null]);
    const prep = setup({ web: recordedWeb(), cards: [newCard(1)] });
    expectOk(await runPrepare(newsFails(prep), USER, PLAN_DATE, { noonBeforeFail: true }));
    expect(prep.state.noonFreezes.map((f) => f.reason)).toEqual(['no_consent']);
    const done = plan.state.row?.plan;
    expect(done?.status === 'ready' ? done.noonFallbackReason : 'x').toBeNull();
  });
});

describe('T-025b: seeds only under the lease, the failing stage, category_skipped (§4.14.6, §11.2)', () => {
  const fallback = ok(defaultFallback('semiconductor'));

  it('(AC-T25-20) (TC-52) a plan path that cannot get the noon lease never converts a seed: topUpSeedCards 0 times, the plan fails at noon', async () => {
    const s = setup({ fallback, seeds: [{ chunk: 'Seed one', batch: 1 }], overrides: { claimNoonLease: () => Promise.resolve(ok(null)) } });
    const plan = expectOk(await run(s));
    expect(plan.status === 'failed' ? plan.failure.step : null).toBe('noon');
    expect(s.state.topUps).toEqual([]);
    expect(s.state.converted).toEqual([]);
  });

  it('(AC-T25-41) (TC-57) PlanDeps.llm carries the stage next to the AppError, and the failed plan keeps the T-055 kind and step', async () => {
    const stages = makeTestPlanDeps().llm;
    expect(!stages.ok && stages.error.stage).toBe('resolve');
    expect(!stages.ok && stages.error.error.kind).toBe('not_configured');
    const cases: readonly [AppError, string, string][] = [
      [perr('paid_not_allowed'), 'rewrite', 'paid_not_allowed'],
      [{ kind: 'db_failed', message: 'x' }, 'internal', 'db_failed'],
      [{ kind: 'internal', message: 'x' }, 'internal', 'internal'],
    ];
    for (const [error, step, kind] of cases) {
      const s = setup({ web: recordedWeb(), fallback });
      const plan = expectOk(await run({ ...s, deps: { ...s.deps, llm: err(toPlanLlmFailure(kind === 'db_failed' ? 'settings' : 'resolve', error)) } }));
      expect(plan.status === 'failed' ? plan.failure.step : null).toBe(step);
      expect(plan.status === 'failed' ? plan.failure.error.kind : null).toBe(kind);
    }
  });

  it('(AC-T25-33) (TC-47) a provider error that sends the plan back to an older article keeps only the categories that really had no news', async () => {
    const semiconductorFeeds = new Set<string>([FEEDS.semiEngineering.url, FEEDS.eeNews.url, FEEDS.semiDigest.url]);
    const routes = Object.fromEntries(Object.entries(recordedWeb()).filter(([url]) => !semiconductorFeeds.has(url)));
    const s = setup({ web: routes, script: { rewrite: err(perr('rate_limited')) }, fallback });
    expect(expectOk(await run(s)).status).toBe('ready');
    const done = s.state.completed[0];
    expect(done?.isFallbackArticle).toBe(true);
    expect(done?.categorySkipped).toEqual(['semiconductor']); // ai was found but its rewrite failed; software was never tried
    const none = setup({ fallback });
    expectOk(await run(none));
    expect(none.state.completed[0]?.categorySkipped).toEqual(['semiconductor', 'ai', 'software']); // the existing TC-11 case is unchanged
  });
});

describe('T-025b: pre-generated shadowing TTS (§4.12.1, §4.19, §4.13.4)', () => {
  const SENTENCES = [
    'The chip maker said demand for its newest packaging line keeps growing.',
    'Engineers moved the test flow to a cheaper tool before the quarter ended.',
    'Several vendors now share the same open interface for memory modules.',
    'A small team rewrote the scheduler and cut the idle time by half.',
    'Analysts expect the supply of advanced wafers to stay tight this year.',
  ];
  const VOICE = TtsSettingsSchema.parse({ voice: 'azure:en-US-AndrewNeural' }).voice; // not the default voice
  const article = { ...defaultFallback('semiconductor'), sentences: SENTENCES };

  function ttsSetup(over: { readonly failText?: string; readonly cachedTexts?: readonly string[]; readonly uploadFails?: boolean } = {}) {
    const s = setup({ fallback: ok(article) });
    const synthesized: string[] = [];
    const uploaded: string[] = [];
    const found: string[] = [];
    const records: ProviderCallRecord[] = [];
    const cached = new Set<string>();
    const provider: TtsProvider = {
      id: 'azure-speech',
      capability: 'tts',
      tier: 'free',
      displayName: 'Fake TTS',
      synthesize: (text, voice) => {
        synthesized.push(`${voice}|${text}`);
        return Promise.resolve(
          text === over.failText
            ? err(perr('timeout'))
            : ok({ audio: new Uint8Array([1, 2, 3]), mime: 'audio/mpeg' as const, durationMs: 1000 }),
        );
      },
    };
    const store = makeTestTtsStore({
      find: (path) => {
        found.push(path);
        return Promise.resolve(ok(cached.has(path) ? { bytes: 100 } : null));
      },
      upload: (path) => {
        uploaded.push(path);
        return Promise.resolve(over.uploadFails === true ? err({ kind: 'storage_failed', op: 'upload', message: 'x' }) : ok(null));
      },
    });
    const deps = {
      ...s.deps,
      tts: ok(provider),
      ttsVoice: VOICE,
      ttsStore: store,
      recordCall: (r: ProviderCallRecord) => {
        records.push(r);
        return Promise.resolve(ok(null));
      },
    };
    return { s, deps, synthesized, uploaded, found, records, cached, VOICE, markCached: async (texts: readonly string[]) => {
      for (const t of texts) cached.add(await ttsObjectPath(USER, VOICE, normalizeTtsText(t)));
    } };
  }

  it('(AC-T25-26) (TC-40) two cached, two synthesized and one timed-out sentence: four tts_path values, three synthesize calls, two uploads, three recordCall rows, paths use pick.tts.voice, meta names the sent pair, plan ready', async () => {
    const t = ttsSetup({ failText: SENTENCES[4] ?? '' });
    await t.markCached([SENTENCES[0] ?? '', SENTENCES[1] ?? '']);
    const plan = expectOk(await preparePlan(t.deps, USER, PLAN_DATE));
    expect(plan.status).toBe('ready');
    const done = t.s.state.completed[0];
    const paths = done?.shadowItems.map((i) => i.tts_path) ?? [];
    expect(paths.filter((p) => p !== null)).toHaveLength(4);
    expect(done?.shadowItems.map((i) => i.tts_path === null)).toEqual([false, false, false, false, true]);
    for (const item of done?.shadowItems ?? []) {
      if (item.tts_path !== null) expect(item.tts_path).toBe(await ttsObjectPath(USER, VOICE, normalizeTtsText(item.text)));
    }
    expect(t.synthesized).toHaveLength(3);
    expect(t.synthesized.every((line) => line.startsWith(`${VOICE}|`))).toBe(true);
    expect(t.uploaded).toHaveLength(2);
    expect(t.records.filter((r) => r.capability === 'tts')).toHaveLength(3); // cache hits are not recorded
    expect(t.records.filter((r) => r.capability === 'tts').map((r) => r.errorKind)).toEqual([null, null, 'timeout']);
    expect(done?.meta).toMatchObject({ ttsProvider: 'azure-speech', ttsVoice: VOICE });
  });

  it('(AC-T64-7) (TC-7) a damaged main path: repair copy when present or inserted, null when synthesis or upload fails, never the damaged main path; healthy main is kept; only real synthesis is recorded', async () => {
    const t = ttsSetup({ failText: SENTENCES[2] ?? '' });
    const mainOf = (text: string) => ttsObjectPath(USER, VOICE, normalizeTtsText(text));
    const [m0, m1, m2, m3, m4] = await Promise.all(SENTENCES.map(mainOf));
    const sizes = new Map<string, number>([
      [m0 ?? '', 0], [ttsRepairPath(StoragePathSchema.parse(m0)), 30_000], // 副本存在且不損壞
      [m1 ?? '', 1], // 副本不存在，可合成
      [m2 ?? '', 0], // 合成失敗
      [m3 ?? '', 2], // 上傳失敗
      [m4 ?? '', 30_000], // 主路徑正常
    ]);
    const failUpload = ttsRepairPath(StoragePathSchema.parse(m3));
    const written: string[] = [];
    const store = makeTestTtsStore({
      find: (p) => Promise.resolve(ok(sizes.has(p) ? { bytes: sizes.get(p) ?? 0 } : null)),
      upload: (p) => {
        written.push(p);
        return Promise.resolve(p === failUpload ? err({ kind: 'storage_failed', op: 'upload', message: 'x' }) : ok(null));
      },
    });
    expectOk(await preparePlan({ ...t.deps, ttsStore: store }, USER, PLAN_DATE));
    const items = t.s.state.completed[0]?.shadowItems ?? [];
    const pathOf = (text: string) => items.find((i) => i.text === text)?.tts_path;
    const expected = [
      ttsRepairPath(StoragePathSchema.parse(m0)),
      ttsRepairPath(StoragePathSchema.parse(m1)),
      null,
      null,
      m4,
    ];
    expect(SENTENCES.map(pathOf)).toEqual(expected);
    expect(items.every((i) => ![m0, m1, m2, m3].some((m) => m === i.tts_path))).toBe(true);
    expect(written.every((p) => p.endsWith('.r1.mp3'))).toBe(true);
    expect(t.synthesized).toHaveLength(3); // sentences 1, 2, 3 only
    expect(t.records.filter((r) => r.capability === 'tts')).toHaveLength(3);
  });

  it('(AC-T67-6) (TC-7) Gemini WAV objects are downloaded and parsed: healthy is kept, damaged goes to .r1.wav, a download failure is null; the damaged .wav is never written', async () => {
    const GEMINI_VOICE = 'gemini:Kore' as const;
    const t = ttsSetup();
    const mainOf = (text: string) => ttsObjectPath(USER, GEMINI_VOICE, normalizeTtsText(text));
    const [m0, m1, m2, m3] = await Promise.all(SENTENCES.map(mainOf));
    const repair1 = ttsRepairPath(StoragePathSchema.parse(m1));
    const objects = new Map<string, Uint8Array>([
      [m0 ?? '', makeWav()], // 正常：直接用
      [m1 ?? '', new Uint8Array(0)], // 0 位元組：副本不存在 → 合成並寫副本
      [m2 ?? '', makeWav({ bits: 8 })], // 內容不合格：副本也不存在 → 合成並寫副本
      [m3 ?? '', makeWav()], // 下載失敗 → null，不合成
    ]);
    const written: string[] = [];
    const store = makeTestTtsStore({
      find: (p) => Promise.resolve(ok(objects.has(p) ? { bytes: objects.get(p)?.length ?? 0 } : null)),
      download: (p) =>
        p === m3 ? Promise.resolve(err({ kind: 'storage_failed', op: 'download', message: 'x' })) : Promise.resolve(ok(objects.get(p) ?? new Uint8Array(0))),
      upload: (p, audio) => {
        written.push(p);
        objects.set(p, audio);
        return Promise.resolve(ok(null));
      },
    });
    const wavProvider: TtsProvider = {
      id: 'gemini',
      capability: 'tts',
      tier: 'free',
      displayName: 'Fake',
      synthesize: () => Promise.resolve(ok({ audio: makeWav(), mime: 'audio/wav' as const, durationMs: 100 })),
    };
    expectOk(await preparePlan({ ...t.deps, tts: ok(wavProvider), ttsVoice: GEMINI_VOICE, ttsStore: store }, USER, PLAN_DATE));
    const items = t.s.state.completed[0]?.shadowItems ?? [];
    const pathOf = (text: string) => items.find((i) => i.text === text)?.tts_path;
    expect(SENTENCES.slice(0, 4).map(pathOf)).toEqual([m0, repair1, ttsRepairPath(StoragePathSchema.parse(m2)), null]);
    // 損壞的主路徑絕不寫；只有副本（與第 5 句原本不存在的主路徑）會被寫入。
    expect(written).toContain(repair1);
    expect(written).not.toContain(m1);
    expect(written).not.toContain(m2);
    expect(written.filter((p) => p.endsWith('.wav') && !p.endsWith('.r1.wav'))).toEqual([await mainOf(SENTENCES[4] ?? '')]);
  });

  it('(AC-T25-45) (TC-73) the pre-generation timeout constant is 8000 ms (M30)', () => {
    expect(PREGENERATE_TTS_TIMEOUT_MS).toBe(8000);
  });

  it('(AC-T25-26) (TC-40) everything cached: no synthesize, no provider_call, tts names are null; a failing upload leaves only that tts_path null', async () => {
    const all = ttsSetup();
    await all.markCached(SENTENCES);
    expect(expectOk(await preparePlan(all.deps, USER, PLAN_DATE)).status).toBe('ready');
    expect(all.synthesized).toEqual([]);
    expect(all.records.filter((r) => r.capability === 'tts')).toEqual([]);
    expect(all.s.state.completed[0]?.meta).toMatchObject({ ttsProvider: null, ttsVoice: null });
    expect(all.s.state.completed[0]?.shadowItems.every((i) => i.tts_path !== null)).toBe(true);

    const broken = ttsSetup({ uploadFails: true });
    expect(expectOk(await preparePlan(broken.deps, USER, PLAN_DATE)).status).toBe('ready');
    expect(broken.s.state.completed[0]?.shadowItems.every((i) => i.tts_path === null)).toBe(true);
    expect(broken.synthesized).toHaveLength(5); // no retry
  });

  it('(AC-T25-26) (TC-40) a tts cell that holds an error skips the whole pre-generation and the plan is still ready', async () => {
    const t = ttsSetup();
    const plan = expectOk(await preparePlan({ ...t.deps, tts: err(perr('not_configured')) }, USER, PLAN_DATE));
    expect(plan.status).toBe('ready');
    expect(t.found).toEqual([]);
    expect(t.synthesized).toEqual([]);
    expect(t.s.state.completed[0]?.shadowItems.every((i) => i.tts_path === null)).toBe(true);
    expect(t.s.state.completed[0]?.meta).toMatchObject({ ttsProvider: null, ttsVoice: null });
  });
});

describe('T-025b: both entries and the retry path use the two shared functions (§4.14.6)', () => {
  it('(AC-T25-38) (TC-54) toPlanLlmFailure marks the stage and noonFallbackFromLlmFailure classifies it; settings beats usage, which beats resolve', () => {
    const failure = toPlanLlmFailure('settings', { kind: 'db_failed', message: 'x' });
    expect(failure).toEqual({ error: { kind: 'db_failed', message: 'x' }, stage: 'settings' });
    expect(noonFallbackFromLlmFailure(failure)).toBe('settings_read_failed');
    expect(noonFallbackFromLlmFailure(toPlanLlmFailure('usage', { kind: 'db_failed', message: 'x' }))).toBe('usage_read_failed');
    expect(noonFallbackFromLlmFailure(toPlanLlmFailure('resolve', perr('paid_not_allowed')))).toBe('no_consent');
    expect(noonFallbackFromLlmFailure(toPlanLlmFailure('resolve', perr('not_configured')))).toBe('resolve_failed');
  });
});
