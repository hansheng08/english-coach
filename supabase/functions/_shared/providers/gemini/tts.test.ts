import { VOICE_IDS, type TtsProvider } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import { makeWav } from '../../tts/test/wav-fixture.ts';
import { createGeminiTtsProvider } from './index.ts';

// ADR-024 實測形狀（2026-12-22）：200 回 candidates[0].content.parts[0].inlineData（audio/wav，含 C2PA 尾端）；400 `Request contains an invalid argument.`；404 model not found。
const KEY = 'tts-key-not-real-0123456789';
const WAV = makeWav({ dataBytes: 24_000 });
const b64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

const okBody = (wav: Uint8Array = WAV, mimeType = 'audio/wav'): string =>
  JSON.stringify({
    candidates: [{ content: { parts: [{ text: 'ignored' }, { inlineData: { mimeType, data: b64(wav) }, thoughtSignature: 'x' }] }, finishReason: 'STOP' }],
    usageMetadata: { totalTokenCount: 10 },
  });
const googleError = (code: number, status: string, message: string): string => JSON.stringify({ error: { code, status, message } });

type Seen = { url: string; init: RequestInit; body: string };

const urlOf = (input: string | URL | Request): string => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

function setup(respond: () => Promise<Response>) {
  const seen: Seen[] = [];
  const fetchFn = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: urlOf(url), init: init ?? {}, body: typeof init?.body === 'string' ? init.body : '' });
    return respond();
  });
  const provider: TtsProvider = createGeminiTtsProvider({ apiKey: KEY, fetch: fetchFn });
  return { provider, fetchFn, seen };
}
const reply = (status: number, body: string, headers: Record<string, string> = {}) => () => Promise.resolve(new Response(body, { status, headers }));

describe('createGeminiTtsProvider success (AC-T67-2)', () => {
  it('(AC-T67-2) (TC-2) identity: id gemini, capability tts, tier free; creating it sends nothing', () => {
    const h = setup(reply(200, okBody()));
    expect([h.provider.id, h.provider.capability, h.provider.tier, h.provider.displayName]).toEqual(['gemini', 'tts', 'free', 'Gemini']);
    expect(h.fetchFn).not.toHaveBeenCalled();
  });

  it('(AC-T67-2) (TC-2) POSTs the v1beta gemini-3.8-flash-tts URL with the key only in x-goog-api-key and the §5.4.7 body', async () => {
    const h = setup(reply(200, okBody()));
    expectOk(await h.provider.synthesize('Hello world', 'gemini:Kore', { timeoutMs: 8000 }));
    const call = h.seen[0];
    expect(call?.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent');
    expect(call?.url).not.toContain(KEY);
    expect(call?.init.method).toBe('POST');
    const headers = new Headers(call?.init.headers);
    expect(headers.get('x-goog-api-key')).toBe(KEY);
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(call?.body ?? 'null')).toEqual({
      contents: [{ role: 'user', parts: [{ text: 'Hello world' }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice: 'Kore' } } },
    });
    expect(call?.body).not.toMatch(/responseMimeType|responseFormat|speech_metadata/);
  });

  it('(AC-T67-2) (TC-2) returns the complete bytes (C2PA kept), audio/wav, and a duration that counts only the data chunk', async () => {
    const h = setup(reply(200, okBody()));
    const r = expectOk(await h.provider.synthesize('hi', 'gemini:Puck', { timeoutMs: 8000 }));
    expect(r.mime).toBe('audio/wav');
    expect(r.audio).toEqual(WAV);
    expect(r.audio.length).toBeGreaterThan(24_000 + 7000);
    expect(r.durationMs).toBe(500);
  });

  it('(AC-T67-2) (TC-2) uses the first part that has inlineData, and every VOICE_ID with the gemini: prefix is sent without it', async () => {
    const h = setup(reply(200, okBody()));
    for (const v of VOICE_IDS.filter((x) => x.startsWith('gemini:'))) {
      expectOk(await h.provider.synthesize('hi', v, { timeoutMs: 8000 }));
      expect(h.seen.at(-1)?.body).toContain(`"voice":"${v.slice('gemini:'.length)}"`);
    }
  });
});

describe('createGeminiTtsProvider errors (AC-T67-2)', () => {
  const run = async (res: () => Promise<Response>, voice: 'gemini:Kore' = 'gemini:Kore') => {
    const h = setup(res);
    const e = expectErr(await h.provider.synthesize('hi', voice, { timeoutMs: 8000 }));
    expect(h.fetchFn).toHaveBeenCalledTimes(1); // 不自動重試
    expect(JSON.stringify(e)).not.toContain(KEY);
    expect(e.provider).toBe('gemini');
    expect(e.capability).toBe('tts');
    return e;
  };

  it('(AC-T67-2) (TC-3) 400 (invalid voice) is unavailable; 404 is not_configured', async () => {
    expect((await run(reply(400, googleError(400, 'INVALID_ARGUMENT', 'Request contains an invalid argument.')))).kind).toBe('unavailable');
    expect((await run(reply(404, googleError(404, 'NOT_FOUND', 'models/gemini-3.8-flash-tts is not found')))).kind).toBe('not_configured');
  });

  it('(AC-T67-2) (TC-3) 401 and 403 and an invalid key are auth; 429 is rate_limited; 5xx is unavailable; 504 is timeout', async () => {
    expect((await run(reply(401, googleError(401, 'UNAUTHENTICATED', 'bad')))).kind).toBe('auth');
    expect((await run(reply(403, googleError(403, 'PERMISSION_DENIED', 'no')))).kind).toBe('auth');
    expect((await run(reply(400, googleError(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.')))).kind).toBe('auth');
    expect((await run(reply(429, googleError(429, 'RESOURCE_EXHAUSTED', 'slow down')))).kind).toBe('rate_limited');
    expect((await run(reply(500, googleError(500, 'INTERNAL', 'oops')))).kind).toBe('unavailable');
    expect((await run(reply(503, 'not json'))).kind).toBe('unavailable');
    expect((await run(reply(504, ''))).kind).toBe('timeout');
  });

  it('(AC-T67-2) (TC-3) a 429 with a per-day quota failure is quota_exhausted', async () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'quota',
        details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }] }],
      },
    });
    expect((await run(reply(429, body))).kind).toBe('quota_exhausted');
  });

  it('(AC-T67-2) (TC-3) a 200 without inlineData, with a non-WAV mime, with bad base64 or with an invalid WAV is invalid_response', async () => {
    const noAudio = JSON.stringify({ candidates: [{ content: { parts: [{ text: 'only text' }] } }] });
    expect((await run(reply(200, noAudio))).kind).toBe('invalid_response');
    expect((await run(reply(200, '{}'))).kind).toBe('invalid_response');
    expect((await run(reply(200, 'not json'))).kind).toBe('invalid_response');
    expect((await run(reply(200, okBody(WAV, 'audio/mpeg')))).kind).toBe('invalid_response');
    expect((await run(reply(200, JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: '***' } }] } }] })))).kind).toBe('invalid_response');
    expect((await run(reply(200, okBody(makeWav({ rate: 16000 }))))).kind).toBe('invalid_response');
    expect((await run(reply(200, okBody(makeWav({ dataBytes: 10, trailer: 0 }))))).kind).toBe('invalid_response');
  });

  it('(AC-T67-2) (TC-3) a mime with parameters (audio/wav; codecs=1) is accepted', async () => {
    const h = setup(reply(200, okBody(WAV, 'audio/wav; codecs=1')));
    expect(expectOk(await h.provider.synthesize('hi', 'gemini:Kore', { timeoutMs: 8000 })).mime).toBe('audio/wav');
  });

  it('(AC-T67-2) (TC-3) an Azure voice sends nothing and is not_configured', async () => {
    const h = setup(reply(200, okBody()));
    const e = expectErr(await h.provider.synthesize('hi', 'azure:en-US-AvaNeural', { timeoutMs: 8000 }));
    expect(e).toMatchObject({ kind: 'not_configured', provider: 'gemini', capability: 'tts', message: 'voice not supported by gemini: azure:en-US-AvaNeural' });
    expect(h.fetchFn).not.toHaveBeenCalled();
  });

  it('(AC-T67-2) (TC-3) a network error is unavailable with the key redacted; a fetch that never answers times out', async () => {
    const down = await run(() => Promise.reject(new Error(`connect failed for ${KEY}`)));
    expect(down.kind).toBe('unavailable');
    expect(down.message).toContain('[redacted]');
    const h = setup(() => new Promise<Response>(() => undefined));
    const e = expectErr(await h.provider.synthesize('hi', 'gemini:Kore', { timeoutMs: 30 }));
    expect(e).toMatchObject({ kind: 'timeout', capability: 'tts' });
  });

  it('(AC-T67-2) (TC-3) a redirect is not followed', async () => {
    const e = await run(reply(302, '', { location: 'https://evil.example/' }));
    expect(e.kind).toBe('unavailable');
  });
});
