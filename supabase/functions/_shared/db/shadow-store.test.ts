import { PlanDateSchema, StoragePathSchema, UserIdSchema } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanDbClient, PlanQuery } from './client.ts';
import { shadowStoreFrom, type ShadowAttemptInsert, type ShadowDbClient } from './shadow-store.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const DATE = PlanDateSchema.parse('2026-11-27');
const PATH = StoragePathSchema.parse(`${USER}/shadow/2026-11-27/2-x.wav`);

type Call = { readonly table: string; readonly method: string; readonly args: readonly unknown[] };

function fakeDb(respond: (table: string) => DbResponse<unknown> | 'throw'): { readonly db: PlanDbClient; readonly calls: Call[] } {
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
        const r = respond(table);
        const p = r === 'throw' ? Promise.reject(new Error('boom: secret path')) : Promise.resolve(r);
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
  return { db: { from: query }, calls };
}

const audioOk: ShadowDbClient['audio'] = { upload: () => Promise.resolve({ error: null }) };
const ROW: ShadowAttemptInsert = {
  planDate: DATE,
  itemIndex: 2,
  audioPath: PATH,
  recognizedText: 'hello',
  accuracy: 0.9,
  speedRatio: 1,
  pronScore: null,
  sttProvider: 'groq',
  pronProvider: null,
  passed: true,
};

describe('ShadowStore (ARCHITECTURE §4.18.1; AC-T30-2, AC-T30-8)', () => {
  it('(AC-T30-2) (TC-3) readShadowItem only looks at ready plans of the signed-in user and picks the item by index', async () => {
    const items = [{ source: 'news', text: 'one', tts_path: null }, { source: 'rewrite', text: 'two', tts_path: null }];
    const { db, calls } = fakeDb(() => ({ data: { shadow_items: items }, error: null }));
    const store = shadowStoreFrom({ db, audio: audioOk }, USER);
    expect(expectOk(await store.readShadowItem(DATE, 1))?.text).toBe('two');
    expect(expectOk(await store.readShadowItem(DATE, 4))).toBeNull();
    const eq = calls.filter((c) => c.method === 'eq').map((c) => [c.args[0], c.args[1]]);
    expect(eq).toContainEqual(['user_id', USER]);
    expect(eq).toContainEqual(['status', 'ready']);
    expect(eq).toContainEqual(['plan_date', DATE]);
  });

  it('(AC-T30-2) (TC-3) a missing plan row is null; a malformed row or a query error is an error', async () => {
    const none = shadowStoreFrom({ db: fakeDb(() => ({ data: null, error: null })).db, audio: audioOk }, USER);
    expect(expectOk(await none.readShadowItem(DATE, 0))).toBeNull();
    const bad = shadowStoreFrom({ db: fakeDb(() => ({ data: { shadow_items: 'x' }, error: null })).db, audio: audioOk }, USER);
    expect(expectErr(await bad.readShadowItem(DATE, 0)).kind).toBe('db_failed');
    const boom = shadowStoreFrom({ db: fakeDb(() => 'throw').db, audio: audioOk }, USER);
    const e = expectErr(await boom.readShadowItem(DATE, 0));
    expect(e.kind).toBe('db_failed');
    expect(e.message).not.toContain('secret');
  });

  it('(AC-T30-8) (TC-11) insertAttempt writes exactly the granted columns with the signed-in user_id', async () => {
    const { db, calls } = fakeDb(() => ({ data: null, error: null }));
    const store = shadowStoreFrom({ db, audio: audioOk }, USER);
    expectOk(await store.insertAttempt(ROW));
    const insert = calls.find((c) => c.table === 'shadow_attempt' && c.method === 'insert');
    expect(insert?.args[0]).toEqual({
      user_id: USER,
      plan_date: DATE,
      item_index: 2,
      audio_path: PATH,
      recognized_text: 'hello',
      accuracy: 0.9,
      speed_ratio: 1,
      pron_score: null,
      stt_provider: 'groq',
      pron_provider: null,
      passed: true,
    });
  });

  it('(AC-T30-8) (TC-12) insert failure is db_failed; upload failure is storage_failed (upload) without leaking the path', async () => {
    const failing = shadowStoreFrom({ db: fakeDb(() => ({ data: null, error: { code: '23505', message: 'dup' } })).db, audio: audioOk }, USER);
    expect(expectErr(await failing.insertAttempt(ROW)).kind).toBe('db_failed');

    const audio: ShadowDbClient['audio'] = { upload: () => Promise.resolve({ error: { message: `bad ${PATH}` } }) };
    const store = shadowStoreFrom({ db: fakeDb(() => ({ data: null, error: null })).db, audio }, USER);
    const e = expectErr(await store.uploadAudio(PATH, new Uint8Array(2)));
    expect(e).toMatchObject({ kind: 'storage_failed', op: 'upload' });
    expect(e.message).not.toContain('shadow/');

    const throwing: ShadowDbClient['audio'] = { upload: () => Promise.reject(new Error(PATH)) };
    const t = shadowStoreFrom({ db: fakeDb(() => ({ data: null, error: null })).db, audio: throwing }, USER);
    expect(expectErr(await t.uploadAudio(PATH, new Uint8Array(2))).kind).toBe('storage_failed');
  });

  it('(AC-T30-8) (TC-11) uploads as audio/wav without upsert', async () => {
    let seen: { path: string; options: { contentType: string; upsert: boolean } } | null = null;
    const audio: ShadowDbClient['audio'] = {
      upload: (path, _body, options) => {
        seen = { path, options };
        return Promise.resolve({ error: null });
      },
    };
    const store = shadowStoreFrom({ db: fakeDb(() => ({ data: null, error: null })).db, audio }, USER);
    expectOk(await store.uploadAudio(PATH, new Uint8Array(2)));
    expect(seen).toEqual({ path: PATH, options: { contentType: 'audio/wav', upsert: false } });
  });
});
