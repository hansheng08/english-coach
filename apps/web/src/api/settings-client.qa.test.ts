import { NtdSchema, SettingsSchema, SlotStartSchema } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createSupabaseApiClient, type AuthLike } from './supabase';

// QA probes for T-020 AC-T20-15 (TC-22): the supabase ApiClient settings methods use only the injected fetch and token.
const FUNCTIONS = 'https://qa-project.supabase.co/functions/v1/api';
const body = { settings: SettingsSchema.parse({}), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(5) };
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

function auth(): AuthLike {
  return {
    getSession: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  };
}

function client(response: () => Promise<Response>, token: () => Promise<string | null> = () => Promise.resolve('fake-token')) {
  const fetchImpl = vi.fn<typeof fetch>(() => response());
  const globalFetch = vi.fn<typeof fetch>(() => Promise.reject(new Error('global fetch must not be used')));
  vi.stubGlobal('fetch', globalFetch);
  const c = createSupabaseApiClient(auth(), { fetch: fetchImpl, getAccessToken: token }, { functionsUrl: FUNCTIONS });
  return { c, fetchImpl, globalFetch };
}

describe('QA T-020 supabase ApiClient settings', () => {
  it('(AC-T20-15) (TC-22) getSettings is a GET /settings with the Bearer token and no body; the global fetch is never used', async () => {
    const { c, fetchImpl, globalFetch } = client(() => Promise.resolve(json(200, body)));
    const r = await c.getSettings();
    expect(r.ok && r.value.paidUsageThisMonthNtd).toBe(5);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${FUNCTIONS}/settings`);
    expect(init?.method).toBe('GET');
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fake-token');
    expect(globalFetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('(AC-T20-15) (TC-22) saveSettings is a POST /settings with the patch as JSON and the same token', async () => {
    const { c, fetchImpl } = client(() => Promise.resolve(json(200, body)));
    const patch = { llm: { model: 'gemini-3.8-flash' as const }, paid: { consent: true, monthly_cap_ntd: NtdSchema.parse(0) } };
    const r = await c.saveSettings(patch);
    expect(r.ok).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${FUNCTIONS}/settings`);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fake-token');
    expect(JSON.parse(typeof init?.body === 'string' ? init.body : '')).toEqual(patch);
    vi.unstubAllGlobals();
  });

  it('(AC-T20-15) (TC-22) no token means unauthenticated without any request; a token source that throws is internal', async () => {
    const none = client(() => Promise.resolve(json(200, body)), () => Promise.resolve(null));
    const a = await none.c.getSettings();
    expect(!a.ok && a.error.kind).toBe('unauthenticated');
    const b = await none.c.saveSettings({});
    expect(!b.ok && b.error.kind).toBe('unauthenticated');
    expect(none.fetchImpl).not.toHaveBeenCalled();
    const broken = client(() => Promise.resolve(json(200, body)), () => Promise.reject(new Error('store broken')));
    const c = await broken.c.getSettings();
    expect(!c.ok && c.error.kind).toBe('internal');
    expect(broken.fetchImpl).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('(AC-T20-15) (TC-22) a 400 validation body keeps its issues and paths; other error bodies keep their kind; a wrong-shaped success or a throwing fetch is internal', async () => {
    const issues = [{ path: 'srs.step_days.2', message: 'step_days must be strictly increasing' }];
    const v = client(() => Promise.resolve(json(400, { error: { kind: 'validation', message: 'invalid request', retryable: false, issues } })));
    const r = await v.c.saveSettings({});
    expect(!r.ok && r.error.kind === 'validation' && r.error.issues).toEqual(issues);
    const unauth = await client(() => Promise.resolve(json(401, { error: { kind: 'unauthenticated', message: 'no', retryable: false } }))).c.getSettings();
    expect(!unauth.ok && unauth.error.kind).toBe('unauthenticated');
    const shape = await client(() => Promise.resolve(json(200, { settings: {} }))).c.getSettings();
    expect(!shape.ok && shape.error.kind).toBe('internal');
    const html = await client(() => Promise.resolve(new Response('<html>bad gateway</html>', { status: 502 }))).c.getSettings();
    expect(!html.ok && html.error.kind).toBe('internal');
    const thrown = await client(() => Promise.reject(new Error('offline'))).c.saveSettings({});
    expect(!thrown.ok && thrown.error.kind).toBe('internal');
    vi.unstubAllGlobals();
  });
});
