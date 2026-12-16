import { AnswerIdSchema, QuestionIdSchema, UserIdSchema, type AnswerFailure } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanDbClient, PlanQuery } from './client.ts';
import { eveningStoreFrom } from './evening-store.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const ANSWER = AnswerIdSchema.parse('11111111-1111-4111-8111-111111111111');
const QUESTION = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');

type Call = { readonly table: string; readonly method: string; readonly args: readonly unknown[] };

function fakeDb(respond: () => DbResponse<unknown> | 'throw') {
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
        const r = respond();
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
const updateValues = (calls: readonly Call[]) => calls.find((c) => c.method === 'update')?.args[0];

const FAILURE: AnswerFailure = {
  step: 'stt',
  error: { kind: 'unavailable', message: 'down', retryable: true },
  failed_at: '2026-12-17T09:00:00.000Z',
  attempt: 2,
};

const RAW_ROW = {
  id: ANSWER,
  question_id: QUESTION,
  kind: 'first',
  status: 'failed',
  transcript: null,
  word_timings: null,
  speech_duration_ms: null,
  stt_provider: null,
  diagnosis: null,
  upgrade_chunks: null,
  llm_model: null,
  failure: FAILURE,
  audio_path: `${USER}/evening/44444444-4444-4444-8444-444444444444.webm`,
};

describe('EveningStore retry methods (ARCHITECTURE §4.16.3; AC-T43-1, AC-T43-3, AC-T43-4)', () => {
  it('(AC-T43-1) (TC-1) readRetryAnswer reads only this user\'s row, with failure and audio_path; none → null', async () => {
    const { db, calls } = fakeDb(() => ({ data: RAW_ROW, error: null }));
    const row = expectOk(await eveningStoreFrom({ db, audio }, USER).readRetryAnswer(ANSWER));
    expect(row?.failure).toEqual(FAILURE);
    expect(row?.audioPath).toBe(RAW_ROW.audio_path);
    expect(row?.status).toBe('failed');
    expect(eqs(calls)).toEqual(expect.arrayContaining([['id', ANSWER], ['user_id', USER]]));
    expect(String(calls.find((c) => c.method === 'select')?.args[0])).toContain('failure');

    const none = fakeDb(() => ({ data: null, error: null }));
    expect(expectOk(await eveningStoreFrom({ db: none.db, audio }, USER).readRetryAnswer(ANSWER))).toBeNull();
  });

  it('(AC-T43-1) (TC-1) readRetryAnswer turns an invalid row or a thrown error into db_failed without row text', async () => {
    const bad = eveningStoreFrom({ db: fakeDb(() => ({ data: { id: 'nope' }, error: null })).db, audio }, USER);
    expect(expectErr(await bad.readRetryAnswer(ANSWER)).kind).toBe('db_failed');
    const boom = expectErr(await eveningStoreFrom({ db: fakeDb(() => 'throw').db, audio }, USER).readRetryAnswer(ANSWER));
    expect(boom.kind).toBe('db_failed');
    expect(JSON.stringify(boom)).not.toContain('secret');
  });

  it('(AC-T43-3) (TC-3) completeRetry (stt) writes transcribed, the transcript fields and failure null, only where status = failed', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ id: ANSWER }], error: null }));
    const wrote = expectOk(
      await eveningStoreFrom({ db, audio }, USER).completeRetry(ANSWER, {
        step: 'stt',
        transcript: 'I led the team',
        wordTimings: [{ word: 'I', startMs: 0, endMs: 100, confidence: null }],
        speechDurationMs: 100,
        sttProvider: 'groq',
      }),
    );
    expect(wrote).toBe(true);
    expect(updateValues(calls)).toEqual({
      status: 'transcribed',
      failure: null,
      transcript: 'I led the team',
      word_timings: [{ word: 'I', startMs: 0, endMs: 100, confidence: null }],
      speech_duration_ms: 100,
      stt_provider: 'groq',
    });
    expect(eqs(calls)).toEqual(expect.arrayContaining([['id', ANSWER], ['user_id', USER], ['status', 'failed']]));
  });

  it('(AC-T43-3) (TC-4) completeRetry (chunks) writes the restored status, the three chunk columns and failure null', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ id: ANSWER }], error: null }));
    await eveningStoreFrom({ db, audio }, USER).completeRetry(ANSWER, {
      step: 'chunks',
      status: 'diagnosed',
      hits: { hits: [{ target: 'led the team', level: 'full', matchedText: 'led the team' }], targetCount: 1, fullHitCount: 1 },
    });
    expect(updateValues(calls)).toEqual({
      status: 'diagnosed',
      failure: null,
      chunk_hits: [{ target: 'led the team', level: 'full', matchedText: 'led the team' }],
      chunk_target_count: 1,
      chunk_full_hit_count: 1,
    });
    expect(eqs(calls)).toEqual(expect.arrayContaining([['status', 'failed']]));
  });

  it('(AC-T43-3) (TC-4) completeRetry reports 0 rows as false and an error as db_failed', async () => {
    const lost = fakeDb(() => ({ data: [], error: null }));
    const write = { step: 'chunks', status: 'transcribed', hits: { hits: [], targetCount: 0, fullHitCount: 0 } } as const;
    expect(expectOk(await eveningStoreFrom({ db: lost.db, audio }, USER).completeRetry(ANSWER, write))).toBe(false);
    const boom = fakeDb(() => 'throw');
    expect(expectErr(await eveningStoreFrom({ db: boom.db, audio }, USER).completeRetry(ANSWER, write)).kind).toBe('db_failed');
  });

  it('(AC-T43-4) (TC-5) failRetry replaces only failure, where status = failed; 0 rows → false', async () => {
    const hit = fakeDb(() => ({ data: [{ id: ANSWER }], error: null }));
    const next: AnswerFailure = { ...FAILURE, attempt: 3 };
    expect(expectOk(await eveningStoreFrom({ db: hit.db, audio }, USER).failRetry(ANSWER, next))).toBe(true);
    expect(updateValues(hit.calls)).toEqual({ failure: next });
    expect(eqs(hit.calls)).toEqual(expect.arrayContaining([['id', ANSWER], ['user_id', USER], ['status', 'failed']]));

    const miss = fakeDb(() => ({ data: [], error: null }));
    expect(expectOk(await eveningStoreFrom({ db: miss.db, audio }, USER).failRetry(ANSWER, next))).toBe(false);
  });
});
