// QA probe for T-061a daily-prep wiring (AC-T61-9): makePrepareUser runs the noon list before it writes a failed plan,
// and the plan failure stays the original one.
import { err, ok, UserIdSchema } from '@english-coach/contracts';
import { expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { FIXTURE_NOW, fakeFetch, recordedWeb } from '../_shared/news/test/fixtures.ts';
import { cardId, date, defaultFallback, memStore, newCard } from '../_shared/plan/test/mem-store.ts';
import { createRegistry } from '../_shared/providers/registry.ts';
import { makePrepareUser } from './prepare-user.ts';

const U1 = UserIdSchema.parse('6e1d3b8f-4c0a-4d2e-9f3b-7a5c2d0e1f8b');
const PLAN_DATE = date('2026-11-24');

describe('T-061a QA probe: daily-prep freezes noon before failing', () => {
  it('(AC-T61-9) (TC-14) QA: a usage failure after the claim still claims the noon lease and freezes before the plan is written failed/internal', async () => {
    const m = memStore({
      cards: [newCard(1)],
      fallback: ok(defaultFallback('semiconductor')),
      overrides: { readProviderSettings: () => Promise.resolve(ok({})) },
    });
    const prepare = makePrepareUser({
      usage: () => Promise.resolve(err({ kind: 'db_failed' as const, message: 'qa usage down' })),
      providers: createRegistry({ providers: [], env: () => undefined }),
      storeFor: () => m.store,
      recordCall: () => Promise.resolve(ok(null)),
      fetch: fakeFetch(recordedWeb()).fetch,
      now: () => FIXTURE_NOW,
      log: () => undefined,
    });
    const outcome = expectOk(await prepare(U1, PLAN_DATE));
    expect(outcome.plan.status).toBe('failed');
    expect(m.state.failed[0]?.failure).toMatchObject({ step: 'internal', error: { kind: 'db_failed' } });
    expect(m.state.calls).toEqual(['claimNoonLease', 'freezeNoon', 'fail']);
    expect(m.state.noonFreezes[0]?.cardIds).toEqual([cardId(1)]);
    expect(m.state.noonFreezes[0]?.reason).toBe('usage_read_failed');
  });
});
