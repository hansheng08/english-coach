import { AnswerIdSchema, QuestionIdSchema, StoragePathSchema, UserIdSchema } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanDbClient, PlanQuery } from './client.ts';
import { eveningStoreFrom, type AnswerInsert, type EveningDbClient } from './evening-store.ts';

// QA probes for T-037a EveningStore (AC-T37-5, AC-T37-6, AC-T37-9, AC-T37-12). Fake PostgREST client; low-entropy ids.
const USER = UserIdSchema.parse('00000000-0000-4000-8000-000000000037');
const OTHER = '00000000-0000-4000-8000-0000000000ee';
const ANSWER = AnswerIdSchema.parse('00000000-0000-4000-8000-0000000000c3');
const QUESTION = QuestionIdSchema.parse('00000000-0000-4000-8000-0000000000b2');
const PATH = StoragePathSchema.parse(`${USER}/evening/00000000-0000-4000-8000-0000000000a1.webm`);

type Call = { readonly table: string; readonly method: string; readonly args: readonly unknown[] };

function fakeDb(respond: (table: string) => DbResponse<unknown>): { readonly db: PlanDbClient; readonly calls: Call[] } {
  const calls: Call[] = [];
  const query = (table: string): PlanQuery => {
    const record =
      (method: string) =>
      (...args: unknown[]): PlanQuery => {
        calls.push({ table, method, args });
        return q;
      };
    const q: PlanQuery = {
      then: (onfulfilled, onrejected) => Promise.resolve(respond(table)).then(onfulfilled, onrejected),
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
    calls.push({ table, method: 'from', args: [table] });
    return q;
  };
  return { db: { from: query }, calls };
}

const noAudio: EveningDbClient['audio'] = { download: () => Promise.resolve({ data: null, error: { message: 'unused' } }) };
const shape = (calls: readonly Call[], table: string) => calls.filter((c) => c.table === table).map((c) => [c.method, ...c.args]);

/** Columns `authenticated` may insert into evening_answer, read from the T-006 migration (the real DB grant). */
function insertGrant(): readonly string[] {
  const sql = readFileSync(new URL('../../../migrations/20261124160000_t006_attempts_answers_checkins_metrics.sql', import.meta.url), 'utf8');
  const m = /grant insert \(([^)]*)\) on table public\.evening_answer to authenticated/.exec(sql);
  if (m === null) throw new Error('insert grant for evening_answer not found');
  return (m[1] ?? '').split(',').map((s) => s.trim());
}

const TRANSCRIBED: AnswerInsert = {
  status: 'transcribed',
  questionId: QUESTION,
  kind: 'first',
  audioPath: PATH,
  transcript: 'qa words',
  wordTimings: [{ word: 'qa', startMs: 0, endMs: 10, confidence: null }],
  speechDurationMs: 10,
  sttProvider: 'groq',
};
const FAILURE = { step: 'stt', error: { kind: 'timeout', message: 'qa', retryable: true }, failed_at: '2026-12-05T12:00:00.000Z', attempt: 1 } as const;
const FAILED: AnswerInsert = { status: 'failed', questionId: QUESTION, kind: 'no_script', audioPath: PATH, failure: FAILURE };

describe('T-037a QA: EveningStore queries (AC-T37-9, AC-T37-12)', () => {
  it('(QA-T37-16) (AC-T37-9) (AC-T37-12) findByPath filters by own user_id and the exact audio_path, earliest created_at first, one row', async () => {
    const { db, calls } = fakeDb(() => ({ data: [], error: null }));
    expect(expectOk(await eveningStoreFrom({ db, audio: noAudio }, USER).findByPath(PATH))).toBeNull();
    const q = shape(calls, 'evening_answer');
    expect(q).toContainEqual(['eq', 'user_id', USER]);
    expect(q).toContainEqual(['eq', 'audio_path', PATH]);
    expect(q).toContainEqual(['order', 'created_at', { ascending: true }]);
    expect(q).toContainEqual(['limit', 1]);
    const select = q.find((c) => c[0] === 'select');
    for (const col of ['id', 'status', 'transcript']) expect(String(select?.[1])).toContain(col);
  });

  it('(QA-T37-17) (AC-T37-12) findByPath maps transcribed and diagnosed rows with their transcript; a transcribed row without transcript or an uploaded row is an error', async () => {
    for (const status of ['transcribed', 'diagnosed'] as const) {
      const { db } = fakeDb(() => ({ data: [{ id: ANSWER, status, transcript: 'kept' }], error: null }));
      expect(expectOk(await eveningStoreFrom({ db, audio: noAudio }, USER).findByPath(PATH))).toEqual({ status, id: ANSWER, transcript: 'kept' });
    }
    for (const row of [{ id: ANSWER, status: 'transcribed', transcript: null }, { id: ANSWER, status: 'uploaded', transcript: null }, { id: 'nope', status: 'failed', transcript: null }]) {
      const { db } = fakeDb(() => ({ data: [row], error: null }));
      expect(expectErr(await eveningStoreFrom({ db, audio: noAudio }, USER).findByPath(PATH)).kind).toBe('internal');
    }
  });

  it('(QA-T37-18) (AC-T37-9) (AC-T37-13) questionReadable asks for that question id and only bank or own questions, with no retired or tonight filter; empty is false, one row is true', async () => {
    const rows: unknown[] = [];
    const { db, calls } = fakeDb(() => ({ data: rows, error: null }));
    const store = eveningStoreFrom({ db, audio: noAudio }, USER);
    expect(expectOk(await store.questionReadable(QUESTION))).toBe(false);
    const q = shape(calls, 'question');
    expect(q).toContainEqual(['eq', 'id', QUESTION]);
    expect(q).toContainEqual(['or', `user_id.is.null,user_id.eq.${USER}`]);
    expect(JSON.stringify(q)).not.toContain(OTHER);
    // AC-T37-13: a retired but readable question is still accepted, so the lookup must not filter on retired or plan date.
    expect(JSON.stringify(q)).not.toMatch(/retired|plan_date|tonight/);
    rows.push({ id: QUESTION });
    expect(expectOk(await store.questionReadable(QUESTION))).toBe(true);
  });
});

describe('T-037a QA: EveningStore writes and storage (AC-T37-5, AC-T37-6, AC-T37-9)', () => {
  it('(QA-T37-19) (AC-T37-5) (AC-T37-9) a transcribed insert writes exactly the decided columns, all inside the real authenticated insert grant, and returns the db id', async () => {
    const { db, calls } = fakeDb(() => ({ data: { id: ANSWER }, error: null }));
    expect(expectOk(await eveningStoreFrom({ db, audio: noAudio }, USER).insert(TRANSCRIBED))).toBe(ANSWER);
    const ins = calls.filter((c) => c.method === 'insert');
    expect(ins).toHaveLength(1);
    expect(ins[0]?.table).toBe('evening_answer');
    expect(ins[0]?.args[0]).toStrictEqual({
      user_id: USER,
      question_id: QUESTION,
      kind: 'first',
      audio_path: PATH,
      status: 'transcribed',
      transcript: 'qa words',
      word_timings: [{ word: 'qa', startMs: 0, endMs: 10, confidence: null }],
      speech_duration_ms: 10,
      stt_provider: 'groq',
    });
    const grant = insertGrant();
    for (const col of Object.keys(ins[0]?.args[0] as object)) expect(grant).toContain(col);
    expect(shape(calls, 'evening_answer')).toContainEqual(['select', 'id']);
  });

  it('(QA-T37-20) (AC-T37-6) (AC-T37-9) a failed insert writes exactly user, question, kind, path, status failed and failure, all inside the insert grant (no id)', async () => {
    const { db, calls } = fakeDb(() => ({ data: { id: ANSWER }, error: null }));
    expect(expectOk(await eveningStoreFrom({ db, audio: noAudio }, USER).insert(FAILED))).toBe(ANSWER);
    const row = calls.find((c) => c.method === 'insert')?.args[0];
    expect(row).toStrictEqual({ user_id: USER, question_id: QUESTION, kind: 'no_script', audio_path: PATH, status: 'failed', failure: FAILURE });
    const grant = insertGrant();
    for (const col of Object.keys(row as object)) expect(grant).toContain(col);
    expect(grant).not.toContain('id');
  });

  it('(QA-T37-21) (AC-T37-9) download reads exactly the given path; a db error on insert is db_failed with only the operation and code', async () => {
    const asked: string[] = [];
    const audio: EveningDbClient['audio'] = {
      download: (p) => {
        asked.push(p);
        return Promise.resolve({ data: new Uint8Array([1, 2]), error: null });
      },
    };
    const { db } = fakeDb(() => ({ data: null, error: { code: '23514', message: `violates check for ${PATH} qa words` } }));
    const store = eveningStoreFrom({ db, audio }, USER);
    expect(expectOk(await store.download(PATH))).toEqual(new Uint8Array([1, 2]));
    expect(asked).toEqual([PATH]);
    const e = expectErr(await store.insert(TRANSCRIBED));
    expect(e).toStrictEqual({ kind: 'db_failed', message: 'insert evening_answer failed (23514)' });
  });

  it('(QA-T37-22) (AC-T37-7) (AC-T37-9) recordCall writes one provider_call row for the signed-in user', async () => {
    const { db, calls } = fakeDb(() => ({ data: null, error: null }));
    expectOk(await eveningStoreFrom({ db, audio: noAudio }, USER).recordCall({ capability: 'stt', provider: 'groq', model: null, tier: 'free', errorKind: 'timeout', latencyMs: 9 }));
    const ins = calls.filter((c) => c.method === 'insert');
    expect(ins).toHaveLength(1);
    expect(ins[0]?.table).toBe('provider_call');
    expect(ins[0]?.args[0]).toMatchObject({ user_id: USER, capability: 'stt', provider: 'groq' });
  });
});
