// QA probes for T-061a POST /noon/today (AC-T61-10, AC-T61-11): the 180-second freshness window of rows 3 and 4 is used as written
// (a plan claim or a noon lease 179 s old is still fresh; 181 s is expired), and the check path never writes.
import { NoonTodaySchema, ok, type PlanFailure } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import { date, memStore, type MemOptions, type MemRow } from '../_shared/plan/test/mem-store.ts';
import { createRouter } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const GOOD: TokenClaims = { role: 'authenticated', sub: '7a1c2e3d-4b5f-4a6e-8c7d-9e0f1a2b3c4d', is_anonymous: false };
const NOW = new Date('2026-11-27T04:00:00Z'); // Taipei 2026-11-27 12:00
const PLAN_DATE = date('2026-11-27');
const ago = (sec: number): string => new Date(NOW.getTime() - sec * 1000).toISOString();

const planFailure: PlanFailure = {
  step: 'news',
  error: { kind: 'news_unavailable', message: 'none', retryable: true },
  timeout_sec: null,
  failed_at: ago(3600),
};
const unfrozen = { preparedAt: null, claimedAt: null, failure: null, fallbackReason: null } as const;
const pendingRow = (claimedAt: string): MemRow => ({ plan: { status: 'pending', planDate: PLAN_DATE }, claimedAt, noon: unfrozen });
const failedWithLease = (lease: string): MemRow => ({
  plan: { status: 'failed', planDate: PLAN_DATE, failure: planFailure },
  claimedAt: ago(3600),
  noon: { ...unfrozen, claimedAt: lease },
});

function setup(opts: MemOptions = {}) {
  const { store, state } = memStore(opts);
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(makeTestRouteDeps({ now: () => NOW, planStore: () => store })),
    }),
  );
  const noon = async (body: unknown) => {
    const res = await handle(
      new Request('https://example.invalid/api/noon/today', { method: 'POST', headers: { Authorization: 'Bearer a.b.c' }, body: JSON.stringify(body) }),
    );
    return { status: res.status, json: NoonTodaySchema.parse(JSON.parse(await res.text())) };
  };
  return { state, noon };
}

describe('T-061a QA POST /noon/today freshness window (AC-T61-10)', () => {
  it('(AC-T61-10) (TC-16) QA: a plan claim or a noon lease 179 s old is still fresh → pending, with no write', async () => {
    for (const row of [pendingRow(ago(179)), failedWithLease(ago(179))]) {
      const s = setup({ row });
      const r = await s.noon({});
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ status: 'pending', planDate: PLAN_DATE });
      expect(s.state.calls).toEqual([]);
    }
  });

  it('(AC-T61-10) (TC-16) QA: 181 s old is expired → row 5 synthesized noon/plan_not_ready on a check, with no write', async () => {
    for (const row of [pendingRow(ago(181)), failedWithLease(ago(181))]) {
      const s = setup({ row });
      const r = await s.noon({ retry: false });
      expect(r.status).toBe(200);
      expect(r.json.status === 'failed' ? r.json.failure : null).toMatchObject({
        step: 'noon',
        error: { kind: 'plan_not_ready', retryable: true },
        timeout_sec: null,
        failed_at: NOW.toISOString(),
      });
      expect(s.state.calls).toEqual([]);
    }
  });
});
