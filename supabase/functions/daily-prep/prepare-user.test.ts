import { err, NtdSchema, ok, PlanDateSchema, UserIdSchema, type Ntd } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { makeTestPlanStore } from '../_shared/db/test/fakes.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { makePrepareUser } from './prepare-user.ts';

// vite 的 import.meta.glob（不安裝 vite 型別；只宣告用到的簽名）。
declare global {
  interface ImportMeta {
    glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

const rawIndex = import.meta.glob('./index.ts', { query: '?raw', import: 'default', eager: true })['./index.ts'];
const indexSource = typeof rawIndex === 'string' ? rawIndex : '';

const U1 = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const U2 = UserIdSchema.parse('8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31');
const PLAN_DATE = PlanDateSchema.parse('2026-11-29');
const NOW = new Date('2026-11-29T05:00:00Z');

function fakeRegistry(seen: Ntd[]): Registry {
  const refuse = () => err({ kind: 'not_configured' as const, provider: 'gemini' as const, capability: 'llm' as const, message: 'fake' });
  return {
    resolve: (_capability, _settings, used) => {
      seen.push(used);
      return refuse();
    },
    resolvePaid: refuse,
  };
}

describe('makePrepareUser (daily-prep usage wiring)', () => {
  it('(AC-T20-20) (TC-28) each user is queried once and resolve receives that user usage', async () => {
    const seen: Ntd[] = [];
    const calls: { userId: string; now: Date }[] = [];
    const usages = new Map<string, number>([
      [U1, 120],
      [U2, 0],
    ]);
    const prepare = makePrepareUser({
      usage: (userId, now) => {
        calls.push({ userId, now });
        return Promise.resolve(ok(NtdSchema.parse(usages.get(userId) ?? -1)));
      },
      providers: fakeRegistry(seen),
      storeFor: () => makeTestPlanStore(),
      fetch: () => Promise.reject(new Error('not stubbed: fetch')),
      now: () => NOW,
    });
    await prepare(U1, PLAN_DATE);
    await prepare(U2, PLAN_DATE);
    expect(calls).toEqual([
      { userId: U1, now: NOW },
      { userId: U2, now: NOW },
    ]);
    expect(seen).toEqual([120, 0]);
  });

  it('(AC-T20-20) (TC-29) usage failure is returned as is, with no resolve and no storeFor; index.ts wiring', async () => {
    const seen: Ntd[] = [];
    let storeCalls = 0;
    const failure = { kind: 'db_failed' as const, message: 'usage down' };
    const prepare = makePrepareUser({
      usage: () => Promise.resolve(err(failure)),
      providers: fakeRegistry(seen),
      storeFor: () => {
        storeCalls += 1;
        return makeTestPlanStore();
      },
      fetch: () => Promise.reject(new Error('not stubbed: fetch')),
      now: () => NOW,
    });
    const r = await prepare(U1, PLAN_DATE);
    expect(r).toEqual(err(failure));
    expect(seen).toEqual([]);
    expect(storeCalls).toBe(0);
    expect(indexSource).toContain('sumPaidUsageThisMonthNtd');
    expect(indexSource).toContain('.plan');
    expect(indexSource).not.toContain('NtdSchema.parse(0)');
  });
});
