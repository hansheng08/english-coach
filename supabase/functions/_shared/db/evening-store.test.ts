import { AnswerIdSchema, QuestionIdSchema, StoragePathSchema, UserIdSchema } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanDbClient, PlanQuery } from './client.ts';
import { eveningStoreFrom, type EveningDbClient } from './evening-store.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const ANSWER = AnswerIdSchema.parse('11111111-1111-4111-8111-111111111111');
const QUESTION = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');
const PATH = StoragePathSchema.parse(`${USER}/evening/33333333-3333-4333-8333-333333333333.webm`);

type Call = { readonly table: string; readonly method: string; readonly args: readonly unknown[] };

/** 記錄每個鏈式呼叫的假 PostgREST client；await 時回 `respond(table)`。 */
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
  return { db: { from: query }, calls };
}

const audioOk = (bytes: Uint8Array): EveningDbClient['audio'] => ({ download: () => Promise.resolve({ data: bytes, error: null }) });
const noAudio: EveningDbClient['audio'] = { download: () => Promise.resolve({ data: null, error: { message: 'Object not found: secret/path' } }) };

describe('EveningStore (ARCHITECTURE §4.16.0; AC-T37-9)', () => {
  it('(AC-T37-9) (TC-12) every query carries the signed-in user_id', async () => {
    const { db, calls } = fakeDb((table) => ({
      data: table === 'evening_answer' ? [{ id: ANSWER, status: 'transcribed', transcript: 'hi' }] : [{ id: QUESTION }],
      error: null,
    }));
    const store = eveningStoreFrom({ db, audio: audioOk(new Uint8Array(1)) }, USER);
    expectOk(await store.findByPath(PATH));
    expectOk(await store.questionReadable(QUESTION));
    const answerCalls = calls.filter((c) => c.table === 'evening_answer');
    expect(answerCalls.some((c) => c.method === 'eq' && c.args[0] === 'user_id' && c.args[1] === USER)).toBe(true);
    const questionCalls = calls.filter((c) => c.table === 'question');
    expect(questionCalls.some((c) => c.method === 'or' && String(c.args[0]).includes(`user_id.eq.${USER}`))).toBe(true);
  });

  it('(AC-T37-9) (TC-12) insert and recordCall write the user_id on the row', async () => {
    const { db, calls } = fakeDb((table) => ({ data: table === 'evening_answer' ? { id: ANSWER } : null, error: null }));
    const store = eveningStoreFrom({ db, audio: audioOk(new Uint8Array(1)) }, USER);
    const id = expectOk(
      await store.insert({
        status: 'transcribed',
        questionId: QUESTION,
        kind: 'first',
        audioPath: PATH,
        transcript: 'hi',
        wordTimings: [],
        speechDurationMs: 0,
        sttProvider: 'groq',
      }),
    );
    expect(id).toBe(ANSWER);
    expectOk(await store.recordCall({ capability: 'stt', provider: 'groq', model: null, tier: 'free', errorKind: null, latencyMs: 5 }));
    const inserts = calls.filter((c) => c.method === 'insert');
    expect(inserts).toHaveLength(2);
    for (const c of inserts) expect(c.args[0]).toMatchObject({ user_id: USER });
  });

  it('(AC-T37-9) (TC-12) findByPath returns the earliest row, failed rows and no rows', async () => {
    const rows: unknown[] = [{ id: ANSWER, status: 'failed', transcript: null }];
    const { db, calls } = fakeDb(() => ({ data: rows, error: null }));
    const store = eveningStoreFrom({ db, audio: audioOk(new Uint8Array(1)) }, USER);
    expect(expectOk(await store.findByPath(PATH))).toEqual({ status: 'failed', id: ANSWER });
    expect(calls.some((c) => c.method === 'order' && c.args[0] === 'created_at' && JSON.stringify(c.args[1]) === '{"ascending":true}')).toBe(true);
    rows.length = 0;
    expect(expectOk(await store.findByPath(PATH))).toBeNull();
  });

  it('(AC-T37-9) (TC-12) database errors become db_failed with only the operation name and code', async () => {
    const { db } = fakeDb(() => ({ data: null, error: { code: '42501', message: 'row violates policy for transcript text' } }));
    const store = eveningStoreFrom({ db, audio: audioOk(new Uint8Array(1)) }, USER);
    for (const e of [expectErr(await store.findByPath(PATH)), expectErr(await store.questionReadable(QUESTION))]) {
      expect(e.kind).toBe('db_failed');
      expect(e.message).toContain('42501');
      expect(e.message).not.toContain('transcript');
    }
  });

  it('(AC-T37-9) (TC-12) a thrown exception becomes db_failed without the original message', async () => {
    const { db } = fakeDb(() => 'throw');
    const store = eveningStoreFrom({ db, audio: audioOk(new Uint8Array(1)) }, USER);
    const e = expectErr(await store.findByPath(PATH));
    expect(e.kind).toBe('db_failed');
    expect(JSON.stringify(e)).not.toContain('secret');
  });

  it('(AC-T37-9) (TC-12) download returns the bytes; storage errors and exceptions become storage_failed without the path', async () => {
    const { db } = fakeDb(() => ({ data: null, error: null }));
    const bytes = new Uint8Array([9, 8, 7]);
    expect(expectOk(await eveningStoreFrom({ db, audio: audioOk(bytes) }, USER).download(PATH))).toEqual(bytes);
    const missing = expectErr(await eveningStoreFrom({ db, audio: noAudio }, USER).download(PATH));
    const thrown = expectErr(
      await eveningStoreFrom({ db, audio: { download: () => Promise.reject(new Error(`boom ${PATH}`)) } }, USER).download(PATH),
    );
    for (const e of [missing, thrown]) {
      expect(e).toEqual({ kind: 'storage_failed', op: 'download', message: 'storage download failed' });
    }
  });

  it('(AC-T37-9) (TC-12) an insert that returns no id is db_failed', async () => {
    const { db } = fakeDb(() => ({ data: null, error: null }));
    const store = eveningStoreFrom({ db, audio: audioOk(new Uint8Array(1)) }, USER);
    const e = expectErr(
      await store.insert({
        status: 'failed',
        questionId: QUESTION,
        kind: 'no_script',
        audioPath: PATH,
        failure: { step: 'upload', error: { kind: 'storage_failed', message: 'm', retryable: true }, failed_at: '2026-12-01T00:00:00.000Z', attempt: 1 },
      }),
    );
    expect(e.kind).toBe('db_failed');
  });
});
