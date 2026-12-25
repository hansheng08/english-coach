import {
  ApiErrorBodySchema,
  DailyPlanSchema,
  err,
  NtdSchema,
  ok,
  PlanDateSchema,
  QuestionIdSchema,
  TtsSettingsSchema,
  type AppError,
  type LlmProvider,
  type LlmRequest,
  type ProviderError,
  type Result,
} from '@english-coach/contracts';
import { expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import { requireUser, type TokenClaims } from '../_shared/db/auth.ts';
import { noonFallbackFromLlmFailure } from '../_shared/plan/prepare.ts';
import { makeTestSettingsStore } from '../_shared/db/test/fakes.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import { defaultFallback, memStore, type MemOptions } from '../_shared/plan/test/mem-store.ts';
import { createRegistry, type Registry } from '../_shared/providers/registry.ts';
import { JUDGE_PROMPT } from '../_shared/news/rewrite.ts';
import { FEEDS, FIXTURE_NOW, fakeFetch, recordedWeb } from '../_shared/news/test/fixtures.ts';
import { goodRaw } from '../_shared/news/test/rewrite-samples.ts';
import type { NewsSource } from '../_shared/news/types.ts';
import { resolveProviders } from './plan.ts';
import { createRouter, ROUTES } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

// vite 的 import.meta.glob（不安裝 vite 型別；只宣告用到的簽名）。
declare global {
  interface ImportMeta {
    glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

const rawPlan = import.meta.glob('./plan.ts', { query: '?raw', import: 'default', eager: true })['./plan.ts'];
const planSource = typeof rawPlan === 'string' ? rawPlan : '';

const GOOD: TokenClaims = { role: 'authenticated', sub: '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c', is_anonymous: false };
const NOW = new Date('2026-11-27T04:00:00Z'); // Taipei 2026-11-27 12:00
const bearer = { Authorization: 'Bearer a.b.c' };

const fakeLlm: LlmProvider = {
  id: 'gemini',
  capability: 'llm',
  tier: 'free',
  displayName: 'Fake',
  generate: () => Promise.resolve(err({ kind: 'unavailable', provider: 'gemini', capability: 'llm', message: 'fake' })),
  stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
};

const sources: readonly NewsSource[] = (['ai', 'software', 'semiconductor'] as const).map((category) => ({
  id: `src-${category}`,
  name: category,
  feedUrl: `https://news.example.invalid/${category}/feed/`,
  category,
  priority: 1,
  fetchMode: 'rss_full',
  includeUrlPattern: null,
  enabled: true,
}));

function setup(opts: MemOptions = {}) {
  const { store, state } = memStore({ sources, ...opts });
  const fetchCalls: string[] = [];
  const planStoreCalls: string[] = [];
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(
        makeTestRouteDeps({
          now: () => NOW,
          planStore: (ctx) => {
            planStoreCalls.push(ctx.userId);
            return store;
          },
          providers: createRegistry({ providers: [fakeLlm], env: () => undefined }),
          fetch: (url) => {
            fetchCalls.push(url);
            return Promise.resolve(new Response('', { status: 404 }));
          },
        }),
      ),
    }),
  );
  return { handle, state, fetchCalls, planStoreCalls };
}

const post = (headers: Record<string, string> = bearer): Request => new Request('http://localhost/api/plan/today', { method: 'POST', headers });

describe('POST /plan/today (ARCHITECTURE §5.1, §11.2 v1.12)', () => {
  it('(AC-T25-12) (TC-20) is a route; a missing token is 401 and the store is never built', async () => {
    expect(Object.keys(ROUTES)).toContain('POST /plan/today');
    const s = setup();
    const res = await s.handle(post({}));
    expect(res.status).toBe(401);
    expect(ApiErrorBodySchema.parse(await res.json()).error.kind).toBe('unauthenticated');
    expect(s.planStoreCalls).toEqual([]);
  });

  it('(AC-T25-12) (TC-20) ready is 200 with a body that passes DailyPlanSchema; the store is built for the signed-in user', async () => {
    const s = setup({ fallback: ok(defaultFallback('semiconductor')) });
    const res = await s.handle(post());
    expect(res.status).toBe(200);
    const body = DailyPlanSchema.parse(await res.json());
    expect(body.status).toBe('ready');
    expect(body.planDate).toBe('2026-11-27');
    expect(s.planStoreCalls).toEqual([GOOD.sub]);
  });

  it('(AC-T25-12) (TC-20) a plan somebody else is preparing is 200 pending', async () => {
    const claimedAt = new Date(NOW.getTime() - 1000).toISOString();
    const s = setup({ row: { plan: { status: 'pending', planDate: PlanDateSchema.parse('2026-11-27') }, claimedAt } });
    const res = await s.handle(post());
    expect(res.status).toBe(200);
    expect(DailyPlanSchema.parse(await res.json()).status).toBe('pending');
  });

  it('(AC-T25-12) (TC-20) three empty categories and no older article is 200 failed with step news / news_unavailable (no 503, no plan_not_ready)', async () => {
    const s = setup({ fallback: ok(null) });
    const res = await s.handle(post());
    expect(res.status).toBe(200);
    const body = DailyPlanSchema.parse(await res.json());
    expect(body.status).toBe('failed');
    if (body.status === 'failed') {
      expect(body.failure.step).toBe('news');
      expect(body.failure.error.kind).toBe('news_unavailable');
    }
    expect(s.state.failed[0]?.failure.error.kind).toBe('news_unavailable');
  });

  it('(AC-T25-12) (TC-20) a second call returns the same plan and fetches no news again', async () => {
    const s = setup({ fallback: ok(defaultFallback('semiconductor')) });
    const first = await (await s.handle(post())).text();
    const callsAfterFirst = s.fetchCalls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);
    const second = await (await s.handle(post())).text();
    expect(second).toBe(first);
    expect(s.fetchCalls.length).toBe(callsAfterFirst);
    expect(s.state.completed).toHaveLength(1);
  });

  it('(AC-T60-5) (TC-9) a ready plan returns tonightQuestion.citedExperience as the store has it (resume string, bank null)', async () => {
    const s = setup({ fallback: ok(defaultFallback('semiconductor')) });
    const base = DailyPlanSchema.parse(await (await s.handle(post())).json());
    expect(base.status).toBe('ready');
    const claimedAt = s.state.row?.claimedAt ?? '';
    const qid = QuestionIdSchema.parse('00000000-0000-4000-8000-0000000000c1');
    for (const cited of ['Led the Acme migration', null]) {
      s.state.row = {
        plan: DailyPlanSchema.parse({ ...base, tonightQuestion: { id: qid, text: 'Tell me.', category: 'behavioral', citedExperience: cited } }),
        claimedAt,
      };
      const body = DailyPlanSchema.parse(await (await s.handle(post())).json());
      expect(body.status === 'ready' ? body.tonightQuestion?.citedExperience : undefined).toBe(cited);
    }
  });

  it('(AC-T25-12) a store error before any plan row exists is the error status (db_failed 500)', async () => {
    const s = setup({ overrides: { insertPending: () => Promise.resolve(err({ kind: 'db_failed', message: 'insert failed' })) } });
    const res = await s.handle(post());
    expect(res.status).toBe(500);
    expect(ApiErrorBodySchema.parse(await res.json()).error.kind).toBe('db_failed');
  });
});

/** T-055：/plan/today 讀使用者自己的供應商與模型（設定用可變的假 store；新聞用錄好的網頁）。 */
describe('POST /plan/today reads the user provider settings (T-055)', () => {
  const feedSource = (id: string, category: NewsSource['category'], feedUrl: string): NewsSource => ({
    id,
    name: id,
    feedUrl,
    category,
    priority: 1,
    fetchMode: 'rss_full',
    includeUrlPattern: null,
    enabled: true,
  });
  const realSources: readonly NewsSource[] = [
    feedSource('tns-ai', 'ai', FEEDS.tnsAi.url),
    feedSource('sdtimes', 'software', FEEDS.sdTimes.url),
    feedSource('semieng', 'semiconductor', FEEDS.semiEngineering.url),
  ];
  const DB_FAILED: AppError = { kind: 'db_failed', message: 'select profile settings failed' };

  type Read = ReturnType<SettingsStore['read']>;
  const settingsOf = (settings: unknown): Read => Promise.resolve(ok({ settings, slotStart: {} }));
  const consent = { paid_consent_at: '2026-11-01T00:00:00Z' } as const;

  function recordingLlm(id: 'gemini' | 'gemini-paid', tier: 'free' | 'paid') {
    const models: string[] = [];
    const llm: LlmProvider = {
      id,
      capability: 'llm',
      tier,
      displayName: 'Fake',
      generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
        models.push(req.model);
        const raw = req.system === JUDGE_PROMPT ? { category_match: true } : goodRaw();
        const parsed = req.schema.safeParse(raw);
        return Promise.resolve(
          parsed.success ? ok(parsed.data) : err({ kind: 'invalid_response', provider: id, capability: 'llm', message: 'fake' }),
        );
      },
      stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
    };
    return { llm, models };
  }

  function harness(opts: { read: () => Read; usage?: number; fallback?: boolean }) {
    const free = recordingLlm('gemini', 'free');
    const paid = recordingLlm('gemini-paid', 'paid');
    const providers = createRegistry({
      providers: [free.llm, paid.llm],
      env: (name) => (name === 'GEMINI_PAID_API_KEY' ? 'k-123' : undefined),
    });
    const resolve = vi.spyOn(providers, 'resolve');
    const read = vi.fn(opts.read);
    const current: { mem: ReturnType<typeof memStore> } = { mem: freshMem() };
    function freshMem() {
      const m = memStore({
        sources: realSources,
        ...(opts.fallback === true ? { fallback: ok(defaultFallback('semiconductor')) } : {}),
      });
      const failOnce = m.store.fail;
      const store = {
        ...m.store,
        // 讓 failed 真的留在假 store 裡，才測得到下一次重新認領。
        fail: (input: Parameters<typeof failOnce>[0]) => {
          m.state.row = { plan: { status: 'failed', planDate: input.planDate, failure: input.failure }, claimedAt: input.claimedAt };
          return failOnce(input);
        },
      };
      return { store, state: m.state };
    }
    const handle = createRouter(
      makeTestRouterDeps({
        auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
        routeDeps: ok(
          makeTestRouteDeps({
            now: () => FIXTURE_NOW,
            planStore: () => current.mem.store,
            providers,
            settingsStore: () =>
              makeTestSettingsStore({ read, paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(opts.usage ?? 0))) }),
            fetch: fakeFetch(recordedWeb()).fetch,
          }),
        ),
      }),
    );
    return { handle, free, paid, resolve, read, current, fresh: () => (current.mem = freshMem()) };
  }

  const planOf = async (res: Response) => DailyPlanSchema.parse(await res.json());

  it('(AC-T55-2) (AC-T70-1) (TC-3) (TC-10) the LLM request uses settings.llm.model and resolve gets the user settings', async () => {
    const h = harness({ read: () => settingsOf({ llm: { model: 'gemini-3.8-flash' } }) });
    const res = await h.handle(post());
    expect(res.status).toBe(200);
    expect((await planOf(res)).status).toBe('ready');
    expect(h.free.models.length).toBeGreaterThan(0);
    // T-070 (AC-T70-1): the news judge is pinned to flash-lite; every other request uses settings.llm.model.
    expect(new Set(h.free.models)).toEqual(new Set(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    expect(h.free.models).toContain('gemini-3.8-flash');
    expect(h.resolve.mock.calls[0]?.[1].llm.model).toBe('gemini-3.8-flash');
  });

  it('(AC-T55-2) (TC-4) a settings change between two requests is used by the second one; settings are read once per request', async () => {
    let model = 'gemini-3.5-flash-lite';
    const h = harness({ read: () => settingsOf({ llm: { model } }) });
    await h.handle(post());
    const first = new Set(h.free.models);
    h.free.models.length = 0;
    model = 'gemini-3.8-flash';
    h.fresh();
    await h.handle(post());
    expect([...first]).toEqual(['gemini-3.5-flash-lite']);
    expect(new Set(h.free.models)).toEqual(new Set(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    expect(h.free.models).toContain('gemini-3.8-flash');
    expect(h.read).toHaveBeenCalledTimes(2);
  });

  it('(AC-T55-3) (TC-5) a paid LLM without consent or at the cap is a 200 failed/rewrite/paid_not_allowed with no LLM call and no old article; with consent and room it is used', async () => {
    const cases = [
      { settings: { llm: { provider: 'gemini-paid' } }, usage: 0, reason: 'no_consent' },
      { settings: { llm: { provider: 'gemini-paid' }, ...consent, monthly_paid_cap_ntd: 300 }, usage: 300, reason: 'monthly_cap_reached' },
    ];
    for (const c of cases) {
      const h = harness({ read: () => settingsOf(c.settings), usage: c.usage, fallback: true });
      const res = await h.handle(post());
      expect(res.status).toBe(200);
      const body = await planOf(res);
      expect(body.status).toBe('failed');
      if (body.status === 'failed') {
        expect(body.failure.step).toBe('rewrite');
        expect(body.failure.error).toMatchObject({ kind: 'paid_not_allowed', reason: c.reason });
      }
      expect(h.free.models).toEqual([]);
      expect(h.paid.models).toEqual([]);
      expect(h.current.mem.state.fallbackAsked).toEqual([]);
    }
    const ok3 = harness({
      read: () => settingsOf({ llm: { provider: 'gemini-paid' }, ...consent, monthly_paid_cap_ntd: 300 }),
      usage: 120,
    });
    const res = await ok3.handle(post());
    expect(res.status).toBe(200);
    expect((await planOf(res)).status).toBe('ready');
    expect(ok3.paid.models.length).toBeGreaterThan(0);
    expect(ok3.free.models).toEqual([]);
  });

  it('(AC-T55-3) (TC-6) unreadable or invalid settings are a 200 failed/internal with the same error, no resolve, no LLM; the next call reclaims at once', async () => {
    const unreadable = harness({ read: () => Promise.resolve(err(DB_FAILED)) });
    const first = await unreadable.handle(post());
    expect(first.status).toBe(200);
    const body = await planOf(first);
    expect(body.status === 'failed' && body.failure.step).toBe('internal');
    expect(body.status === 'failed' && body.failure.error.kind).toBe('db_failed');
    const second = await unreadable.handle(post());
    expect(second.status).toBe(200);
    const again = await planOf(second);
    expect(again.status === 'failed' && again.failure.error.kind).toBe('db_failed');
    expect(unreadable.current.mem.state.reclaimed).toHaveLength(1);
    expect(unreadable.resolve).not.toHaveBeenCalled();
    expect(unreadable.free.models).toEqual([]);

    const invalid = harness({ read: () => settingsOf({ llm: { provider: 'groq' } }) });
    const res = await invalid.handle(post());
    expect(res.status).toBe(200);
    const bad = await planOf(res);
    expect(bad.status === 'failed' && bad.failure.step).toBe('internal');
    expect(bad.status === 'failed' && bad.failure.error.kind).toBe('internal');
    expect(invalid.resolve).not.toHaveBeenCalled();
    expect(invalid.free.models).toEqual([]);
  });

  it('(AC-T55-3) (TC-13) a claimed plan with an unconsented paid LLM is 200 (not 403), even with an unread old article in the store', async () => {
    const h = harness({ read: () => settingsOf({ llm: { provider: 'gemini-paid' } }), fallback: true });
    const res = await h.handle(post());
    expect(res.status).not.toBe(403);
    expect(res.status).toBe(200);
    const body = await planOf(res);
    expect(body.status === 'failed' && body.failure.error).toMatchObject({ kind: 'paid_not_allowed', reason: 'no_consent' });
    expect(body.status === 'failed' && body.failure.step).toBe('rewrite');
  });

  it('(AC-T55-8) (TC-12) a ready plan is returned as is after the user switches to an unconsented paid LLM', async () => {
    let settings: unknown = {};
    const h = harness({ read: () => settingsOf(settings) });
    const first = await (await h.handle(post())).text();
    expect(DailyPlanSchema.parse(JSON.parse(first)).status).toBe('ready');
    const llmCalls = h.free.models.length;
    const asked = h.current.mem.state.fallbackAsked.length;
    settings = { llm: { provider: 'gemini-paid' } };
    const second = await h.handle(post());
    expect(second.status).toBe(200);
    expect(await second.text()).toBe(first);
    expect(h.free.models.length).toBe(llmCalls);
    expect(h.paid.models).toEqual([]);
    expect(h.current.mem.state.failed).toEqual([]);
    expect(h.current.mem.state.completed).toHaveLength(1);
    expect(h.current.mem.state.fallbackAsked).toHaveLength(asked);
  });

  it('(AC-T55-8) (TC-15) a ready plan is returned as is after the settings become unreadable', async () => {
    let broken = false;
    const h = harness({ read: () => (broken ? Promise.resolve(err(DB_FAILED)) : settingsOf({})) });
    const first = await (await h.handle(post())).text();
    expect(DailyPlanSchema.parse(JSON.parse(first)).status).toBe('ready');
    const llmCalls = h.free.models.length;
    broken = true;
    const second = await h.handle(post());
    expect(second.status).toBe(200);
    expect(await second.text()).toBe(first);
    expect(h.free.models.length).toBe(llmCalls);
    expect(h.current.mem.state.failed).toEqual([]);
    expect(h.current.mem.state.completed).toHaveLength(1);
  });
});

describe('resolveProviders marks the failing stage (T-025b, ARCHITECTURE §4.14.6)', () => {
  const dbFailure = { kind: 'db_failed', message: 'x' } as const;
  const deps = (settings: Partial<SettingsStore>) => ({
    now: () => NOW,
    settingsStore: () => makeTestSettingsStore(settings),
    providers: createRegistry({ providers: [fakeLlm], env: () => undefined }),
  });
  const ctx = async () => {
    const r = await requireUser(new Request('http://localhost/api/x', { headers: bearer }), {
      verifyToken: () => Promise.resolve(ok(GOOD)),
    });
    return expectOk(r);
  };

  it('(AC-T25-38) (TC-54) a settings read failure is stage settings, a usage failure is stage usage, a resolve failure is stage resolve; the same function serves /plan/today and the retry path', async () => {
    const c = await ctx();
    const settings = await resolveProviders(c, deps({ read: () => Promise.resolve(err(dbFailure)) }));
    expect(!settings.llm.ok && settings.llm.error.stage).toBe('settings');
    expect(!settings.llm.ok && noonFallbackFromLlmFailure(settings.llm.error)).toBe('settings_read_failed');
    const usage = await resolveProviders(c, deps({ paidUsageThisMonthNtd: () => Promise.resolve(err(dbFailure)) }));
    expect(!usage.llm.ok && usage.llm.error.stage).toBe('usage');
    expect(!usage.llm.ok && noonFallbackFromLlmFailure(usage.llm.error)).toBe('usage_read_failed');
    const unresolved = await resolveProviders(c, { ...deps({}), providers: createRegistry({ providers: [], env: () => undefined }) });
    expect(!unresolved.llm.ok && unresolved.llm.error.stage).toBe('resolve');
    expect(!unresolved.llm.ok && noonFallbackFromLlmFailure(unresolved.llm.error)).toBe('resolve_failed');
    const good = await resolveProviders(c, deps({}));
    expect(good.llm.ok).toBe(true);
    expect(good.ttsVoice).toBe(TtsSettingsSchema.parse({}).voice);
  });

  it('(AC-T25-29) (TC-43) resolve gets the parsed pick snapshot and the usage function result, not DEFAULT_SETTINGS and not a literal 0', async () => {
    const seen: { readonly capability: string; readonly pick: unknown; readonly used: unknown }[] = [];
    const real = createRegistry({ providers: [fakeLlm], env: () => undefined });
    const providers: Registry = {
      ...real,
      resolve: (capability, pick, used) => {
        seen.push({ capability, pick, used });
        return real.resolve(capability, pick, used);
      },
    };
    const r = await resolveProviders(await ctx(), {
      now: () => NOW,
      providers,
      settingsStore: () =>
        makeTestSettingsStore({
          read: () => Promise.resolve(ok({ settings: { tts: { voice: 'azure:en-US-AndrewNeural' } }, slotStart: {} })),
          paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(42))),
        }),
    });
    expect(seen.map((s) => s.capability)).toEqual(['llm', 'tts']);
    expect(seen.every((s) => s.used === 42)).toBe(true);
    expect(seen[0]?.pick).toBe(seen[1]?.pick); // one snapshot for both
    expect(seen[0]?.pick).toMatchObject({ tts: { voice: 'azure:en-US-AndrewNeural' } });
    expect(r.ttsVoice).toBe('azure:en-US-AndrewNeural'); // the voice comes from the same snapshot
  });
});

describe('POST /plan/today usage wiring (AC-T20-6)', () => {
  const planOf = async (res: Response) => DailyPlanSchema.parse(await res.json());
  const wired = (paidUsage: () => ReturnType<SettingsStore['paidUsageThisMonthNtd']>) => {
    const { store } = memStore({ sources, fallback: ok(defaultFallback('semiconductor')) });
    const providers = createRegistry({ providers: [fakeLlm], env: () => undefined });
    const resolve = vi.spyOn(providers, 'resolve');
    const handle = createRouter(
      makeTestRouterDeps({
        auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
        routeDeps: ok(
          makeTestRouteDeps({
            now: () => NOW,
            planStore: () => store,
            providers,
            settingsStore: () => makeTestSettingsStore({ paidUsageThisMonthNtd: paidUsage }),
            fetch: () => Promise.resolve(new Response('', { status: 404 })),
          }),
        ),
      }),
    );
    return { handle, resolve };
  };

  it('(AC-T20-6) (TC-10) passes the monthly paid usage (120) to resolve as the third argument', async () => {
    const w = wired(() => Promise.resolve(ok(NtdSchema.parse(120))));
    await w.handle(post());
    // T-057：同一份 pick 與同一個用量 resolve llm 與 tts 兩次。
    expect(w.resolve).toHaveBeenCalledTimes(2);
    expect(w.resolve.mock.calls[0]?.[0]).toBe('llm');
    expect(w.resolve.mock.calls[0]?.[2]).toBe(120);
    expect(w.resolve.mock.calls[1]?.[0]).toBe('tts');
    expect(w.resolve.mock.calls[1]?.[2]).toBe(120);
    expect(w.resolve.mock.calls[1]?.[1]).toBe(w.resolve.mock.calls[0]?.[1]);
  });

  it('(AC-T57-2) (TC-3) api/plan.ts never uses DEFAULT_SETTINGS or a literal 0 as the usage', () => {
    expect(planSource).not.toContain('DEFAULT_SETTINGS');
    expect(planSource).not.toMatch(/resolve\([^)]*,\s*0\s*\)/u);
    expect(planSource).not.toContain('NtdSchema.parse(0)');
  });

  it('(AC-T20-6) (TC-10) a failing usage query is its error status and resolve is never called', async () => {
    const w = wired(() => Promise.resolve(err({ kind: 'db_failed', message: 'select provider_call usage failed' })));
    const res = await w.handle(post());
    expect(res.status).toBe(200);
    const body = await planOf(res);
    expect(body.status).toBe('failed');
    expect(body.status === 'failed' && body.failure.step).toBe('internal');
    expect(body.status === 'failed' && body.failure.error.kind).toBe('db_failed');
    expect(w.resolve).not.toHaveBeenCalled();
  });

  it('(AC-T55-3) (TC-16) (AC-T55-10) a failing usage query after a successful claim is a 200 failed/internal/db_failed, twice, with no resolve and no LLM', async () => {
    const m = memStore({ sources, fallback: ok(defaultFallback('semiconductor')) });
    const failOnce = m.store.fail;
    const store = {
      ...m.store,
      // 讓 failed 真的留在假 store 裡，才測得到下一次重新認領。
      fail: (input: Parameters<typeof failOnce>[0]) => {
        m.state.row = { plan: { status: 'failed', planDate: input.planDate, failure: input.failure }, claimedAt: input.claimedAt };
        return failOnce(input);
      },
    };
    const providers = createRegistry({ providers: [fakeLlm], env: () => undefined });
    const resolve = vi.spyOn(providers, 'resolve');
    const handle = createRouter(
      makeTestRouterDeps({
        auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
        routeDeps: ok(
          makeTestRouteDeps({
            now: () => NOW,
            planStore: () => store,
            providers,
            settingsStore: () =>
              makeTestSettingsStore({
                paidUsageThisMonthNtd: () => Promise.resolve(err({ kind: 'db_failed', message: 'select provider_call usage failed' })),
              }),
            fetch: () => Promise.resolve(new Response('', { status: 404 })),
          }),
        ),
      }),
    );
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const res = await handle(post());
      expect(res.status).toBe(200);
      const body = await planOf(res);
      expect(body.status).toBe('failed');
      expect(body.status === 'failed' && body.failure.step).toBe('internal');
      expect(body.status === 'failed' && body.failure.error.kind).toBe('db_failed');
      expect(resolve).not.toHaveBeenCalled();
    }
    expect(m.state.reclaimed).toHaveLength(1);
  });
});
