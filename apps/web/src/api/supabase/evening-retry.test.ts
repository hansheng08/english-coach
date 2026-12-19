import { AnswerIdSchema } from '@english-coach/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTestApiClient } from '../test/fakes';
import { createSupabaseApiClient } from './index';
import type { AuthLike } from './index';

const USER_ID = '8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31';
const FUNCTIONS = 'https://x.test/functions/v1/api';
const ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(respond: () => Response) {
  const fetchFake = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(respond()));
  const getAccessToken = vi.fn(() => Promise.resolve('fake-token'));
  const auth: AuthLike = {
    getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID, email: 'a@example.com' } } }, error: null })),
    signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  };
  const client = createSupabaseApiClient(auth, { fetch: fetchFake, getAccessToken }, { functionsUrl: FUNCTIONS, restUrl: 'https://x.test/rest/v1', publishableKey: 'pk-fake' });
  return { client, fetchFake, getAccessToken };
}

describe('supabase api client: retryAnswer (T-043b)', () => {
  it('(AC-T43-13) (TC-14) POSTs /retry/:answerId through the injected fetch with the injected token; the global fetch is never called', async () => {
    const globalFetch = vi.fn<typeof globalThis.fetch>(() => Promise.reject(new Error('global fetch must not be used')));
    vi.stubGlobal('fetch', globalFetch);
    const { client, fetchFake, getAccessToken } = setup(() => json(200, { step: 'stt', result: { answerId: ANSWER_ID, transcript: 'I fixed it.' } }));
    const r = await client.retryAnswer(ANSWER_ID);
    expect(r.ok && r.value.step === 'stt' && r.value.result.transcript).toBe('I fixed it.');
    const [url, init] = fetchFake.mock.calls[0] ?? [];
    expect(url).toBe(`${FUNCTIONS}/retry/${ANSWER_ID}`);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fake-token');
    expect(getAccessToken).toHaveBeenCalled();
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('(AC-T43-13) (TC-14) a 429 body keeps the remaining seconds; a response with an unexpected shape is an internal error', async () => {
    const limited = setup(() => json(429, { error: { kind: 'rate_limited', provider: 'groq', capability: 'stt', message: 'x', retryable: true, retryAfterSec: 12 } }));
    const early = await limited.client.retryAnswer(ANSWER_ID);
    expect(!early.ok && early.error.kind === 'rate_limited' && early.error.retryAfterSec).toBe(12);
    const odd = setup(() => json(200, { step: 'upload', result: {} }));
    const bad = await odd.client.retryAnswer(ANSWER_ID);
    expect(!bad.ok && bad.error.kind).toBe('internal');
  });

  it('(AC-T43-13) (TC-14) the test factory leaves retryAnswer unstubbed: internal error with "not stubbed:"', async () => {
    const r = await makeTestApiClient().retryAnswer(ANSWER_ID);
    expect(!r.ok && r.error.kind).toBe('internal');
    expect(!r.ok && r.error.message).toContain('not stubbed:');
  });
});
