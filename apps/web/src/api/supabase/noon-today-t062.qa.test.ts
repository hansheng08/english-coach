// QA 探針（T-062）：supabase 版 noonToday 的錯誤路徑與本體（AC-T62-1）。
import { describe, expect, it, vi } from 'vitest';
import { createSupabaseApiClient } from './index';
import type { AuthLike } from './index';

const FUNCTIONS = 'https://f.example/functions/v1/api';
const TODAY = '2026-12-03';

const auth: AuthLike = {
  getSession: () => Promise.resolve({ data: { session: null }, error: null }),
  signInWithPassword: () => Promise.resolve({ data: { session: null }, error: { message: 'no', status: 400, code: 'x' } }),
  signOut: () => Promise.resolve({ error: null }),
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function make(fetchImpl: typeof globalThis.fetch, getAccessToken: () => Promise<string | null> = () => Promise.resolve('k-qa-secret-qa-secret-qa-secret')) {
  const fetchFake = vi.fn<typeof globalThis.fetch>(fetchImpl);
  const client = createSupabaseApiClient(auth, { fetch: fetchFake, getAccessToken }, { functionsUrl: FUNCTIONS, restUrl: 'https://f.example/rest/v1' });
  return { client, fetchFake };
}

describe('T-062 QA: supabase noonToday (AC-T62-1)', () => {
  it('(QA-T62-25) (AC-T62-1) the body is exactly {"retry":false} / {"retry":true}, POST to /noon/today, no signal key when none is given', async () => {
    const { client, fetchFake } = make(() => Promise.resolve(json(200, { status: 'pending', planDate: TODAY })));
    await client.noonToday(false);
    await client.noonToday(true);
    const [a, b] = fetchFake.mock.calls;
    expect(a?.[0]).toBe(`${FUNCTIONS}/noon/today`);
    expect(a?.[1]?.method).toBe('POST');
    expect(a?.[1]?.body).toBe('{"retry":false}');
    expect(b?.[1]?.body).toBe('{"retry":true}');
    expect(a?.[1] !== undefined && 'signal' in a[1]).toBe(false);
    expect(a?.[1]?.headers).toMatchObject({ Authorization: 'Bearer k-qa-secret-qa-secret-qa-secret' });
  });

  it('(QA-T62-26) (AC-T62-1) server errors keep their kind; a rejected or aborted fetch and a throwing token reader are internal without throwing', async () => {
    const down = make(() => Promise.resolve(json(503, { error: { kind: 'unavailable', message: 'down', retryable: true } })));
    const r1 = await down.client.noonToday(true);
    expect(!r1.ok && r1.error.kind).toBe('unavailable');
    const aborted = make(() => Promise.reject(new DOMException('aborted', 'AbortError')));
    const r2 = await aborted.client.noonToday(true, AbortSignal.abort());
    expect(!r2.ok && r2.error.kind).toBe('internal');
    const tokenThrows = make(() => Promise.resolve(json(200, {})), () => Promise.reject(new Error('boom')));
    const r3 = await tokenThrows.client.noonToday(false);
    expect(!r3.ok && r3.error.kind).toBe('internal');
    expect(tokenThrows.fetchFake).not.toHaveBeenCalled();
    const notJson = make(() => Promise.resolve(new Response('<html>', { status: 200 })));
    const r4 = await notJson.client.noonToday(false);
    expect(!r4.ok && r4.error.kind).toBe('internal');
  });

  it('(QA-T62-27) (AC-T62-1) failed and ready shapes parse; an unknown fallback reason parses to unknown; a failed without failure is internal', async () => {
    const failure = { step: 'noon', error: { kind: 'plan_not_ready', message: 'x', retryable: true }, timeout_sec: null, failed_at: '2026-12-03T05:00:00+08:00' };
    const f = await make(() => Promise.resolve(json(200, { status: 'failed', planDate: TODAY, failure }))).client.noonToday(false);
    expect(f.ok && f.value.status === 'failed' && f.value.failure.error.kind).toBe('plan_not_ready');
    const ready = { status: 'ready', planDate: TODAY, cardIds: [], noonItems: [], seedRemaining: null, noonFallbackReason: 'brand_new_reason' };
    const r = await make(() => Promise.resolve(json(200, ready))).client.noonToday(false);
    expect(r.ok && r.value.status === 'ready' && r.value.noonFallbackReason).toBe('unknown');
    const bad = await make(() => Promise.resolve(json(200, { status: 'failed', planDate: TODAY }))).client.noonToday(false);
    expect(!bad.ok && bad.error.kind).toBe('internal');
  });
});
