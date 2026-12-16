import { AnswerIdSchema, QuestionIdSchema, UserIdSchema, type AnswerFailure } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanDbClient, PlanQuery } from './client.ts';
import { eveningStoreFrom, type DiagnosisWrite } from './evening-store.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const ANSWER = AnswerIdSchema.parse('11111111-1111-4111-8111-111111111111');
const QUESTION = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');

type Call = { readonly table: string; readonly method: string; readonly args: readonly unknown[] };

function fakeDb(respond: (table: string) => DbResponse<unknown> | 'throw') {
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
  const db: PlanDbClient = { from: query };
  return { db, calls };
}

const audio = { download: () => Promise.resolve({ data: null, error: null }) };
const rawRow = (over: Record<string, unknown> = {}) => ({
  id: ANSWER,
  question_id: QUESTION,
  kind: 'first',
  status: 'transcribed',
  transcript: 'I led the team',
  word_timings: [],
  speech_duration_ms: 1200,
  stt_provider: 'groq',
  diagnosis: null,
  upgrade_chunks: null,
  llm_model: null,
  ...over,
});

const WRITE: DiagnosisWrite = {
  diagnosis: {
    marks: [],
    senior: [{ text: 'I led the team.', source: null }],
    stats: {
      pause_count: 1,
      filler_count: 2,
      wpm: 90.5,
      filler_candidates: { rules: 'filler-rules-v1', basis: 'punctuation_and_gaps', count: 0, items: [] },
    },
  },
  upgradeChunks: [],
  rewriteText: 'I led the team.',
  pauseCount: 1,
  fillerCount: 2,
  wpm: 90.5,
  llmModel: 'gemini-3.5-flash-lite',
};

describe('EveningStore diagnose methods (ARCHITECTURE §4.16.1; AC-T38-11)', () => {
  it('(AC-T38-6) (TC-1) readAnswer filters by id and user_id; a missing row is null', async () => {
    const { db, calls } = fakeDb(() => ({ data: rawRow(), error: null }));
    const store = eveningStoreFrom({ db, audio }, USER);
    const row = expectOk(await store.readAnswer(ANSWER));
    expect(row).toMatchObject({ id: ANSWER, kind: 'first', status: 'transcribed', questionId: QUESTION, speechDurationMs: 1200, sttProvider: 'groq' });
    expect(calls.some((c) => c.method === 'eq' && c.args[0] === 'user_id' && c.args[1] === USER)).toBe(true);
    expect(calls.some((c) => c.method === 'eq' && c.args[0] === 'id' && c.args[1] === ANSWER)).toBe(true);
    const none = eveningStoreFrom({ db: fakeDb(() => ({ data: null, error: null })).db, audio }, USER);
    expect(expectOk(await none.readAnswer(ANSWER))).toBeNull();
  });

  it('(AC-T38-8) (TC-4) an invalid row or a database error becomes db_failed without row text', async () => {
    const bad = eveningStoreFrom({ db: fakeDb(() => ({ data: rawRow({ status: 'weird' }), error: null })).db, audio }, USER);
    expect(expectErr(await bad.readAnswer(ANSWER)).kind).toBe('db_failed');
    const boom = eveningStoreFrom({ db: fakeDb(() => 'throw').db, audio }, USER);
    const e = expectErr(await boom.readAnswer(ANSWER));
    expect(e.kind).toBe('db_failed');
    expect(JSON.stringify(e)).not.toContain('secret');
  });

  it('(AC-T38-11) (TC-8) completeDiagnosis updates only where status is transcribed, for this user, in one write', async () => {
    const { db, calls } = fakeDb(() => ({ data: [rawRow({ status: 'diagnosed', llm_model: 'gemini-3.5-flash-lite' })], error: null }));
    const store = eveningStoreFrom({ db, audio }, USER);
    const row = expectOk(await store.completeDiagnosis(ANSWER, WRITE));
    expect(row?.status).toBe('diagnosed');
    const updates = calls.filter((c) => c.method === 'update');
    expect(updates).toHaveLength(1);
    expect(updates[0]?.args[0]).toEqual({
      status: 'diagnosed',
      diagnosis: WRITE.diagnosis,
      upgrade_chunks: [],
      rewrite_text: 'I led the team.',
      pause_count: 1,
      filler_count: 2,
      wpm: 90.5,
      llm_model: 'gemini-3.5-flash-lite',
    });
    const eqs = calls.filter((c) => c.method === 'eq').map((c) => [c.args[0], c.args[1]]);
    expect(eqs).toEqual(expect.arrayContaining([['id', ANSWER], ['user_id', USER], ['status', 'transcribed']]));
  });

  it('(AC-T38-11) (TC-8) completeDiagnosis and failDiagnosis return null / false when no row was updated', async () => {
    const store = eveningStoreFrom({ db: fakeDb(() => ({ data: [], error: null })).db, audio }, USER);
    expect(expectOk(await store.completeDiagnosis(ANSWER, WRITE))).toBeNull();
    const failure: AnswerFailure = {
      step: 'diagnose',
      error: { kind: 'timeout', message: 'slow', retryable: true },
      failed_at: '2026-12-03T00:00:00.000Z',
      attempt: 1,
    };
    expect(expectOk(await store.failDiagnosis(ANSWER, failure))).toBe(false);
  });

  it('(AC-T38-10) (TC-7) failDiagnosis writes status failed with the failure, conditioned on transcribed', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ id: ANSWER }], error: null }));
    const store = eveningStoreFrom({ db, audio }, USER);
    const failure: AnswerFailure = {
      step: 'diagnose',
      error: { kind: 'timeout', message: 'slow', retryable: true },
      failed_at: '2026-12-03T00:00:00.000Z',
      attempt: 1,
    };
    expect(expectOk(await store.failDiagnosis(ANSWER, failure))).toBe(true);
    expect(calls.find((c) => c.method === 'update')?.args[0]).toEqual({ status: 'failed', failure });
    const eqs = calls.filter((c) => c.method === 'eq').map((c) => [c.args[0], c.args[1]]);
    expect(eqs).toEqual(expect.arrayContaining([['id', ANSWER], ['user_id', USER], ['status', 'transcribed']]));
  });

  it('(AC-T38-9) (TC-5) the diagnosis write never sends chunk_key, filler_candidates columns or a hit count', async () => {
    const { db, calls } = fakeDb(() => ({ data: [], error: null }));
    await eveningStoreFrom({ db, audio }, USER).completeDiagnosis(ANSWER, WRITE);
    const values = calls.find((c) => c.method === 'update')?.args[0] as Record<string, unknown>;
    expect(Object.keys(values).sort()).toEqual(
      ['diagnosis', 'filler_count', 'llm_model', 'pause_count', 'rewrite_text', 'status', 'upgrade_chunks', 'wpm'],
    );
  });

  it('(AC-T38-9) (TC-5) readQuestionText reads a bank or own question; none → null', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ text: 'Tell me about yourself' }], error: null }));
    const store = eveningStoreFrom({ db, audio }, USER);
    expect(expectOk(await store.readQuestionText(QUESTION))).toBe('Tell me about yourself');
    expect(calls.some((c) => c.method === 'or' && String(c.args[0]).includes(`user_id.eq.${USER}`))).toBe(true);
    const none = eveningStoreFrom({ db: fakeDb(() => ({ data: [], error: null })).db, audio }, USER);
    expect(expectOk(await none.readQuestionText(QUESTION))).toBeNull();
  });
});
