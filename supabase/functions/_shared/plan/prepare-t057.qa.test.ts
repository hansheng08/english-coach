// QA probes for T-057 runPrepare: a paid_not_allowed answer from a request that was really sent (judge or rewrite)
// fails the plan at step rewrite and never falls back to an older article (AC-T57-3); both sent requests are recorded (AC-T57-4).
import { err, ok, UserIdSchema, type LlmProvider, type LlmRequest, type ProviderError, type Result } from '@english-coach/contracts';
import { expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import { FEEDS, FIXTURE_NOW, fakeFetch, recordedWeb } from '../news/test/fixtures.ts';
import { goodRaw } from '../news/test/rewrite-samples.ts';
import { JUDGE_PROMPT } from '../news/rewrite.ts';
import type { NewsSource } from '../news/types.ts';
import { preparePlan } from './prepare.ts';
import { date, defaultFallback, memStore } from './test/mem-store.ts';
import { makeTestPlanDeps } from './test/plan-deps.ts';

const USER = UserIdSchema.parse('00000000-0000-4000-8000-0000000000c7');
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

const paidBlocked: ProviderError = { kind: 'paid_not_allowed', reason: 'monthly_cap_reached', provider: 'gemini', capability: 'llm', message: 'qa' };

type Script = { readonly judge?: Result<boolean, ProviderError>; readonly rewrite?: Result<unknown, ProviderError> };

function fakeLlm(script: Script, sent: string[]): LlmProvider {
  return {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      const isJudge = req.system === JUDGE_PROMPT;
      sent.push(isJudge ? 'judge' : 'rewrite');
      const reply = isJudge ? (script.judge ?? ok(true)) : (script.rewrite ?? ok(goodRaw()));
      if (!reply.ok) return Promise.resolve(err(reply.error));
      const parsed = req.schema.safeParse(isJudge ? { category_match: reply.value } : reply.value);
      return Promise.resolve(parsed.success ? ok(parsed.data) : err({ kind: 'invalid_response', provider: 'gemini', capability: 'llm', message: 'fake' }));
    },
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
}

function setup(script: Script) {
  const sent: string[] = [];
  const calls: ProviderCallRecord[] = [];
  const { store, state } = memStore({ sources: SOURCES, fallback: ok(defaultFallback('semiconductor')) });
  const deps = makeTestPlanDeps({
    store,
    llm: ok({ llm: fakeLlm(script, sent), model: MODEL }),
    recordCall: (r) => {
      calls.push(r);
      return Promise.resolve(ok(null));
    },
    fetch: fakeFetch(recordedWeb()).fetch,
    now: () => FIXTURE_NOW,
  });
  return { deps, state, sent, calls };
}

describe('T-057 QA probes: paid_not_allowed from a sent request', () => {
  it('(AC-T57-3) (AC-T57-4) QA: a rewrite answered paid_not_allowed fails at step rewrite, uses no older article, and both sent requests are recorded', async () => {
    const s = setup({ rewrite: err(paidBlocked) });
    const plan = expectOk(await preparePlan(s.deps, USER, PLAN_DATE));
    expect(plan.status).toBe('failed');
    expect(s.state.failed[0]?.failure).toMatchObject({ step: 'rewrite', error: { kind: 'paid_not_allowed' } });
    expect(s.state.completed).toEqual([]);
    expect(s.state.fallbackAsked).toEqual([]);
    expect(s.sent).toEqual(['judge', 'rewrite']);
    expect(s.calls.map((c) => c.errorKind)).toEqual([null, 'paid_not_allowed']);
  });

  it('(AC-T57-3) (AC-T57-4) QA: a judge answered paid_not_allowed fails at step rewrite, uses no older article, and the one sent request is recorded', async () => {
    const s = setup({ judge: err(paidBlocked) });
    const plan = expectOk(await preparePlan(s.deps, USER, PLAN_DATE));
    expect(plan.status).toBe('failed');
    expect(s.state.failed[0]?.failure).toMatchObject({ step: 'rewrite', error: { kind: 'paid_not_allowed' } });
    expect(s.state.completed).toEqual([]);
    expect(s.state.fallbackAsked).toEqual([]);
    expect(s.calls).toHaveLength(s.sent.length);
    expect(s.calls.map((c) => c.errorKind)).toEqual(['paid_not_allowed']);
  });
});
