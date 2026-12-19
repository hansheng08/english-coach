import { AnswerIdSchema, QuestionIdSchema } from '@english-coach/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTestApiClient } from '../test/fakes';
import { createSupabaseApiClient } from './index';
import type { AuthLike } from './index';

const USER_ID = '8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31';
const FUNCTIONS = 'https://x.test/functions/v1/api';
const REST = 'https://x.test/rest/v1';
const ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');
const NO_SCRIPT_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e02');
const QUESTION_ID = QuestionIdSchema.parse('00000000-0000-4000-a000-000000000001');

afterEach(() => {
  vi.restoreAllMocks();
});

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function setup(respond: (url: string) => Response) {
  const fetchFake = vi.fn<typeof globalThis.fetch>((input) => Promise.resolve(respond(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)));
  const auth: AuthLike = {
    getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID, email: 'a@example.com' } } }, error: null })),
    signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  };
  const client = createSupabaseApiClient(auth, { fetch: fetchFake, getAccessToken: () => Promise.resolve('fake-token') }, { functionsUrl: FUNCTIONS, restUrl: REST, publishableKey: 'pk-fake' });
  const urls = (): string[] => fetchFake.mock.calls.map(([input]) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url));
  return { client, fetchFake, urls };
}

const chunk = (text: string, senior: number) => ({ chunk: text, meaning_zh: '意思', example_en: `I ${text}.`, senior_index: senior });
const UPGRADE_CHUNKS = [chunk('spend my evenings', 0), chunk('keep my speaking sharp', 1), chunk('practice every day', 1)];
/** 存在資料庫的 `diagnosis`（不含 `upgrade_chunks`）；`extra` 放 `selected_upgrade_indexes`。 */
const diagnosisOf = (extra: Record<string, unknown>) => ({
  marks: [],
  senior: [
    { text: 'I spend my evenings practicing.', source: null },
    { text: 'It helps me keep my speaking sharp.', source: null },
  ],
  stats: { pause_count: 1, filler_count: 0, wpm: 80, filler_candidates: { rules: 'filler-rules-v1', basis: 'none', count: 0, items: [] } },
  ...extra,
});
const row = (over: Record<string, unknown> = {}) => ({
  question_id: QUESTION_ID,
  kind: 'first',
  status: 'diagnosed',
  diagnosis: diagnosisOf({ selected_upgrade_indexes: [2, 0] }),
  upgrade_chunks: UPGRADE_CHUNKS,
  ...over,
});

describe('supabase api client: readEveningRetellSource (T-042a)', () => {
  it('(AC-T42-9) (TC-9) reads the signed-in user\'s own first answer through deps.fetch with the fake token', async () => {
    const { client, fetchFake, urls } = setup(() => json(200, [row()]));
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const r = await client.readEveningRetellSource(ANSWER_ID);
    expect(r.ok && r.value).toEqual({
      questionId: QUESTION_ID,
      senior: ['I spend my evenings practicing.', 'It helps me keep my speaking sharp.'],
      upgradeChunks: UPGRADE_CHUNKS,
      selectedUpgradeIndexes: [0, 2], // 遞增
    });
    expect(urls()[0]).toContain(`/evening_answer?select=question_id,kind,status,diagnosis,upgrade_chunks&id=eq.${ANSWER_ID}&user_id=eq.${USER_ID}`);
    const init = fetchFake.mock.calls[0]?.[1];
    expect(JSON.stringify(init?.headers)).toContain('fake-token');
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('(AC-T42-9) (TC-9) no row, someone else\'s row, a no_script row or an undiagnosed row all give null', async () => {
    for (const body of [[], [row({ kind: 'no_script' })], [row({ status: 'transcribed' })], [row({ status: 'failed' })]]) {
      const r = await setup(() => json(200, body)).client.readEveningRetellSource(ANSWER_ID);
      expect(r).toEqual({ ok: true, value: null });
    }
  });

  it('(AC-T42-9) (TC-9) a row without selected_upgrade_indexes (upgrade never pressed) gives []; out-of-range and duplicate indexes are dropped', async () => {
    const none = await setup(() => json(200, [row({ diagnosis: diagnosisOf({}) })])).client.readEveningRetellSource(ANSWER_ID);
    expect(none.ok && none.value?.selectedUpgradeIndexes).toEqual([]);
    const messy = await setup(() => json(200, [row({ diagnosis: diagnosisOf({ selected_upgrade_indexes: [1, 1, 9, 0] }) })])).client.readEveningRetellSource(ANSWER_ID);
    expect(messy.ok && messy.value?.selectedUpgradeIndexes).toEqual([0, 1]);
  });

  it('(AC-T42-9) (TC-9) a malformed row is an internal error', async () => {
    const bad = await setup(() => json(200, [row({ upgrade_chunks: 'x' })])).client.readEveningRetellSource(ANSWER_ID);
    expect(!bad.ok && bad.error.kind).toBe('internal');
    const badIndexes = await setup(() => json(200, [row({ diagnosis: { senior: [{ text: 'A.', source: null }], selected_upgrade_indexes: 'x' } })])).client.readEveningRetellSource(ANSWER_ID);
    expect(!badIndexes.ok && badIndexes.error.kind).toBe('internal');
  });
});

describe('supabase api client: chunksEveningAnswer (T-042a)', () => {
  const body = { answerId: NO_SCRIPT_ID, kind: 'no_script', hits: [{ target: 'spend my evenings', level: 'full', matchedText: 'spend my evenings' }], score: 2, targetCount: 1, fullHitCount: 1 };

  it('(AC-T42-9) (TC-9) POSTs to /evening/answers/:id/chunks with no body, through deps.fetch with the fake token, and parses ChunkHits', async () => {
    const { client, fetchFake } = setup(() => json(200, body));
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const r = await client.chunksEveningAnswer(NO_SCRIPT_ID);
    expect(r.ok && r.value.answerId).toBe(NO_SCRIPT_ID);
    const [url, init] = fetchFake.mock.calls[0] ?? [];
    expect(url).toBe(`${FUNCTIONS}/evening/answers/${NO_SCRIPT_ID}/chunks`);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBeUndefined();
    expect(JSON.stringify(init?.headers)).toContain('fake-token');
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('(AC-T42-9) (TC-9) a 500 keeps its kind and a bad shape is internal', async () => {
    const failed = await setup(() => json(500, { error: { kind: 'db_failed', message: 'x', retryable: true } })).client.chunksEveningAnswer(NO_SCRIPT_ID);
    expect(!failed.ok && failed.error.kind).toBe('db_failed');
    const bad = await setup(() => json(200, { answerId: 'x' })).client.chunksEveningAnswer(NO_SCRIPT_ID);
    expect(!bad.ok && bad.error.kind).toBe('internal');
  });
});

describe('api test factory (T-042a)', () => {
  it('(AC-T42-9) (TC-9) makeTestApiClient() answers not stubbed: for the two new methods', async () => {
    const client = makeTestApiClient();
    const read = await client.readEveningRetellSource(ANSWER_ID);
    const chunks = await client.chunksEveningAnswer(NO_SCRIPT_ID);
    expect(!read.ok && read.error.kind).toBe('internal');
    expect(!read.ok && read.error.message).toMatch(/^not stubbed:/u);
    expect(!chunks.ok && chunks.error.kind).toBe('internal');
    expect(!chunks.ok && chunks.error.message).toMatch(/^not stubbed:/u);
  });
});
