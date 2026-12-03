// QA probes for T-061a plan-store reads (AC-T61-6): readPlan selects the four noon columns, and a frozen row whose stored list
// has the wrong shape is db_failed (never read as "not frozen", which would let a retry compute a second list; ARCHITECTURE §4.14.6).
import { PlanDateSchema, UserIdSchema } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanDbClient, PlanQuery } from './client.ts';
import { planStoreFrom } from './plan-store.ts';

const USER = UserIdSchema.parse('00000000-0000-4000-8000-0000000000ad');
const PLAN_DATE = PlanDateSchema.parse('2026-11-28');
const CLAIMED_AT = '2026-11-28T05:00:00.000Z';

type Op = { readonly method: string; readonly args: readonly unknown[] };
type Call = { readonly table: string; readonly ops: Op[] };

function recording(respond: (call: Call) => DbResponse<unknown>): { client: PlanDbClient; calls: Call[] } {
  const calls: Call[] = [];
  const client: PlanDbClient = {
    from: (table) => {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const q: PlanQuery = {
        then: (onfulfilled, onrejected) => Promise.resolve(respond(call)).then(onfulfilled, onrejected),
        select: (...args) => (call.ops.push({ method: 'select', args }), q),
        insert: (...args) => (call.ops.push({ method: 'insert', args }), q),
        upsert: (...args) => (call.ops.push({ method: 'upsert', args }), q),
        update: (...args) => (call.ops.push({ method: 'update', args }), q),
        eq: (...args) => (call.ops.push({ method: 'eq', args }), q),
        is: (...args) => (call.ops.push({ method: 'is', args }), q),
        not: (...args) => (call.ops.push({ method: 'not', args }), q),
        lt: (...args) => (call.ops.push({ method: 'lt', args }), q),
        gte: (...args) => (call.ops.push({ method: 'gte', args }), q),
        lte: (...args) => (call.ops.push({ method: 'lte', args }), q),
        or: (...args) => (call.ops.push({ method: 'or', args }), q),
        order: (...args) => (call.ops.push({ method: 'order', args }), q),
        limit: (...args) => (call.ops.push({ method: 'limit', args }), q),
        maybeSingle: (...args) => (call.ops.push({ method: 'maybeSingle', args }), q),
      };
      return q;
    },
  };
  return { client, calls };
}

const pendingRow = (over: Record<string, unknown> = {}) => ({ status: 'pending', claimed_at: CLAIMED_AT, plan_date: '2026-11-28', ...over });

describe('T-061a QA plan-store reads (AC-T61-6)', () => {
  it('(AC-T61-6) (TC-10) QA: readPlan selects noon_prepared_at, noon_claimed_at, noon_failure and noon_fallback_reason for this user', async () => {
    const { client, calls } = recording(() => ({ data: pendingRow(), error: null }));
    await planStoreFrom(client, USER).readPlan(PLAN_DATE);
    const call = calls.find((c) => c.table === 'daily_plan');
    const select = call?.ops.find((o) => o.method === 'select')?.args[0];
    const cols = typeof select === 'string' ? select.split(',').map((c) => c.trim()) : [];
    expect(cols).toEqual(expect.arrayContaining(['noon_prepared_at', 'noon_claimed_at', 'noon_failure', 'noon_fallback_reason', 'card_ids', 'noon_items', 'seed_remaining']));
    expect(call?.ops.some((o) => o.method === 'eq' && o.args[0] === 'user_id' && o.args[1] === USER)).toBe(true);
  });

  it('(AC-T61-6) QA: a frozen row whose card_ids or noon_items are malformed is db_failed, not read as unfrozen', async () => {
    for (const bad of [{ card_ids: 'not-a-list', noon_items: [] }, { card_ids: [], noon_items: 'not-a-list' }]) {
      const { client } = recording(() => ({ data: pendingRow({ noon_prepared_at: CLAIMED_AT, seed_remaining: null, ...bad }), error: null }));
      const r = await planStoreFrom(client, USER).readPlan(PLAN_DATE);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.kind).toBe('db_failed');
    }
  });

  it('(AC-T61-6) QA: a well-formed frozen pending row is read back as frozen with its own list', async () => {
    const id = '00000000-0000-4000-8000-000000000011';
    const { client } = recording(() => ({ data: pendingRow({ noon_prepared_at: CLAIMED_AT, card_ids: [id], noon_items: [], seed_remaining: 3 }), error: null }));
    const r = await planStoreFrom(client, USER).readPlan(PLAN_DATE);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ noon: { preparedAt: CLAIMED_AT, claimedAt: null, failure: null }, frozen: { cardIds: [id], seedRemaining: 3 } });
  });
});
