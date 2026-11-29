import { SettingsResponseSchema } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createSupabaseApiClient } from './index';
import supabaseSource from './index.ts?raw';
import type { AuthLike } from './index';

const USER_ID = '8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31';

function fakeAuth(overrides: Partial<AuthLike> = {}) {
  const base: AuthLike = {
    getSession: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID, email: 'a@example.com' } } }, error: null })),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  };
  return { ...base, ...overrides };
}

describe('supabase api client', () => {
  it('(AC-T18-5) (TC-8) wrong credentials → unauthenticated', async () => {
    const auth = fakeAuth({
      signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: { message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' } })),
    });
    const r = await createSupabaseApiClient(auth).signInWithPassword('a@example.com', 'bad');
    expect(!r.ok && r.error.kind).toBe('unauthenticated');
  });

  it('(AC-T18-5) (TC-8) network failure (thrown or error object) → internal', async () => {
    const thrown = fakeAuth({ signInWithPassword: vi.fn(() => Promise.reject(new Error('Failed to fetch'))) });
    const errored = fakeAuth({
      signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: { message: 'fetch failed', status: 0 } })),
    });
    const a = await createSupabaseApiClient(thrown).signInWithPassword('a@example.com', 'x');
    const b = await createSupabaseApiClient(errored).signInWithPassword('a@example.com', 'x');
    expect(!a.ok && a.error.kind).toBe('internal');
    expect(!b.ok && b.error.kind).toBe('internal');
  });

  it('(AC-T18-5) (TC-8) success → ok with userId and email, only signInWithPassword is called', async () => {
    const auth = fakeAuth();
    const r = await createSupabaseApiClient(auth).signInWithPassword('a@example.com', 'x');
    expect(r.ok && { id: r.value.userId, email: r.value.email }).toEqual({ id: USER_ID, email: 'a@example.com' });
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'a@example.com', password: 'x' });
    expect(Object.keys(auth).sort()).toEqual(['getSession', 'signInWithPassword', 'signOut']);
  });

  it('(AC-T18-5) (TC-8) getSession: no session → ok(null); a session → ok(identity); a non-UUID user id → internal', async () => {
    const none = await createSupabaseApiClient(fakeAuth()).getSession();
    expect(none).toEqual({ ok: true, value: null });
    const some = await createSupabaseApiClient(
      fakeAuth({ getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID } } }, error: null })) }),
    ).getSession();
    expect(some.ok && some.value?.email).toBe('');
    const bad = await createSupabaseApiClient(
      fakeAuth({ getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: 'not-a-uuid' } } }, error: null })) }),
    ).getSession();
    expect(!bad.ok && bad.error.kind).toBe('internal');
  });

  it('(AC-T18-5) (TC-8) signOut maps failures to internal', async () => {
    const ok = await createSupabaseApiClient(fakeAuth()).signOut();
    const failed = await createSupabaseApiClient(fakeAuth({ signOut: vi.fn(() => Promise.resolve({ error: { message: 'x' } })) })).signOut();
    expect(ok.ok).toBe(true);
    expect(!failed.ok && failed.error.kind).toBe('internal');
  });

  it('(AC-T20-15) (TC-22) getSettings and saveSettings use only the injected fetch and token, and parse the response', async () => {
    const body = SettingsResponseSchema.parse({ settings: {}, slotStart: {}, paidUsageThisMonthNtd: 7 });
    const seen: { url: string; method: string | undefined; auth: string | null; body: unknown }[] = [];
    const fetchSpy = vi.fn((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seen.push({ url, method: init?.method, auth: new Headers(init?.headers).get('Authorization'), body: init?.body });
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const client = createSupabaseApiClient(fakeAuth(), { fetch: fetchSpy, getAccessToken: () => Promise.resolve('fake-token') }, { functionsUrl: 'https://x.test/api' });
    const got = await client.getSettings();
    const saved = await client.saveSettings({ cards: { prefetch: false } });
    expect(got.ok && got.value.paidUsageThisMonthNtd).toBe(7);
    expect(saved.ok).toBe(true);
    expect(seen.map((s) => `${s.method ?? ''} ${s.url} ${s.auth ?? ''}`)).toEqual([
      'GET https://x.test/api/settings Bearer fake-token',
      'POST https://x.test/api/settings Bearer fake-token',
    ]);
    expect(seen[1]?.body).toBe(JSON.stringify({ cards: { prefetch: false } }));
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('(AC-T20-15) a signed-out user and a server validation error map to AppError', async () => {
    const noToken = createSupabaseApiClient(fakeAuth(), { fetch: vi.fn(), getAccessToken: () => Promise.resolve(null) });
    const a = await noToken.getSettings();
    expect(!a.ok && a.error.kind).toBe('unauthenticated');
    const bad = new Response(JSON.stringify({ error: { kind: 'validation', message: 'bad', retryable: false, issues: [{ path: 'srs.step_days.1', message: 'x' }] } }), { status: 400 });
    const withError = createSupabaseApiClient(fakeAuth(), { fetch: () => Promise.resolve(bad), getAccessToken: () => Promise.resolve('t') });
    const b = await withError.saveSettings({});
    expect(!b.ok && b.error.kind === 'validation' && b.error.issues[0]?.path).toBe('srs.step_days.1');
  });

  it('(AC-T20-22) (TC-31) storage_failed without op is restored as op download, keeping message and retryable', async () => {
    const res = new Response(JSON.stringify({ error: { kind: 'storage_failed', message: 'storage down', retryable: true } }), { status: 502 });
    const client = createSupabaseApiClient(fakeAuth(), { fetch: () => Promise.resolve(res), getAccessToken: () => Promise.resolve('t') });
    const r = await client.getSettings();
    expect(!r.ok && r.error.kind === 'storage_failed' && { op: r.error.op, message: r.error.message }).toEqual({ op: 'download', message: 'storage down' });
    expect(supabaseSource).toContain('op 不跨網路，不得依 op 分支');
  });
});
