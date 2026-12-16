import { AnswerIdSchema, CardIdSchema, QuestionIdSchema, UserIdSchema, type AnswerFailure } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanDbClient, PlanQuery } from './client.ts';
import { eveningStoreFrom } from './evening-store.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const ANSWER = AnswerIdSchema.parse('11111111-1111-4111-8111-111111111111');
const QUESTION = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');
const CARD = CardIdSchema.parse('00000000-0000-4000-8000-000000000001');
const CREATED = '2026-12-16T15:59:30.123456+00:00';

type Call = { readonly table: string; readonly method: string; readonly args: readonly unknown[] };

function fakeDb(respond: (table: string, calls: readonly Call[]) => DbResponse<unknown> | 'throw') {
  const calls: Call[] = [];
  const query = (table: string): PlanQuery => {
    const record =
      (method: string) =>
      (...args: unknown[]): PlanQuery => {
        calls.push({ table, method, args });
        return q;
      };
    const q: PlanQuery = {
      then: (onfulfilled, onrejected) => {
        const r = respond(table, calls);
        const p = r === 'throw' ? Promise.reject(new Error('boom: secret transcript text')) : Promise.resolve(r);
        return p.then(onfulfilled, onrejected);
      },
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

describe('EveningStore chunk methods (ARCHITECTURE §4.16.6; AC-T41-5, AC-T41-6)', () => {
  it('(AC-T41-3) (TC-3) readReviewingCards reads only this user\'s reviewing cards, ordered by id ascending', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ id: CARD, chunk: 'take ownership of' }], error: null }));
    const cards = expectOk(await eveningStoreFrom({ db, audio }, USER).readReviewingCards());
    expect(cards).toEqual([{ id: CARD, chunk: 'take ownership of' }]);
    expect(eqs(calls)).toEqual(expect.arrayContaining([['user_id', USER], ['state', 'reviewing']]));
    expect(calls.find((c) => c.method === 'order')?.args).toEqual(['id', { ascending: true }]);
  });

  it('(AC-T41-3) (TC-3) readReviewingCards turns an invalid row or a thrown error into db_failed without row text', async () => {
    const bad = eveningStoreFrom({ db: fakeDb(() => ({ data: [{ id: 'nope', chunk: 'x' }], error: null })).db, audio }, USER);
    expect(expectErr(await bad.readReviewingCards()).kind).toBe('db_failed');
    const boom = expectErr(await eveningStoreFrom({ db: fakeDb(() => 'throw').db, audio }, USER).readReviewingCards());
    expect(boom.kind).toBe('db_failed');
    expect(JSON.stringify(boom)).not.toContain('secret');
  });

  it('(AC-T41-3) (TC-4) findPriorFirstAnswer picks the latest earlier first answer for the same question and user, by (created_at, id)', async () => {
    // 兩次查詢共用同一個 recorder：第一次讀位置（還沒有 or），第二次找首答（已有 or）。
    const { db, calls } = fakeDb((_table, seen) =>
      seen.some((c) => c.method === 'or')
        ? { data: [{ status: 'diagnosed', diagnosis: { selected_upgrade_indexes: [0] }, upgrade_chunks: [] }], error: null }
        : { data: { question_id: QUESTION, created_at: CREATED }, error: null },
    );
    const store = eveningStoreFrom({ db, audio }, USER);
    const prior = expectOk(await store.findPriorFirstAnswer(ANSWER));
    expect(prior).toEqual({ status: 'diagnosed', diagnosis: { selected_upgrade_indexes: [0] }, upgradeChunks: [] });
    expect(eqs(calls)).toEqual(
      expect.arrayContaining([['id', ANSWER], ['user_id', USER], ['question_id', QUESTION], ['kind', 'first']]),
    );
    const or = String(calls.find((c) => c.method === 'or')?.args[0]);
    expect(or).toContain(`created_at.lt."${CREATED}"`);
    expect(or).toContain(`created_at.eq."${CREATED}",id.lt.${ANSWER}`);
    const orders = calls.filter((c) => c.method === 'order').map((c) => c.args);
    expect(orders).toEqual([['created_at', { ascending: false }], ['id', { ascending: false }]]);
    expect(calls.find((c) => c.method === 'limit')?.args).toEqual([1]);
    expect(calls.some((c) => c.method === 'gte' || c.method === 'lte')).toBe(false);
  });

  it('(AC-T41-3) (TC-4) findPriorFirstAnswer is null when the row is missing or no earlier first answer exists', async () => {
    const none = eveningStoreFrom({ db: fakeDb(() => ({ data: null, error: null })).db, audio }, USER);
    expect(expectOk(await none.findPriorFirstAnswer(ANSWER))).toBeNull();
    const empty = eveningStoreFrom(
      { db: fakeDb((_t, seen) => (seen.some((c) => c.method === 'or') ? { data: [], error: null } : { data: { question_id: QUESTION, created_at: CREATED }, error: null })).db, audio },
      USER,
    );
    expect(expectOk(await empty.findPriorFirstAnswer(ANSWER))).toBeNull();
  });

  it('(AC-T41-5) (TC-6) writeChunkHits writes exactly the three fields where the status is transcribed or diagnosed', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ id: ANSWER }], error: null }));
    const hits = [{ target: 'take ownership of', level: 'full' as const, matchedText: 'take ownership of' }];
    expect(expectOk(await eveningStoreFrom({ db, audio }, USER).writeChunkHits(ANSWER, { hits, targetCount: 1, fullHitCount: 1 }))).toBe(true);
    const values = calls.find((c) => c.method === 'update')?.args[0];
    expect(values).toEqual({ chunk_hits: hits, chunk_target_count: 1, chunk_full_hit_count: 1 });
    expect(eqs(calls)).toEqual(expect.arrayContaining([['id', ANSWER], ['user_id', USER]]));
    expect(String(calls.find((c) => c.method === 'or')?.args[0])).toBe('status.eq.transcribed,status.eq.diagnosed');
    expect(Object.keys(values as Record<string, unknown>)).not.toContain('status');
  });

  it('(AC-T41-5) (TC-6) writeChunkHits is false when no row was updated and db_failed on an error', async () => {
    const zero = eveningStoreFrom({ db: fakeDb(() => ({ data: [], error: null })).db, audio }, USER);
    expect(expectOk(await zero.writeChunkHits(ANSWER, { hits: [], targetCount: 0, fullHitCount: 0 }))).toBe(false);
    const bad = eveningStoreFrom({ db: fakeDb(() => ({ data: null, error: { code: '23514', message: 'check' } })).db, audio }, USER);
    expect(expectErr(await bad.writeChunkHits(ANSWER, { hits: [], targetCount: 0, fullHitCount: 0 })).kind).toBe('db_failed');
  });

  it('(AC-T41-6) (TC-7) failChunks writes status failed with the failure, only for transcribed or diagnosed rows', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ id: ANSWER }], error: null }));
    const failure: AnswerFailure = {
      step: 'chunks',
      error: { kind: 'db_failed', message: 'update failed', retryable: false },
      failed_at: '2026-12-16T00:00:00.000Z',
      attempt: 1,
    };
    expect(expectOk(await eveningStoreFrom({ db, audio }, USER).failChunks(ANSWER, failure))).toBe(true);
    expect(calls.find((c) => c.method === 'update')?.args[0]).toEqual({ status: 'failed', failure });
    expect(String(calls.find((c) => c.method === 'or')?.args[0])).toBe('status.eq.transcribed,status.eq.diagnosed');
    expect(eqs(calls)).toEqual(expect.arrayContaining([['id', ANSWER], ['user_id', USER]]));
  });

  it('(AC-T41-5) (TC-6) markCardMastered sets only state and due_date, conditioned on reviewing; never mastered_at or chunk_key', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ id: CARD }], error: null }));
    expect(expectOk(await eveningStoreFrom({ db, audio }, USER).markCardMastered(CARD))).toBe(true);
    const values = calls.find((c) => c.method === 'update')?.args[0];
    expect(values).toEqual({ state: 'mastered', due_date: null });
    expect(eqs(calls)).toEqual(expect.arrayContaining([['id', CARD], ['user_id', USER], ['state', 'reviewing']]));
    const zero = eveningStoreFrom({ db: fakeDb(() => ({ data: [], error: null })).db, audio }, USER);
    expect(expectOk(await zero.markCardMastered(CARD))).toBe(false);
  });
});
