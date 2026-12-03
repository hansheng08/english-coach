import {
  ArticleIdSchema,
  err,
  httpStatusOf,
  NoonTodaySchema,
  ok,
  toApiErrorBody,
  type NoonFallbackReason,
  type PlanFailure,
} from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import { makeTestPlanStore } from '../_shared/db/test/fakes.ts';
import { cardId, date, dbFailed, memStore, newCard, readyPlanFrom, type MemOptions, type MemRow } from '../_shared/plan/test/mem-store.ts';
import { createRouter, ROUTES } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const GOOD: TokenClaims = { role: 'authenticated', sub: '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c', is_anonymous: false };
const NOW = new Date('2026-11-27T04:00:00Z'); // Taipei 2026-11-27 12:00
const PLAN_DATE = date('2026-11-27');
const bearer = { Authorization: 'Bearer a.b.c' };
const ago = (sec: number): string => new Date(NOW.getTime() - sec * 1000).toISOString();

const planFailure: PlanFailure = {
  step: 'news',
  error: { kind: 'news_unavailable', message: 'none', retryable: true },
  timeout_sec: null,
  failed_at: ago(3600),
};
const noonFailure: PlanFailure = {
  step: 'cards',
  error: toApiErrorBody(dbFailed()).error,
  timeout_sec: null,
  failed_at: ago(600),
};

const unfrozen = { preparedAt: null, claimedAt: null, failure: null, fallbackReason: null } as const;
const failedRow = (over: Partial<MemRow> = {}): MemRow => ({
  plan: { status: 'failed', planDate: PLAN_DATE, failure: planFailure },
  claimedAt: ago(3600),
  noon: unfrozen,
  ...over,
});
const pendingRow = (claimedAt: string, over: Partial<MemRow> = {}): MemRow => ({
  plan: { status: 'pending', planDate: PLAN_DATE },
  claimedAt,
  noon: unfrozen,
  ...over,
});
const FROZEN_LIST = { cardIds: [cardId(7), cardId(8)], noonItems: [], seedRemaining: 4 };
const frozenNoon = (reason: NoonFallbackReason | null) => ({ preparedAt: ago(7200), claimedAt: null, failure: null, fallbackReason: reason });
const readyRow = (reason: NoonFallbackReason | null): MemRow => {
  const plan = readyPlanFrom({
    planDate: PLAN_DATE,
    claimedAt: ago(7200),
    actualCategory: 'ai',
    categorySkipped: [],
    articleId: ArticleIdSchema.parse('33333333-3333-4333-8333-333333333333'),
    isFallbackArticle: false,
    shadowItems: [],
    tonightQuestionId: null,
    ...FROZEN_LIST,
    noonFallbackReason: reason,
  });
  return { plan, claimedAt: ago(7200), noon: frozenNoon(reason), frozen: FROZEN_LIST };
};

function setup(opts: MemOptions = {}) {
  const { store, state } = memStore(opts);
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(makeTestRouteDeps({ now: () => NOW, planStore: () => store })),
    }),
  );
  const post = async (path: string, body: string | undefined, headers: Record<string, string> = bearer) => {
    const res = await handle(new Request(`https://example.invalid/api${path}`, { method: 'POST', headers, ...(body === undefined ? {} : { body }) }));
    const text = await res.text();
    return { status: res.status, text };
  };
  const noon = async (body: unknown) => {
    const r = await post('/noon/today', JSON.stringify(body));
    return { status: r.status, json: NoonTodaySchema.parse(JSON.parse(r.text)) };
  };
  return { state, post, noon };
}

const writes = (state: ReturnType<typeof setup>['state']) => ({
  calls: state.calls,
  inserted: state.inserted,
  reclaimed: state.reclaimed,
});

describe('POST /noon/today decision order (§4.14.6)', () => {
  it('(AC-T61-10) (TC-16) no row → a synthesized failed (noon, plan_not_ready, retryable); no row is created and claimPlan is never called', async () => {
    const s = setup();
    const { status, json } = await s.noon({});
    expect(status).toBe(200);
    expect(json.status === 'failed' ? json.failure : null).toMatchObject({
      step: 'noon',
      error: { kind: 'plan_not_ready', retryable: true },
      timeout_sec: null,
      failed_at: NOW.toISOString(),
    });
    expect(writes(s.state)).toEqual({ calls: [], inserted: [], reclaimed: [] });
    for (const body of [{}, { retry: true }]) {
      const again = setup();
      expect((await again.noon(body)).json.status).toBe('failed');
      expect(writes(again.state)).toEqual({ calls: [], inserted: [], reclaimed: [] });
    }
  });

  it('(AC-T61-10) (TC-16) a fresh pending plan, or a fresh noon lease, is pending for both the check and the retry', async () => {
    for (const row of [pendingRow(ago(60)), failedRow({ noon: { ...unfrozen, claimedAt: ago(60) } })]) {
      for (const body of [{}, { retry: true }]) {
        const s = setup({ row });
        expect((await s.noon(body)).json).toEqual({ status: 'pending', planDate: PLAN_DATE });
        expect(s.state.calls).toEqual([]);
      }
    }
  });

  it('(AC-T61-10) (TC-16) an expired pending plan or an expired noon lease falls to row 5 (synthesized failure on a check)', async () => {
    for (const row of [pendingRow(ago(181)), failedRow({ noon: { ...unfrozen, claimedAt: ago(181) } })]) {
      const s = setup({ row });
      const { json } = await s.noon({});
      expect(json.status === 'failed' ? json.failure.error.kind : null).toBe('plan_not_ready');
      expect(json.status === 'failed' ? json.failure.step : null).toBe('noon');
      expect(s.state.calls).toEqual([]);
    }
  });

  it('(AC-T61-10) (TC-16) a failed, unfrozen plan answers a check with its noon_failure, or a synthesized one when there is none', async () => {
    const withFailure = setup({ row: failedRow({ noon: { ...unfrozen, failure: noonFailure } }) });
    const a = await withFailure.noon({ retry: false });
    expect(a.json).toEqual({ status: 'failed', planDate: PLAN_DATE, failure: noonFailure });
    const without = setup({ row: failedRow() });
    const b = await without.noon({});
    expect(b.json.status === 'failed' ? b.json.failure : null).toMatchObject({ step: 'noon', error: { kind: 'plan_not_ready', retryable: true } });
    expect(b.json.status === 'failed' ? b.json.failure.step : null).not.toBe(planFailure.step);
    expect(writes(without.state).calls).toEqual([]);
  });
});

describe('POST /noon/today retry (§4.14.6)', () => {
  it('(AC-T61-10) (TC-17) a failed, unfrozen plan: the retry claims, computes, freezes and answers ready', async () => {
    const s = setup({ row: failedRow(), cards: [newCard(1), newCard(2)] });
    const { status, json } = await s.noon({ retry: true });
    expect(status).toBe(200);
    expect(json.status).toBe('ready');
    expect(json.status === 'ready' ? json.cardIds : null).toEqual([cardId(1), cardId(2)]);
    expect(s.state.calls).toEqual(['claimNoonLease', 'freezeNoon']);
    expect(s.state.row?.noon?.preparedAt).toBe(NOW.toISOString());
    expect(s.state.row?.noon?.failure).toBeNull();
  });

  it('(AC-T61-10) (TC-17) the retry cannot read the cards → a new failed (cards), noon_failure written and the lease released', async () => {
    const s = setup({ row: failedRow(), overrides: { listCardCandidates: () => Promise.resolve(err(dbFailed())) } });
    const { json } = await s.noon({ retry: true });
    expect(json.status === 'failed' ? json.failure : null).toMatchObject({ step: 'cards', error: { kind: 'db_failed' }, failed_at: NOW.toISOString() });
    expect(s.state.noonFails).toHaveLength(1);
    expect(s.state.row?.noon?.failure?.step).toBe('cards');
    expect(s.state.row?.noon?.claimedAt).toBeNull();
  });

  it('(AC-T61-10) (TC-17) the retry loses the lease: it re-reads once, and the answer is pending while the list is unfrozen', async () => {
    const s = setup({ row: failedRow(), overrides: { claimNoonLease: () => Promise.resolve(ok(null)) } });
    expect((await s.noon({ retry: true })).json).toEqual({ status: 'pending', planDate: PLAN_DATE });
    expect(s.state.noonFreezes).toEqual([]);
    expect(s.state.noonFails).toEqual([]);
  });

  it('(AC-T61-10) (TC-17) the retry loses the lease and the re-read is frozen → ready with that list', async () => {
    const holder: { state?: ReturnType<typeof setup>['state'] } = {};
    const s = setup({
      row: failedRow(),
      overrides: {
        claimNoonLease: () => {
          const row = holder.state?.row;
          if (holder.state !== undefined && row !== null && row !== undefined) holder.state.row = { ...row, noon: frozenNoon(null), frozen: FROZEN_LIST };
          return Promise.resolve(ok(null));
        },
      },
    });
    holder.state = s.state;
    const { json } = await s.noon({ retry: true });
    expect(json.status === 'ready' ? json.cardIds : null).toEqual(FROZEN_LIST.cardIds);
  });
});

describe('POST /noon/today HTTP (§4.14.6)', () => {
  it('(AC-T61-10) (TC-18) no body, a body that is not JSON, or one with an extra key or a non-boolean retry → 400; nothing is read', async () => {
    const s = setup({ row: failedRow() });
    for (const body of [undefined, 'not json', JSON.stringify({ retry: true, userId: 'x' }), JSON.stringify({ retry: 'yes' })]) {
      const r = await s.post('/noon/today', body);
      expect(r.status).toBe(400);
      expect(JSON.parse(r.text)).toMatchObject({ error: { kind: 'validation' } });
    }
    expect(s.state.calls).toEqual([]);
  });

  it('(AC-T61-10) (TC-18) a database error while reading the row is an error response with the status httpStatusOf gives', async () => {
    const s = setup({ overrides: { readPlan: () => Promise.resolve(err(dbFailed())) } });
    const r = await s.post('/noon/today', '{}');
    expect(r.status).toBe(httpStatusOf(dbFailed()));
    expect(JSON.parse(r.text)).toMatchObject({ error: { kind: 'db_failed' } });
  });

  it('(AC-T61-10) (TC-18) a request without a token is 401', async () => {
    const s = setup({ row: failedRow() });
    const r = await s.post('/noon/today', '{}', {});
    expect(r.status).toBe(401);
  });
});

describe('POST /noon/today after the list is frozen (§4.14.6)', () => {
  it('(AC-T61-11) (TC-19) frozen failed, pending and ready rows answer ready with the same list and reason for a check and a retry; nothing is written', async () => {
    const rows: readonly MemRow[] = [
      failedRow({ noon: frozenNoon('no_consent'), frozen: FROZEN_LIST }),
      pendingRow(ago(60), { noon: frozenNoon('no_consent'), frozen: FROZEN_LIST }),
      readyRow('no_consent'),
    ];
    for (const row of rows) {
      for (const body of [{}, { retry: true }]) {
        const s = setup({ row, cards: [newCard(99)] });
        const { status, json } = await s.noon(body);
        expect(status).toBe(200);
        expect(json).toEqual({
          status: 'ready',
          planDate: PLAN_DATE,
          cardIds: FROZEN_LIST.cardIds,
          noonItems: [],
          seedRemaining: 4,
          noonFallbackReason: 'no_consent',
        });
        expect(s.state.calls).toEqual([]);
        expect(s.state.inserted).toEqual([]);
        expect(s.state.noonClaims).toEqual([]);
        expect(s.state.completed).toEqual([]);
      }
    }
  });

  it('(AC-T61-11) the check path never writes, whatever the state of the row', async () => {
    const rows: readonly (MemRow | null)[] = [null, failedRow(), pendingRow(ago(60)), pendingRow(ago(500)), failedRow({ noon: { ...unfrozen, failure: noonFailure } })];
    for (const row of rows) {
      const s = setup({ row, cards: [newCard(1)] });
      await s.noon({});
      expect(s.state.calls).toEqual([]);
      expect(s.state.inserted).toEqual([]);
      expect(s.state.reclaimed).toEqual([]);
    }
  });
});

describe('the reason is always null in T-061a (§4.14.6)', () => {
  it('(AC-T61-12) (TC-20) a retry freezes with reason null and answers noonFallbackReason null, not unknown', async () => {
    const s = setup({ row: failedRow(), cards: [newCard(1)] });
    const { json } = await s.noon({ retry: true });
    expect(s.state.noonFreezes.map((f) => f.reason)).toEqual([null]);
    expect(json.status === 'ready' ? json.noonFallbackReason : 'x').toBeNull();
    const after = await s.noon({});
    expect(after.json.status === 'ready' ? after.json.noonFallbackReason : 'x').toBeNull();
  });

  it('(AC-T61-12) (TC-20) POST /plan/today answers a ready plan with noonFallbackReason null', async () => {
    const s = setup({ row: readyRow(null) });
    const r = await s.post('/plan/today', undefined);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ status: 'ready', noonFallbackReason: null });
  });
});

describe('wiring (§5.1.1)', () => {
  it("(AC-T61-13) (TC-21) ROUTES has 'POST /noon/today'", () => {
    expect(Object.keys(ROUTES)).toContain('POST /noon/today');
  });

  it('(AC-T61-13) (TC-21) makeTestPlanStore answers not stubbed for the three new functions', async () => {
    const store = makeTestPlanStore();
    const results = [
      await store.claimNoonLease({ planDate: PLAN_DATE, noonClaimedAt: ago(0), staleBefore: ago(180) }),
      await store.freezeNoon({ planDate: PLAN_DATE, lease: ago(0), preparedAt: ago(0), cardIds: [], noonItems: [], seedRemaining: null, reason: null }),
      await store.failNoon({ planDate: PLAN_DATE, lease: ago(0), failure: noonFailure }),
    ];
    for (const r of results) expect(!r.ok && r.error.message.startsWith('not stubbed:')).toBe(true);
  });

  it('(AC-T61-13) (TC-21) the mem-store ready plan carries noonFallbackReason null unless one is given', () => {
    const plan = readyRow(null).plan;
    expect(plan.status === 'ready' ? plan.noonFallbackReason : 'x').toBeNull();
  });
});
