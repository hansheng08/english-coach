import { AnswerIdSchema, UserIdSchema } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanDbClient, PlanQuery } from './client.ts';
import { eveningStoreFrom } from './evening-store.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const ANSWER = AnswerIdSchema.parse('11111111-1111-4111-8111-111111111111');

type Call = { readonly table: string; readonly method: string; readonly args: readonly unknown[] };

function fakeDb(respond: (calls: readonly Call[]) => DbResponse<unknown>) {
  const calls: Call[] = [];
  const query = (table: string): PlanQuery => {
    const record =
      (method: string) =>
      (...args: unknown[]): PlanQuery => {
        calls.push({ table, method, args });
        return q;
      };
    const q: PlanQuery = {
      then: (onfulfilled, onrejected) => Promise.resolve(respond(calls)).then(onfulfilled, onrejected),
      select: record('select'),
      insert: record('insert'),
      upsert: record('upsert'),
      update: record('update'),
      eq: record('eq'),
      is: record('is'),
      not: record('not'),
      lt: record('lt'),
      gte: record('gte'),
      lte: record('lte'),
      or: record('or'),
      order: record('order'),
      limit: record('limit'),
      maybeSingle: record('maybeSingle'),
    };
    return q;
  };
  const db: PlanDbClient = { from: query };
  return { db, calls };
}

const audio = { download: () => Promise.resolve({ data: null, error: null }) };
const eqs = (calls: readonly Call[]) => calls.filter((c) => c.method === 'eq').map((c) => [c.args[0], c.args[1]]);

/** 第一次查詢（select）回現有 diagnosis，第二次（update）回受影響列。 */
const twoStep = (diagnosis: unknown, updated: readonly unknown[]) => (calls: readonly Call[]): DbResponse<unknown> =>
  calls.some((c) => c.method === 'update') ? { data: updated, error: null } : { data: { diagnosis }, error: null };

describe('EveningStore.writeSelectedUpgradeIndexes (ARCHITECTURE §4.16.6 第 1 點)', () => {
  it('(AC-T40-3) (TC-3) merges the indexes into the existing diagnosis, keeping other keys, with the first/diagnosed condition', async () => {
    const { db, calls } = fakeDb(twoStep({ marks: [], stats: { wpm: 90 }, selected_upgrade_indexes: [4] }, [{ id: ANSWER }]));
    const wrote = await eveningStoreFrom({ db, audio }, USER).writeSelectedUpgradeIndexes(ANSWER, [0, 2]);
    expect(expectOk(wrote)).toBe(true);
    expect(calls.find((c) => c.method === 'update')?.args[0]).toEqual({
      diagnosis: { marks: [], stats: { wpm: 90 }, selected_upgrade_indexes: [0, 2] },
    });
    const updateEqs = eqs(calls.slice(calls.findIndex((c) => c.method === 'update')));
    expect(updateEqs).toEqual(
      expect.arrayContaining([['id', ANSWER], ['user_id', USER], ['kind', 'first'], ['status', 'diagnosed']]),
    );
  });

  it('(AC-T40-3) (TC-3) an empty selection is written as [] and a null diagnosis becomes an object', async () => {
    const { db, calls } = fakeDb(twoStep(null, [{ id: ANSWER }]));
    expectOk(await eveningStoreFrom({ db, audio }, USER).writeSelectedUpgradeIndexes(ANSWER, []));
    expect(calls.find((c) => c.method === 'update')?.args[0]).toEqual({ diagnosis: { selected_upgrade_indexes: [] } });
  });

  it('(AC-T40-2) (TC-2) a missing row or a zero-row update returns false; a malformed diagnosis column is db_failed', async () => {
    const missing = fakeDb(() => ({ data: null, error: null }));
    expect(expectOk(await eveningStoreFrom({ db: missing.db, audio }, USER).writeSelectedUpgradeIndexes(ANSWER, [0]))).toBe(false);
    expect(missing.calls.some((c) => c.method === 'update')).toBe(false);
    const lost = fakeDb(twoStep({}, []));
    expect(expectOk(await eveningStoreFrom({ db: lost.db, audio }, USER).writeSelectedUpgradeIndexes(ANSWER, [0]))).toBe(false);
    const bad = fakeDb(() => ({ data: { diagnosis: [1, 2] }, error: null }));
    const e = expectErr(await eveningStoreFrom({ db: bad.db, audio }, USER).writeSelectedUpgradeIndexes(ANSWER, [0]));
    expect(e.kind).toBe('db_failed');
  });

  it('(AC-T40-5) (TC-5) a database error on write is returned as an error', async () => {
    const { db } = fakeDb((calls) =>
      calls.some((c) => c.method === 'update')
        ? { data: null, error: { code: 'TEST', message: 'boom' } }
        : { data: { diagnosis: {} }, error: null },
    );
    const e = expectErr(await eveningStoreFrom({ db, audio }, USER).writeSelectedUpgradeIndexes(ANSWER, [1]));
    expect(e.kind).toBe('db_failed');
  });
});
