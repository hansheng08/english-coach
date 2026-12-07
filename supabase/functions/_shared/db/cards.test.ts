import { CardIdSchema, UserIdSchema, type CreateCardRequest } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { applyCardEnrichment, cardDbFrom, createCard, readCard, type CardDbClient } from './cards.ts';
import type { DbResponse } from './client.ts';
import { makeMemCardStore, makeTestCardDb } from './test/fakes.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const OTHER = UserIdSchema.parse('4f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9d');
const CARD_ID = CardIdSchema.parse('00000000-0000-4000-8000-0000000000c1');

const ROW = {
  id: CARD_ID,
  chunk: 'take ownership',
  meaning_zh: null,
  example_en: null,
  synonyms: [],
  source_sentence: null,
  source_type: 'manual',
  state: 'collected',
  correct_count: 0,
  interval_step: 0,
  due_date: null,
  priority_new: false,
  tts_path: null,
  generated_by: null,
  created_at: '2026-11-27T00:00:00+00:00',
  mastered_at: null,
};
const E = { exampleEn: null, meaningZh: null, synonyms: null, generatedBy: null };

type RpcCall = { readonly fn: string; readonly args: Readonly<Record<string, unknown>> };

function rpcClient(reply: DbResponse<unknown>): { readonly client: CardDbClient; readonly calls: RpcCall[] } {
  const calls: RpcCall[] = [];
  const client: CardDbClient = {
    from: () => {
      throw new Error('not used');
    },
    rpc: (fn, args) => {
      calls.push({ fn, args });
      return Promise.resolve(reply);
    },
  };
  return { client, calls };
}

const REQ: CreateCardRequest = { chunk: 'take ownership', sourceType: 'manual' };

describe('applyCardEnrichment (AC-T27-5, AC-T27-6)', () => {
  it('(AC-T27-6) (TC-7) a null reply and a row whose fields are all null both mean not_found', async () => {
    for (const data of [null, { ...ROW, id: null, chunk: null }]) {
      const r = await applyCardEnrichment(rpcClient({ data, error: null }).client, USER, CARD_ID, E);
      expect(r.ok ? null : r.error).toMatchObject({ kind: 'not_found', entity: 'card' });
    }
  });

  it('(AC-T27-6) (TC-7) the call carries the user id and a row with an extra chunk_key still becomes a Card', async () => {
    const { client, calls } = rpcClient({ data: { ...ROW, chunk_key: 'take ownership', example_en: 'Ex' }, error: null });
    const r = await applyCardEnrichment(client, USER, CARD_ID, { ...E, exampleEn: 'Ex', generatedBy: 'm' });
    expect(r.ok ? r.value.exampleEn : null).toBe('Ex');
    expect(calls[0]?.fn).toBe('apply_card_enrichment');
    expect(calls[0]?.args).toMatchObject({ p_user_id: USER, p_card_id: CARD_ID, p_example_en: 'Ex', p_generated_by: 'm' });
  });

  it('(AC-T27-6) (TC-8) an RPC error is db_failed with only the operation and the code, and a thrown error does not escape', async () => {
    const failed = await applyCardEnrichment(rpcClient({ data: null, error: { code: '42501', message: 'secret text' } }).client, USER, CARD_ID, E);
    expect(failed.ok ? null : failed.error).toEqual({ kind: 'db_failed', message: 'apply_card_enrichment failed (42501)' });
    const thrown: CardDbClient = {
      from: () => {
        throw new Error('not used');
      },
      rpc: () => Promise.reject(new Error('boom')),
    };
    const r = await applyCardEnrichment(thrown, USER, CARD_ID, E);
    expect(r.ok ? null : r.error.kind).toBe('db_failed');
  });
});

describe('createCard (AC-T27-3, AC-T27-16)', () => {
  it('(AC-T27-16) (TC-13) priorityNew is passed through as p_priority_new, and no chunk_key is sent', async () => {
    for (const priorityNew of [true, false]) {
      const { client, calls } = rpcClient({ data: [{ r_card: ROW, r_already_collected: false }], error: null });
      const r = await createCard(client, USER, REQ, priorityNew);
      expect(r.ok).toBe(true);
      expect(calls[0]?.fn).toBe('create_card');
      expect(calls[0]?.args['p_priority_new']).toBe(priorityNew);
      expect(calls[0]?.args['p_user_id']).toBe(USER);
      expect(Object.keys(calls[0]?.args ?? {}).some((k) => k.includes('chunk_key'))).toBe(false);
    }
  });

  it('(AC-T27-3) (TC-3) the first array element is used; r_card with chunk_key converts; wrong shapes are db_failed', async () => {
    const good = await createCard(
      rpcClient({ data: [{ r_card: { ...ROW, chunk_key: 'take ownership' }, r_already_collected: true }], error: null }).client,
      USER,
      REQ,
      false,
    );
    expect(good.ok ? good.value.alreadyCollected : null).toBe(true);
    expect(good.ok ? good.value.card.id : null).toBe(CARD_ID);
    const wrong = [[], [{ r_card: ROW, r_already_collected: false }, { r_card: ROW, r_already_collected: false }], { r_card: ROW, r_already_collected: false }, null];
    for (const data of wrong) {
      const r = await createCard(rpcClient({ data, error: null }).client, USER, REQ, false);
      expect(r.ok ? null : r.error.kind).toBe('db_failed');
    }
  });

  it('(AC-T27-3) (TC-3) every RPC error code is db_failed and carries no user text', async () => {
    for (const code of ['22023', '22004', '23514', '23505']) {
      const r = await createCard(rpcClient({ data: null, error: { code, message: 'take ownership' } }).client, USER, REQ, false);
      expect(r.ok ? null : r.error.kind).toBe('db_failed');
      expect(r.ok ? '' : JSON.stringify(r.error)).not.toContain('take ownership');
    }
  });
});

describe('readCard (AC-T27-5)', () => {
  it('(AC-T27-5) (TC-7) the select is scoped by id and user_id; no row is ok(null)', async () => {
    const eqs: [string, string][] = [];
    const query = {
      select: () => query,
      eq: (c: string, v: string | number | boolean) => {
        eqs.push([c, String(v)]);
        return query;
      },
      maybeSingle: () => query,
      then: (f: (v: DbResponse<unknown>) => unknown) => Promise.resolve(f({ data: null, error: null })),
    };
    const client: CardDbClient = { from: () => query as never, rpc: () => Promise.resolve({ data: null, error: null }) };
    const r = await readCard(client, USER, CARD_ID);
    expect(r).toEqual({ ok: true, value: null });
    expect(eqs).toEqual([
      ['id', CARD_ID],
      ['user_id', USER],
    ]);
  });
});

describe('makeTestCardDb (AC-T27-16)', () => {
  const NEWS: CreateCardRequest = { chunk: 'take ownership', sourceType: 'news', sourceSentence: 'We take ownership.' };

  it('(AC-T27-16) (TC-13) a new card gets priority_new from the argument; a duplicate is alreadyCollected and keeps every field', async () => {
    const db = makeTestCardDb();
    const first = await db.createCard(REQ, true);
    expect(first.ok ? [first.value.alreadyCollected, first.value.card.priorityNew] : null).toEqual([false, true]);
    const again = await db.createCard({ ...REQ, chunk: 'Take-Ownership', meaningZh: '不該寫入' }, false);
    expect(again.ok ? again.value.alreadyCollected : null).toBe(true);
    expect(again.ok ? again.value.card.priorityNew : null).toBe(true); // true is never reset to false
    expect(again.ok ? again.value.card.meaningZh : 'x').toBeNull();
    const plain = await makeTestCardDb().createCard(REQ, false);
    expect(plain.ok ? plain.value.card.priorityNew : null).toBe(false);
  });

  it('(AC-T27-16) (TC-13) a still-new card is promoted by priorityNew true; a learning card and a card with a due date are not', async () => {
    const store = makeMemCardStore();
    const db = makeTestCardDb(undefined, { store });
    await db.createCard(REQ, false);
    const promoted = await db.createCard(REQ, true);
    expect(promoted.ok ? promoted.value.card.priorityNew : null).toBe(true);

    for (const schedule of [
      { state: 'learning', correctCount: 1, intervalStep: 0, dueDate: '2026-11-28' },
      { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: '2026-11-28' },
    ] as const) {
      const s = makeMemCardStore();
      const d = makeTestCardDb(undefined, { store: s });
      await d.createCard(REQ, false);
      const row = s.rows[0];
      if (row === undefined) throw new Error('missing row');
      row.card = { ...row.card, schedule: schedule as never };
      const r = await d.createCard(REQ, true);
      expect(r.ok ? [r.value.alreadyCollected, r.value.card.priorityNew] : null).toEqual([true, false]);
    }
  });

  it('(AC-T27-16) (TC-13) news without a sentence is db_failed and adds no row; another user gets their own card', async () => {
    const store = makeMemCardStore();
    const a = makeTestCardDb(undefined, { store, userId: USER });
    const b = makeTestCardDb(undefined, { store, userId: OTHER });
    for (const sourceSentence of [undefined, null, '']) {
      const r = await a.createCard({ chunk: 'x y', sourceType: 'news', ...(sourceSentence === undefined ? {} : { sourceSentence }) }, false);
      expect(r.ok ? null : r.error.kind).toBe('db_failed');
    }
    expect(store.rows).toHaveLength(0);
    await a.createCard(NEWS, false);
    const other = await b.createCard(NEWS, false);
    expect(other.ok ? other.value.alreadyCollected : null).toBe(false);
    expect(store.rows).toHaveLength(2);
  });

  it('(AC-T27-3) (TC-3) cardDbFrom binds the user id for every call', async () => {
    const { client, calls } = rpcClient({ data: [{ r_card: ROW, r_already_collected: false }], error: null });
    await cardDbFrom(client, USER).createCard(REQ, false);
    expect(calls[0]?.args['p_user_id']).toBe(USER);
  });
});
