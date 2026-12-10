import { err, NtdSchema, ok, PlanDateSchema, UserIdSchema, type Ntd } from '@english-coach/contracts';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeTestPlanStore } from '../_shared/db/test/fakes.ts';
import { defaultFallback, memStore, newCard, readyPlanFrom } from '../_shared/plan/test/mem-store.ts';
import { DEFAULT_SETTINGS } from '../_shared/providers/registry.ts';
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

describe('makePrepareUser marks the failing stage before the noon list is frozen (T-025b, ARCHITECTURE §4.14.6)', () => {
  const dbFailure = { kind: 'db_failed', message: 'x' } as const;

  const prepareWith = async (settingsFails: boolean) => {
    const m = memStore({
      cards: [newCard(1)],
      fallback: ok(null),
      overrides: { readProviderSettings: () => Promise.resolve(settingsFails ? err(dbFailure) : ok({})) },
    });
    const prepare = makePrepareUser({
      usage: () => Promise.resolve(settingsFails ? ok(NtdSchema.parse(0)) : err(dbFailure)),
      providers: fakeRegistry([]),
      storeFor: () => m.store,
      recordCall: () => Promise.resolve(ok(null)),
      fetch: () => Promise.reject(new Error('not stubbed: fetch')),
      now: () => NOW,
      log: () => undefined,
    });
    await prepare(U1, PLAN_DATE);
    return m.state;
  };

  it('(AC-T25-38) (TC-54) a settings read failure freezes settings_read_failed and a usage failure freezes usage_read_failed, together with the list and before the plan is written failed', async () => {
    const settings = await prepareWith(true);
    expect(settings.noonFreezes.map((f) => f.reason)).toEqual(['settings_read_failed']);
    expect(settings.calls).toEqual(['claimNoonLease', 'freezeNoon', 'fail']);
    const usage = await prepareWith(false);
    expect(usage.noonFreezes.map((f) => f.reason)).toEqual(['usage_read_failed']);
    expect(usage.noonFails).toEqual([]);
  });
});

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
      storeFor: () => makeTestPlanStore({ readProviderSettings: () => Promise.resolve(ok({})) }),
      recordCall: () => Promise.resolve(ok(null)),
      fetch: () => Promise.reject(new Error('not stubbed: fetch')),
      now: () => NOW,
      log: () => undefined,
    });
    await prepare(U1, PLAN_DATE);
    await prepare(U2, PLAN_DATE);
    expect(calls).toEqual([
      { userId: U1, now: NOW },
      { userId: U2, now: NOW },
    ]);
    // T-057：每位使用者 resolve 兩次（llm 與 tts），用量只算一次。
    expect(seen).toEqual([120, 120, 0, 0]);
  });

  it('(AC-T57-2) (TC-3) (AC-T57-4) (TC-6) each user gets its own pick and one usage read, resolve runs once for llm and once for tts, and the sources never use DEFAULT_SETTINGS or a literal 0', async () => {
    const resolved: { capability: string; model: string; used: Ntd }[] = [];
    const registry: Registry = {
      resolve: (capability, settings, used) => {
        resolved.push({ capability, model: settings.llm.model, used });
        return err({ kind: 'not_configured' as const, provider: 'gemini' as const, capability, message: 'fake' });
      },
      resolvePaid: () => err({ kind: 'not_configured' as const, provider: 'gemini' as const, capability: 'llm' as const, message: 'fake' }),
    };
    const settingsOf = new Map<string, unknown>([
      [U1, { llm: { provider: 'gemini', model: 'gemini-3.8-flash' } }],
      [U2, {}],
    ]);
    const usageCalls: string[] = [];
    const prepare = makePrepareUser({
      usage: (userId) => {
        usageCalls.push(userId);
        return Promise.resolve(ok(NtdSchema.parse(userId === U1 ? 50 : 7)));
      },
      providers: registry,
      storeFor: (userId) => makeTestPlanStore({ readProviderSettings: () => Promise.resolve(ok(settingsOf.get(userId))) }),
      recordCall: () => Promise.resolve(ok(null)),
      fetch: () => Promise.reject(new Error('not stubbed: fetch')),
      now: () => NOW,
      log: () => undefined,
    });
    await prepare(U1, PLAN_DATE);
    await prepare(U2, PLAN_DATE);
    expect(usageCalls).toEqual([U1, U2]);
    expect(resolved).toEqual([
      { capability: 'llm', model: 'gemini-3.8-flash', used: 50 },
      { capability: 'tts', model: 'gemini-3.8-flash', used: 50 },
      { capability: 'llm', model: DEFAULT_SETTINGS.llm.model, used: 7 },
      { capability: 'tts', model: DEFAULT_SETTINGS.llm.model, used: 7 },
    ]);
    const prepareUserSource = String(
      import.meta.glob('./prepare-user.ts', { query: '?raw', import: 'default', eager: true })['./prepare-user.ts'],
    );
    for (const source of [prepareUserSource, indexSource]) {
      expect(source).not.toContain('DEFAULT_SETTINGS');
      expect(source).not.toMatch(/resolve\([^)]*,\s*0\s*\)/u);
    }
  });

  it('(AC-T57-3) (TC-4) a settings read failure still claims, writes failed/internal, and never resolves or fetches', async () => {
    const seen: Ntd[] = [];
    const failed: string[] = [];
    const mem = memStore({
      overrides: {
        readProviderSettings: () => Promise.resolve(err({ kind: 'db_failed' as const, message: 'select failed' })),
        fail: (input) => {
          failed.push(`${input.failure.step}/${input.failure.error.kind}`);
          return Promise.resolve(ok(true));
        },
      },
    });
    const prepare = makePrepareUser({
      usage: () => Promise.resolve(ok(NtdSchema.parse(0))),
      providers: fakeRegistry(seen),
      storeFor: () => mem.store,
      recordCall: () => Promise.resolve(ok(null)),
      fetch: () => Promise.reject(new Error('not stubbed: fetch')),
      now: () => NOW,
      log: () => undefined,
    });
    const outcome = await prepare(U1, PLAN_DATE);
    expect(outcome.ok && outcome.value.plan.status).toBe('failed');
    expect(failed).toEqual(['internal/db_failed']);
    expect(mem.state.inserted).toHaveLength(1);
    expect(seen).toEqual([]);
  });

  it('(AC-T57-3) (TC-4) an invalid stored setting is failed/internal; a plan that is already ready is returned as is', async () => {
    const seen: Ntd[] = [];
    const bad = memStore({ overrides: { readProviderSettings: () => Promise.resolve(ok({ llm: 'nope' })) } });
    const prepare = makePrepareUser({
      usage: () => Promise.resolve(ok(NtdSchema.parse(0))),
      providers: fakeRegistry(seen),
      storeFor: () => bad.store,
      recordCall: () => Promise.resolve(ok(null)),
      fetch: () => Promise.reject(new Error('not stubbed: fetch')),
      now: () => NOW,
      log: () => undefined,
    });
    const first = await prepare(U1, PLAN_DATE);
    expect(first.ok && first.value.plan.status === 'failed' && first.value.plan.failure.error.kind).toBe('internal');
    expect(seen).toEqual([]);

    const ready = readyPlanFrom({
      planDate: PLAN_DATE,
      claimedAt: NOW.toISOString(),
      actualCategory: 'ai',
      categorySkipped: [],
      articleId: defaultFallback().id,
      isFallbackArticle: false,
      shadowItems: [],
      noonItems: [],
      cardIds: [],
      tonightQuestionId: null,
      seedRemaining: null,
    });
    const done = memStore({
      row: { plan: ready, claimedAt: NOW.toISOString() },
      overrides: { readProviderSettings: () => Promise.resolve(err({ kind: 'db_failed' as const, message: 'select failed' })) },
    });
    const again = makePrepareUser({
      usage: () => Promise.resolve(err({ kind: 'db_failed' as const, message: 'usage down' })),
      providers: fakeRegistry(seen),
      storeFor: () => done.store,
      recordCall: () => Promise.resolve(ok(null)),
      fetch: () => Promise.reject(new Error('not stubbed: fetch')),
      now: () => NOW,
      log: () => undefined,
    });
    const outcome = await again(U1, PLAN_DATE);
    expect(outcome.ok && outcome.value.existing).toBe(true);
    expect(outcome.ok && outcome.value.plan).toEqual(ready);
    expect(done.state.failed).toEqual([]);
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
        return makeTestPlanStore({ readProviderSettings: () => Promise.resolve(ok({})) });
      },
      recordCall: () => Promise.resolve(ok(null)),
      fetch: () => Promise.reject(new Error('not stubbed: fetch')),
      now: () => NOW,
      log: () => undefined,
    });
    await prepare(U1, PLAN_DATE);
    expect(seen).toEqual([]);
    expect(storeCalls).toBe(1);
    expect(indexSource).toContain('sumPaidUsageThisMonthNtd');
    expect(indexSource).toContain('.plan');
    expect(indexSource).not.toContain('NtdSchema.parse(0)');
  });

  it('(AC-T57-6) (TC-8) the TC-29 test title is the original main text and appears exactly once', () => {
    const selfSource = readFileSync(new URL(import.meta.url), 'utf8');
    // 名稱拆成片段再組合，讓這條測試自己的原文不含完整名稱。
    const title = ['(AC-T20-20) (TC-', '29) usage failure is returned as is, ', 'with no resolve and no storeFor; index.ts wiring'].join('');
    const needle = ["it('", title, "'"].join('');
    expect(selfSource.length).toBeGreaterThan(0);
    expect(selfSource.split(needle).length - 1).toBe(1);
  });
});
