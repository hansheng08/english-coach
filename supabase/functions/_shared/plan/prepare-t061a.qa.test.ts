// QA probes for T-061a runPrepare (AC-T61-8, AC-T61-9): when the noon step itself already ran and failed during this prepare,
// daily-prep does not run the noon lease a second time before it writes the plan failure ("名單本次尚未處理時" only).
import { err, ok, UserIdSchema, type LlmProvider, type LlmRequest, type ProviderError, type Result } from '@english-coach/contracts';
import { expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { FEEDS, FIXTURE_NOW, fakeFetch, recordedWeb } from '../news/test/fixtures.ts';
import { goodRaw } from '../news/test/rewrite-samples.ts';
import { JUDGE_PROMPT } from '../news/rewrite.ts';
import type { NewsSource } from '../news/types.ts';
import { runPrepare } from './prepare.ts';
import { date, dbFailed, memStore, newCard, type MemOptions } from './test/mem-store.ts';
import { makeTestPlanDeps } from './test/plan-deps.ts';

const USER = UserIdSchema.parse('00000000-0000-4000-8000-0000000000a1');
const PLAN_DATE = date('2026-11-24'); // planned category: semiconductor
const MODEL = 'gemini-3.5-flash-lite' as const;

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

function fakeLlm(): LlmProvider {
  return {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      const isJudge = req.system === JUDGE_PROMPT;
      const parsed = req.schema.safeParse(isJudge ? { category_match: true } : goodRaw());
      return Promise.resolve(parsed.success ? ok(parsed.data) : err({ kind: 'invalid_response', provider: 'gemini', capability: 'llm', message: 'fake' }));
    },
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
}

function setup(opts: MemOptions = {}) {
  const { store, state } = memStore({ sources: SOURCES, ...opts });
  const deps = makeTestPlanDeps({ store, llm: ok({ llm: fakeLlm(), model: MODEL }), fetch: fakeFetch(recordedWeb()).fetch, now: () => FIXTURE_NOW });
  return { deps, state };
}

describe('T-061a QA runPrepare noon handling (AC-T61-8, AC-T61-9)', () => {
  it('(AC-T61-9) QA: daily-prep whose own noon step failed at cards does not claim the noon lease again before writing failed', async () => {
    const s = setup({ cards: [newCard(1)], overrides: { listCardCandidates: () => Promise.resolve(err(dbFailed())) } });
    const r = expectOk(await runPrepare(s.deps, USER, PLAN_DATE, { noonBeforeFail: true }));
    expect(r.plan.status === 'failed' ? r.plan.failure.step : null).toBe('cards');
    expect(s.state.noonClaims).toHaveLength(1);
    expect(s.state.noonFails).toHaveLength(1);
    expect(s.state.calls.filter((c) => c === 'fail')).toHaveLength(1);
  });

  it('(AC-T61-8) QA: the plan path that lost the noon lease writes failed noon/plan_not_ready, retryable, and never completes', async () => {
    const s = setup({ cards: [newCard(1)], overrides: { claimNoonLease: () => Promise.resolve(ok(null)) } });
    const r = expectOk(await runPrepare(s.deps, USER, PLAN_DATE, { noonBeforeFail: true }));
    expect(r.plan.status).toBe('failed');
    expect(s.state.failed[0]?.failure).toMatchObject({ step: 'noon', error: { kind: 'plan_not_ready', retryable: true } });
    expect(s.state.completed).toEqual([]);
    expect(s.state.noonFails).toEqual([]);
  });
});
