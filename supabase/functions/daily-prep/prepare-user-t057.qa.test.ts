// QA probes for T-057 daily-prep wiring (makePrepareUser and index.ts): a usage failure after the claim is failed/internal (AC-T57-3);
// every sent LLM request is recorded under the user being prepared, and a recordCall error reaches the daily-prep log line (AC-T57-4).
import { err, NtdSchema, ok, UserIdSchema, type LlmProvider, type LlmRequest, type ProviderError, type Result } from '@english-coach/contracts';
import { expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { FEEDS, FIXTURE_NOW, fakeFetch, recordedWeb } from '../_shared/news/test/fixtures.ts';
import { goodRaw } from '../_shared/news/test/rewrite-samples.ts';
import { JUDGE_PROMPT } from '../_shared/news/rewrite.ts';
import type { NewsSource } from '../_shared/news/types.ts';
import { date, defaultFallback, memStore } from '../_shared/plan/test/mem-store.ts';
import { createRegistry } from '../_shared/providers/registry.ts';
import { makePrepareUser } from './prepare-user.ts';

// vite 的 import.meta.glob（不安裝 vite 型別；只宣告用到的簽名）。
declare global {
  interface ImportMeta {
    glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

const rawIndex = import.meta.glob('./index.ts', { query: '?raw', import: 'default', eager: true })['./index.ts'];
const indexSource = typeof rawIndex === 'string' ? rawIndex : '';

const U1 = UserIdSchema.parse('5d0c2a7e-3b9f-4c1d-8e2a-6f4b1c9d0e7a');
const PLAN_DATE = date('2026-11-24'); // planned category: semiconductor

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

function fakeLlm(sent: string[], rewrite: Result<unknown, ProviderError>): LlmProvider {
  return {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      const isJudge = req.system === JUDGE_PROMPT;
      sent.push(isJudge ? 'judge' : 'rewrite');
      const reply = isJudge ? ok(true) : rewrite;
      if (!reply.ok) return Promise.resolve(err(reply.error));
      const parsed = req.schema.safeParse(isJudge ? { category_match: reply.value } : reply.value);
      return Promise.resolve(parsed.success ? ok(parsed.data) : err({ kind: 'invalid_response', provider: 'gemini', capability: 'llm', message: 'fake' }));
    },
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
}

describe('T-057 QA probes: daily-prep wiring', () => {
  it('(AC-T57-3) QA: a usage failure still claims and is written as failed at step internal with the usage error, with no LLM request', async () => {
    const sent: string[] = [];
    const m = memStore({ sources: SOURCES, fallback: ok(defaultFallback('semiconductor')), overrides: { readProviderSettings: () => Promise.resolve(ok({})) } });
    const prepare = makePrepareUser({
      usage: () => Promise.resolve(err({ kind: 'db_failed' as const, message: 'qa usage down' })),
      providers: createRegistry({ providers: [fakeLlm(sent, ok(goodRaw()))], env: () => undefined }),
      storeFor: () => m.store,
      recordCall: () => Promise.resolve(ok(null)),
      fetch: fakeFetch(recordedWeb()).fetch,
      now: () => FIXTURE_NOW,
      log: () => undefined,
    });
    const outcome = expectOk(await prepare(U1, PLAN_DATE));
    expect(outcome.plan.status).toBe('failed');
    expect(m.state.inserted).toHaveLength(1);
    expect(m.state.failed[0]?.failure).toMatchObject({ step: 'internal', error: { kind: 'db_failed' } });
    expect(m.state.completed).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('(AC-T57-4) QA: each sent LLM request is recorded once under the prepared user, and a recordCall error is logged as plan recordCall kind=', async () => {
    const sent: string[] = [];
    const recorded: string[] = [];
    const lines: string[] = [];
    const m = memStore({ sources: SOURCES, fallback: ok(defaultFallback('semiconductor')), overrides: { readProviderSettings: () => Promise.resolve(ok({})) } });
    const prepare = makePrepareUser({
      usage: () => Promise.resolve(ok(NtdSchema.parse(0))),
      providers: createRegistry({ providers: [fakeLlm(sent, err({ kind: 'rate_limited', retryAfterSec: null, provider: 'gemini', capability: 'llm', message: 'qa' }))], env: () => undefined }),
      storeFor: () => m.store,
      recordCall: (userId, r) => {
        recorded.push(`${userId}/${r.provider}/${r.errorKind ?? 'ok'}`);
        return Promise.resolve(err({ kind: 'db_failed' as const, message: 'qa insert failed' }));
      },
      fetch: fakeFetch(recordedWeb()).fetch,
      now: () => FIXTURE_NOW,
      log: (line) => lines.push(line),
    });
    const outcome = expectOk(await prepare(U1, PLAN_DATE));
    expect(outcome.plan.status).toBe('ready');
    expect(sent).toEqual(['judge', 'rewrite']);
    expect(recorded).toEqual([`${U1}/gemini/ok`, `${U1}/gemini/rate_limited`]);
    expect(lines).toEqual(['plan recordCall kind=db_failed', 'plan recordCall kind=db_failed']);
  });

  it('(AC-T57-2) (AC-T57-4) QA: index.ts hands recordCall to insertProviderCall with the service plan client and the same user and record, and prints the log line', () => {
    expect(indexSource).toMatch(/recordCall:\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)\s*=>\s*insertProviderCall\(\s*[\w.]+\.plan\s*,\s*\1\s*,\s*\2\s*\)/u);
    // makePrepareUser's own argument object has no braces before its log, so [^}] keeps the match inside it (not the handler's log).
    expect(indexSource).toMatch(/makePrepareUser\(\{[^}]*recordCall:[^}]*log:\s*\(\s*(\w+)\s*\)\s*=>\s*\{?\s*console\.log\(\s*\1\s*\)/u);
  });
});
