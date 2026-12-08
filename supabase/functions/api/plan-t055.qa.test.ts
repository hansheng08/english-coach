// QA probes for T-055 / T-055-fix1 on POST /plan/today: counts the ticket asks for that the route tests do not assert directly.
import { DailyPlanSchema, err, ok, type LlmProvider, type LlmRequest, type ProviderError, type Result } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import { makeTestSettingsStore } from '../_shared/db/test/fakes.ts';
import type { NewsSource } from '../_shared/news/types.ts';
import { defaultFallback, memStore } from '../_shared/plan/test/mem-store.ts';
import { createRegistry } from '../_shared/providers/registry.ts';
import { createRouter } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const GOOD: TokenClaims = { role: 'authenticated', sub: '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9e', is_anonymous: false };
const NOW = new Date('2026-11-27T04:00:00Z');
const DB_FAILED = { kind: 'db_failed', message: 'qa read failed' } as const;
const post = (): Request => new Request('http://localhost/api/plan/today', { method: 'POST', headers: { Authorization: 'Bearer a.b.c' } });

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

function setup(settings: () => SettingsStore) {
  const llmCalls: string[] = [];
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      llmCalls.push(req.model);
      return Promise.resolve(err({ kind: 'unavailable', provider: 'gemini', capability: 'llm', message: 'fake' }));
    },
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
  const m = memStore({ sources, fallback: ok(defaultFallback('semiconductor')) });
  const failOnce = m.store.fail;
  const store = {
    ...m.store,
    fail: (input: Parameters<typeof failOnce>[0]) => {
      m.state.row = { plan: { status: 'failed', planDate: input.planDate, failure: input.failure }, claimedAt: input.claimedAt };
      return failOnce(input);
    },
  };
  const providers = createRegistry({ providers: [llm], env: () => undefined });
  const resolve = vi.spyOn(providers, 'resolve');
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(
        makeTestRouteDeps({
          now: () => NOW,
          planStore: () => store,
          providers,
          settingsStore: settings,
          fetch: () => Promise.resolve(new Response('', { status: 404 })),
        }),
      ),
    }),
  );
  return { handle, state: m.state, resolve, llmCalls };
}

describe('POST /plan/today T-055 QA probes', () => {
  it('(AC-T55-3) (TC-16) (AC-T55-10) QA: a failing usage query twice never reaches the LLM and writes failed twice', async () => {
    const s = setup(() =>
      makeTestSettingsStore({ paidUsageThisMonthNtd: () => Promise.resolve(err({ kind: 'db_failed', message: 'qa usage failed' })) }),
    );
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const res = await s.handle(post());
      expect(res.status).toBe(200);
      const body = DailyPlanSchema.parse(await res.json());
      expect(body.status === 'failed' && body.failure).toMatchObject({ step: 'internal', error: { kind: 'db_failed' } });
    }
    expect(s.resolve).not.toHaveBeenCalled();
    expect(s.llmCalls).toEqual([]);
    expect(s.state.fallbackAsked).toEqual([]);
    expect(s.state.failed).toHaveLength(2);
    expect(s.state.completed).toEqual([]);
    expect(s.state.reclaimed).toHaveLength(1);
  });

  it('(AC-T55-8) (TC-15) QA: a ready plan with settings that became unreadable calls no resolve and no fallback', async () => {
    let broken = false;
    const s = setup(() =>
      makeTestSettingsStore({
        read: () => (broken ? Promise.resolve(err(DB_FAILED)) : Promise.resolve(ok({ settings: {}, slotStart: {} }))),
      }),
    );
    const first = await (await s.handle(post())).text();
    expect(DailyPlanSchema.parse(JSON.parse(first)).status).toBe('ready');
    const resolves = s.resolve.mock.calls.length;
    const llm = s.llmCalls.length;
    const asked = s.state.fallbackAsked.length;
    broken = true;
    const second = await s.handle(post());
    expect(second.status).toBe(200);
    expect(await second.text()).toBe(first);
    expect(s.resolve.mock.calls.length).toBe(resolves);
    expect(s.llmCalls.length).toBe(llm);
    expect(s.state.fallbackAsked).toHaveLength(asked);
    expect(s.state.failed).toEqual([]);
    expect(s.state.completed).toHaveLength(1);
  });
});
