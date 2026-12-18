import { AnswerIdSchema } from '@english-coach/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTestApiClient } from '../test/fakes';
import { createSupabaseApiClient } from './index';
import type { AuthLike } from './index';

const USER_ID = '8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31';
const NO_SCRIPT_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e02');

afterEach(() => {
  vi.restoreAllMocks();
});

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function setup(respond: () => Response) {
  const fetchFake = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(respond()));
  const auth: AuthLike = {
    getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID, email: 'a@example.com' } } }, error: null })),
    signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  };
  const client = createSupabaseApiClient(auth, { fetch: fetchFake, getAccessToken: () => Promise.resolve('fake-token') }, { functionsUrl: 'https://x.test/functions/v1/api', restUrl: 'https://x.test/rest/v1', publishableKey: 'pk-fake' });
  return { client, fetchFake };
}

const hits = [{ target: 'spend my evenings', level: 'full', matchedText: 'spend my evenings' }];
const row = (over: Record<string, unknown> = {}) => ({
  kind: 'no_script',
  chunk_hits: hits,
  chunk_target_count: 1,
  chunk_full_hit_count: 1,
  stt_provider: 'groq',
  ...over,
});

describe('supabase api client: readEveningChunkResult (T-042b)', () => {
  it('(AC-T42-16) (TC-17) reads the signed-in user\'s own row through deps.fetch with the fake token and never touches the global fetch', async () => {
    const { client, fetchFake } = setup(() => json(200, [row()]));
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const r = await client.readEveningChunkResult(NO_SCRIPT_ID);
    expect(r.ok && r.value).toEqual({ hits, targetCount: 1, fullHitCount: 1, sttProvider: 'groq' });
    const [input, init] = fetchFake.mock.calls[0] ?? [];
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    expect(url).toContain(`/evening_answer?select=kind,chunk_hits,chunk_target_count,chunk_full_hit_count,stt_provider&id=eq.${NO_SCRIPT_ID}&user_id=eq.${USER_ID}`);
    expect(JSON.stringify(init?.headers)).toContain('fake-token');
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('(AC-T42-16) (TC-17) a row that was never scored has null hits; no row or a first answer gives null', async () => {
    const unscored = await setup(() => json(200, [row({ chunk_hits: null, chunk_target_count: null, chunk_full_hit_count: null })])).client.readEveningChunkResult(NO_SCRIPT_ID);
    expect(unscored.ok && unscored.value).toEqual({ hits: null, targetCount: null, fullHitCount: null, sttProvider: 'groq' });
    for (const body of [[], [row({ kind: 'first' })]]) {
      expect(await setup(() => json(200, body)).client.readEveningChunkResult(NO_SCRIPT_ID)).toEqual({ ok: true, value: null });
    }
  });

  it('(AC-T42-16) (TC-17) a malformed row is an internal error', async () => {
    const bad = await setup(() => json(200, [row({ chunk_hits: 'x' })])).client.readEveningChunkResult(NO_SCRIPT_ID);
    expect(!bad.ok && bad.error.kind).toBe('internal');
    const badCount = await setup(() => json(200, [row({ chunk_target_count: -1 })])).client.readEveningChunkResult(NO_SCRIPT_ID);
    expect(!badCount.ok && badCount.error.kind).toBe('internal');
  });

  it('(AC-T42-16) (TC-17) makeTestApiClient() answers not stubbed: for the new method', async () => {
    const r = await makeTestApiClient().readEveningChunkResult(NO_SCRIPT_ID);
    expect(!r.ok && r.error.kind).toBe('internal');
    expect(!r.ok && r.error.message).toMatch(/^not stubbed:/u);
  });
});
