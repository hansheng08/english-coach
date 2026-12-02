// QA probe for T-057 on POST /plan/today: every LLM request the route really sends is written through the caller's UserDb.insertProviderCall (AC-T57-4).
import { DailyPlanSchema, err, ok, type LlmProvider, type LlmRequest, type ProviderError, type Result } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import { makeTestSettingsStore, makeTestUserDb } from '../_shared/db/test/fakes.ts';
import { FEEDS, FIXTURE_NOW, fakeFetch, recordedWeb } from '../_shared/news/test/fixtures.ts';
import type { NewsSource } from '../_shared/news/types.ts';
import { defaultFallback, memStore } from '../_shared/plan/test/mem-store.ts';
import { createRegistry } from '../_shared/providers/registry.ts';
import { createRouter } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const GOOD: TokenClaims = { role: 'authenticated', sub: '7a1e4c2b-9d3f-4b6a-8c5e-1f0d2b3a4c57', is_anonymous: false };
const post = (): Request => new Request('http://localhost/api/plan/today', { method: 'POST', headers: { Authorization: 'Bearer a.b.c' } });

const source = (id: string, category: NewsSource['category'], feedUrl: string): NewsSource => ({
  id,
  name: id,
  feedUrl,
  category,
  priority: 1,
  fetchMode: 'rss_full',
  includeUrlPattern: null,
  enabled: true,
});
const SOURCES: readonly NewsSource[] = [
  source('tns-ai', 'ai', FEEDS.tnsAi.url),
  source('sdtimes', 'software', FEEDS.sdTimes.url),
  source('semieng', 'semiconductor', FEEDS.semiEngineering.url),
];

describe('POST /plan/today T-057 QA probe', () => {
  it('(AC-T57-4) QA: the route records each sent LLM request through UserDb.insertProviderCall, success or failure', async () => {
    const sent: string[] = [];
    const llm: LlmProvider = {
      id: 'gemini',
      capability: 'llm',
      tier: 'free',
      displayName: 'Fake',
      generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
        sent.push(req.model);
        return Promise.resolve(err({ kind: 'unavailable', provider: 'gemini', capability: 'llm', message: 'fake' }));
      },
      stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
    };
    const calls: ProviderCallRecord[] = [];
    const m = memStore({ sources: SOURCES, fallback: ok(defaultFallback('semiconductor')) });
    const handle = createRouter(
      makeTestRouterDeps({
        auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
        routeDeps: ok(
          makeTestRouteDeps({
            now: () => FIXTURE_NOW,
            planStore: () => m.store,
            userDb: () =>
              makeTestUserDb({
                insertProviderCall: (r) => {
                  calls.push(r);
                  return Promise.resolve(ok(null));
                },
              }),
            providers: createRegistry({ providers: [llm], env: () => undefined }),
            settingsStore: () => makeTestSettingsStore(),
            fetch: fakeFetch(recordedWeb()).fetch,
          }),
        ),
      }),
    );
    const res = await handle(post());
    expect(res.status).toBe(200);
    expect(DailyPlanSchema.parse(await res.json()).status).toBe('ready');
    expect(sent.length).toBeGreaterThan(0);
    expect(calls).toHaveLength(sent.length);
    expect(calls.every((c) => c.capability === 'llm' && c.provider === 'gemini' && c.errorKind === 'unavailable')).toBe(true);
  });
});
