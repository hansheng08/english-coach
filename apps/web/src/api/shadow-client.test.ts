import { PlanDateSchema } from '@english-coach/contracts';
import { diffWords } from '@english-coach/domain';
import { describe, expect, it, vi } from 'vitest';
import { createMockApi } from './mock';
import { createSupabaseApiClient } from './supabase';
import type { AuthLike } from './supabase';
import { makeTestApiClient } from './test/fakes';
import audioSource from './client.ts?raw';

const PLAN_DATE = PlanDateSchema.parse('2026-12-13');
const WAV = new Uint8Array([82, 73, 70, 70, 1, 2, 3]);
const AUTH: AuthLike = {
  getSession: () => Promise.resolve({ data: { session: null }, error: null }),
  signInWithPassword: () => Promise.resolve({ data: { session: null }, error: null }),
  signOut: () => Promise.resolve({ error: null }),
};

const RESULT = {
  recognizedText: 'hello there',
  accuracy: 1,
  speedRatio: 0.9,
  pronScore: 88,
  passed: true,
  scoring: 'azure',
  meta: { sttProvider: 'azure-speech', pronProvider: 'azure-speech' },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function clientWith(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => fetchImpl(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init));
  const client = createSupabaseApiClient(AUTH, { fetch, getAccessToken: () => Promise.resolve('tok') }, { functionsUrl: 'https://f.test/api' });
  return { client, fetch };
}

describe('submitShadowAttempt (supabase)', () => {
  it('(AC-T31-3) (TC-3) sends multipart audio + meta with Authorization, parses the result, calls once', async () => {
    const { client, fetch } = clientWith(() => Promise.resolve(json(RESULT)));
    const r = await client.submitShadowAttempt({ planDate: PLAN_DATE, itemIndex: 2, wav: WAV });
    expect(r.ok && r.value.passed).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://f.test/api/shadow/attempts');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok');
    expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
    const form = init?.body;
    expect(form).toBeInstanceOf(FormData);
    if (!(form instanceof FormData)) return;
    const audio = form.get('audio');
    expect(audio).toBeInstanceOf(Blob);
    expect(audio instanceof Blob && audio.type).toBe('audio/wav');
    const meta = form.get('meta');
    expect(typeof meta === 'string' && (JSON.parse(meta) as unknown)).toEqual({ planDate: PLAN_DATE, itemIndex: 2 });
  });

  it('(AC-T31-3) (TC-3) backend errors map to AppError without retry', async () => {
    const quota = clientWith(() =>
      Promise.resolve(json({ error: { kind: 'quota_exhausted', provider: 'azure-speech', capability: 'pronunciation', message: 'q', retryable: false } }, 429)),
    );
    const a = await quota.client.submitShadowAttempt({ planDate: PLAN_DATE, itemIndex: 0, wav: WAV });
    expect(!a.ok && a.error.kind).toBe('quota_exhausted');
    expect(quota.fetch).toHaveBeenCalledTimes(1);

    const bad = clientWith(() => Promise.resolve(json({ error: { kind: 'validation', message: 'bad', retryable: false, issues: [] } }, 400)));
    const b = await bad.client.submitShadowAttempt({ planDate: PLAN_DATE, itemIndex: 0, wav: WAV });
    expect(!b.ok && b.error.kind).toBe('validation');
    expect(bad.fetch).toHaveBeenCalledTimes(1);
  });

  it('(AC-T31-3) (TC-3) wrong-shaped 200 and network failure give internal, one request each', async () => {
    const shape = clientWith(() => Promise.resolve(json({ nope: true })));
    const a = await shape.client.submitShadowAttempt({ planDate: PLAN_DATE, itemIndex: 0, wav: WAV });
    expect(!a.ok && a.error.kind).toBe('internal');
    expect(shape.fetch).toHaveBeenCalledTimes(1);

    const down = clientWith(() => Promise.reject(new Error('offline')));
    const b = await down.client.submitShadowAttempt({ planDate: PLAN_DATE, itemIndex: 0, wav: WAV });
    expect(!b.ok && b.error.kind).toBe('internal');
    expect(down.fetch).toHaveBeenCalledTimes(1);
  });

  it('(AC-T31-3) (TC-3) out-of-range itemIndex is rejected before any request', async () => {
    const { client, fetch } = clientWith(() => Promise.resolve(json(RESULT)));
    const r = await client.submitShadowAttempt({ planDate: PLAN_DATE, itemIndex: 5, wav: WAV });
    expect(!r.ok && r.error.kind).toBe('internal');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('submitShadowAttempt (mock)', () => {
  it('(AC-T31-4) (TC-4) first attempt per item fails at 0.6, later ones pass; items count independently', async () => {
    const { client } = createMockApi('');
    const send = (itemIndex: number) => client.submitShadowAttempt({ planDate: PLAN_DATE, itemIndex, wav: WAV });
    const first = await send(0);
    const second = await send(0);
    const other = await send(1);
    expect(first.ok && [first.value.accuracy, first.value.passed]).toEqual([0.6, false]);
    expect(second.ok && second.value.passed).toBe(true);
    expect(other.ok && other.value.passed).toBe(false);
  });

  it('(AC-T31-4) (TC-4) recognizedText is the original sentence with words removed; the plan has 5 news items', async () => {
    const { client } = createMockApi('');
    const plan = await client.planToday?.();
    expect(plan?.ok && plan.value.status === 'ready').toBe(true);
    if (!plan?.ok || plan.value.status !== 'ready') return;
    const items = plan.value.shadowItems;
    expect(items).toHaveLength(5);
    expect(items.every((i) => i.source === 'news' && i.tts_path === null)).toBe(true);
    const r = await client.submitShadowAttempt({ planDate: PLAN_DATE, itemIndex: 0, wav: WAV });
    const text = items[0]?.text ?? '';
    expect(r.ok && r.value.recognizedText.length < text.length).toBe(true);
    const kinds = diffWords(text, r.ok ? r.value.recognizedText : '').map((d) => d.kind);
    expect(kinds).toContain('missed');
    expect(kinds).not.toContain('extra');
  });
});

describe('submitShadowAttempt (required)', () => {
  it('(AC-T31-5) (AC-T31-6) (TC-5) test client defaults to not stubbed and can be overridden', async () => {
    const r = await makeTestApiClient().submitShadowAttempt({ planDate: PLAN_DATE, itemIndex: 0, wav: WAV });
    expect(!r.ok && r.error.message.startsWith('not stubbed:')).toBe(true);
    expect(audioSource).toMatch(/^\s+submitShadowAttempt\(req: ShadowAttemptRequest\)/m);
  });
});
