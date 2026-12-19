import { AnswerIdSchema, CardIdSchema } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createSupabaseApiClient } from './index';
import type { AuthLike } from './index';

const USER_ID = '8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31';
const FUNCTIONS = 'https://x.test/functions/v1/api';
const ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');
const CARD_ID = CardIdSchema.parse('00000000-0000-4000-8000-00000000000a');

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function setup(respond: () => Response) {
  const fetchFake = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(respond()));
  const auth: AuthLike = {
    getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID, email: 'a@example.com' } } }, error: null })),
    signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  };
  const client = createSupabaseApiClient(auth, { fetch: fetchFake, getAccessToken: () => Promise.resolve('fake-token') }, { functionsUrl: FUNCTIONS, restUrl: 'https://x.test/rest/v1', publishableKey: 'pk-fake' });
  return { client, fetchFake };
}

const cardBody = {
  id: CARD_ID,
  chunk: 'spend my evenings',
  meaningZh: '把晚上時間花在',
  exampleEn: null,
  synonyms: [],
  sourceSentence: null,
  sourceType: 'evening',
  schedule: { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null },
  priorityNew: true,
  ttsPath: null,
  generatedBy: null,
  createdAt: '2026-11-29T13:00:00Z',
  masteredAt: null,
};

describe('supabase api client: upgradeEvening (T-040b)', () => {
  it('(AC-T40-8) (TC-8) POSTs { answerId, chunkIndexes } to /evening/upgrade and parses the items', async () => {
    const { client, fetchFake } = setup(() => json(200, { answerId: ANSWER_ID, items: [{ index: 0, card: cardBody, alreadyCollected: false }] }));
    const r = await client.upgradeEvening({ answerId: ANSWER_ID, chunkIndexes: [0] });
    expect(r.ok && r.value.items.map((i) => [i.index, i.alreadyCollected])).toEqual([[0, false]]);
    const [url, init] = fetchFake.mock.calls[0] ?? [];
    expect(url).toBe(`${FUNCTIONS}/evening/upgrade`);
    expect(init?.method).toBe('POST');
    const sent = init?.body;
    expect(typeof sent === 'string' ? JSON.parse(sent) : null).toEqual({ answerId: ANSWER_ID, chunkIndexes: [0] });
  });

  it('(AC-T40-8) (TC-8) an empty selection is a valid request', async () => {
    const { client, fetchFake } = setup(() => json(200, { answerId: ANSWER_ID, items: [] }));
    const r = await client.upgradeEvening({ answerId: ANSWER_ID, chunkIndexes: [] });
    expect(r.ok && r.value.items).toEqual([]);
    expect(fetchFake).toHaveBeenCalledTimes(1);
  });

  it('(AC-T40-10) (TC-9) a server error body becomes the matching AppError', async () => {
    const { client } = setup(() => json(500, { error: { kind: 'db_failed', message: 'x', retryable: true } }));
    const r = await client.upgradeEvening({ answerId: ANSWER_ID, chunkIndexes: [1] });
    expect(!r.ok && r.error.kind).toBe('db_failed');
  });

  it('(AC-T40-10) (TC-9) a response with an unexpected shape is an internal error', async () => {
    const { client } = setup(() => json(200, { answerId: ANSWER_ID, items: [], selected_upgrade_indexes: [] }));
    const r = await client.upgradeEvening({ answerId: ANSWER_ID, chunkIndexes: [] });
    expect(!r.ok && r.error.kind).toBe('internal');
  });
});
