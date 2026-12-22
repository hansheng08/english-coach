import {
  ApiErrorBodySchema,
  err,
  NtdSchema,
  ok,
  StoragePathSchema,
  TtsResponseSchema,
  type ProviderError,
  type TtsProvider,
  type TtsResult,
  type VoiceId,
} from '@english-coach/contracts';
import { expectErr } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import { makeTestSettingsStore, makeTestTtsStore } from '../_shared/db/test/fakes.ts';
import type { TtsStore } from '../_shared/db/tts-store.ts';
import { createRegistry } from '../_shared/providers/registry.ts';
import { ttsObjectPath, ttsRepairPath } from '../_shared/tts/cache.ts';
import { makeWav } from '../_shared/tts/test/wav-fixture.ts';
import { createRouter } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';
import { UserIdSchema } from '@english-coach/contracts';

const SUB = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: SUB, is_anonymous: false };
const USER = UserIdSchema.parse(SUB);
const AVA: VoiceId = 'azure:en-US-AvaNeural';
const bearer = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };
const SIGNED = 'https://example.supabase.co/storage/v1/object/sign/tts/x.mp3?token=t';
const AUDIO: TtsResult = { audio: new Uint8Array([1, 2, 3]), mime: 'audio/mpeg', durationMs: 4200 };

const providerError = (kind: 'timeout' | 'rate_limited'): ProviderError =>
  kind === 'rate_limited'
    ? { kind, provider: 'azure-speech', capability: 'tts', message: 'slow down', retryAfterSec: 5 }
    : { kind, provider: 'azure-speech', capability: 'tts', message: 'too slow' };

/** v1.33（ADR-024）：預設朗讀改為 gemini；這個檔的假供應商是 azure-speech（MP3），所以明確存 Azure 設定。 */
const AZURE_TTS_SETTINGS = { tts: { provider: 'azure-speech', voice: AVA } } as const;
const azureRead = (): ReturnType<SettingsStore['read']> => Promise.resolve(ok({ settings: AZURE_TTS_SETTINGS, slotStart: {} }));

type Opts = {
  readonly store?: Partial<TtsStore>;
  readonly synth?: () => Promise<ReturnType<typeof ok<TtsResult>> | ReturnType<typeof err<ProviderError>>>;
  readonly noProvider?: boolean;
};

function setup(opts: Opts = {}) {
  const synthesize = vi.fn<TtsProvider['synthesize']>(() => (opts.synth === undefined ? Promise.resolve(ok(AUDIO)) : opts.synth()));
  const fake: TtsProvider = { id: 'azure-speech', capability: 'tts', tier: 'free', displayName: 'Fake', synthesize };
  const registry = createRegistry({ providers: opts.noProvider === true ? [] : [fake], env: () => undefined });
  const resolve = vi.spyOn(registry, 'resolve');
  const calls: ProviderCallRecord[] = [];
  const logs: string[] = [];
  const store = makeTestTtsStore({
    readVoice: () => Promise.resolve(ok(AVA)),
    find: () => Promise.resolve(ok(null)),
    upload: () => Promise.resolve(ok(null)),
    signedUrl: () => Promise.resolve(ok(SIGNED)),
    recordCall: (r) => {
      calls.push(r);
      return Promise.resolve(ok(null));
    },
    ...opts.store,
  });
  const readVoice = vi.spyOn(store, 'readVoice');
  const upload = vi.spyOn(store, 'upload');
  let tick = 0;
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(
        makeTestRouteDeps({
          now: () => new Date(1_000_000 + 250 * tick++),
          providers: registry,
          ttsStore: () => store,
          settingsStore: () => makeTestSettingsStore({ read: azureRead }),
          log: (line) => logs.push(line),
        }),
      ),
    }),
  );
  const post = (body: string, headers: Record<string, string> = bearer) =>
    handle(new Request('https://example.test/functions/v1/api/tts', { method: 'POST', headers, body }));
  const postJson = (value: unknown) => post(JSON.stringify(value));
  return { post, postJson, synthesize, resolve, readVoice, upload, calls, logs };
}

async function errorOf(res: Response) {
  return ApiErrorBodySchema.parse(await res.json()).error;
}

describe('POST /tts input (AC-T21-3)', () => {
  it('(AC-T21-3) (TC-4) rejects a missing token with 401 and bad bodies with 400 validation, without reading settings or calling a provider', async () => {
    const h = setup();
    expect((await h.post('{"text":"hi"}', { 'Content-Type': 'application/json' })).status).toBe(401);

    const notJson = await h.post('not json');
    expect(notJson.status).toBe(400);
    expect((await errorOf(notJson)).issues?.[0]?.path).toBe('body');

    for (const body of [{ text: '' }, { text: 'a'.repeat(1001) }]) {
      const res = await h.postJson(body);
      expect(res.status).toBe(400);
      const e = await errorOf(res);
      expect(e.kind).toBe('validation');
      expect(e.issues?.[0]?.path).toBe('text');
    }
    const extra = await h.postJson({ text: 'hi', extra: 1 });
    expect(extra.status).toBe(400);
    expect(JSON.stringify((await errorOf(extra)).issues)).toContain('extra');

    expect(h.readVoice).not.toHaveBeenCalled();
    expect(h.resolve).not.toHaveBeenCalled();
    expect(h.synthesize).not.toHaveBeenCalled();
  });
});

describe('POST /tts voice (AC-T21-4)', () => {
  it('(AC-T21-4) (TC-5) the voice only comes from readVoice, and a request-supplied voice is rejected', async () => {
    const andrew: VoiceId = 'azure:en-US-AndrewNeural';
    const h = setup({ store: { readVoice: () => Promise.resolve(ok(andrew)) } });
    expect((await h.postJson({ text: 'hi' })).status).toBe(200);
    expect(h.synthesize.mock.calls[0]?.[1]).toBe(andrew);
    expect((await h.postJson({ text: 'hi', voice: AVA })).status).toBe(400);
  });

  it('(AC-T21-4) (TC-5) an invalid tts setting is 500 internal and nothing is synthesized', async () => {
    const h = setup({ store: { readVoice: () => Promise.resolve(err({ kind: 'internal', message: 'profile.settings.tts is invalid' })) } });
    const res = await h.postJson({ text: 'hi' });
    expect(res.status).toBe(500);
    expect((await errorOf(res)).kind).toBe('internal');
    expect(h.synthesize).not.toHaveBeenCalled();
  });
});

describe('POST /tts cache (AC-T21-5, AC-T21-7)', () => {
  it('(AC-T21-5) (TC-6) a cached object skips resolve, synthesize and upload, and the duration comes from its size', async () => {
    const h = setup({ store: { find: () => Promise.resolve(ok({ bytes: 30000 })) } });
    const res = await h.postJson({ text: 'Hello / world' });
    expect(res.status).toBe(200);
    const body = TtsResponseSchema.parse(await res.json());
    expect(body).toMatchObject({ cached: true, durationMs: 5000, meta: { ttsProvider: 'azure-speech', voice: AVA } });
    expect(body.path).toBe(await ttsObjectPath(USER, AVA, 'Hello world'));
    expect(h.resolve).not.toHaveBeenCalled();
    expect(h.synthesize).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
  });

  it('(AC-T21-5) (TC-7) a miss synthesizes once and uploads once, also when the upload reports the object already exists', async () => {
    const h = setup();
    const res = await h.postJson({ text: 'Hello world' });
    expect(res.status).toBe(200);
    expect(TtsResponseSchema.parse(await res.json())).toMatchObject({ cached: false, durationMs: 4200, audioUrl: SIGNED });
    expect(h.synthesize).toHaveBeenCalledTimes(1);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.upload.mock.calls[0]?.[2]).toBe('audio/mpeg');
    // 「已存在」由 TtsStore.upload 轉成 ok（tts-store.test.ts），所以兩次都是 200。
    expect((await h.postJson({ text: 'Hello world' })).status).toBe(200);
  });

  it('(AC-T21-7) (TC-9) the response passes its schema, uses TTS_TIMEOUT_MS and passes the usage (0 until T-020) to resolve', async () => {
    const h = setup();
    const res = await h.postJson({ text: 'Hello world' });
    const body = TtsResponseSchema.parse(await res.json());
    expect(body.meta).toEqual({ ttsProvider: 'azure-speech', voice: AVA });
    expect(StoragePathSchema.safeParse(body.path).success).toBe(true);
    expect(h.synthesize.mock.calls[0]?.[2]).toEqual({ timeoutMs: 8000 });
    // 過渡：T-020 的 sumPaidUsageThisMonthNtd 還不在 main，第三個參數暫傳 0。
    expect(h.resolve.mock.calls[0]?.[2]).toBe(0);
  });
});

describe('POST /tts damaged cache (AC-T30-3)', () => {
  it('(AC-T30-3) (TC-31) a 0-byte cached object is a miss: re-synthesize, 200 with cached false (not 500 internal); with the repair copy also 0 bytes nothing is written', async () => {
    const h = setup({ store: { find: () => Promise.resolve(ok({ bytes: 0 })) } });
    const res = await h.postJson({ text: 'Hello world' });
    expect(res.status).toBe(200);
    expect(TtsResponseSchema.parse(await res.json())).toMatchObject({ cached: false, durationMs: 4200 });
    expect(h.synthesize).toHaveBeenCalledTimes(1);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it('(AC-T64-6) (TC-6) a 0-byte main path with no repair copy: signed URL and response path are the repair copy, main path is not written', async () => {
    const main = await ttsObjectPath(USER, AVA, 'Hello world');
    const repair = ttsRepairPath(main);
    const signedFor = vi.fn((p: string) => Promise.resolve(ok(`${SIGNED}&p=${p}`)));
    const h = setup({
      store: {
        find: (p) => Promise.resolve(ok(p === main ? { bytes: 0 } : null)),
        signedUrl: signedFor,
      },
    });
    const res = await h.postJson({ text: 'Hello world' });
    expect(res.status).toBe(200);
    const body = TtsResponseSchema.parse(await res.json());
    expect(body).toMatchObject({ path: repair, cached: false, durationMs: 4200 });
    expect(body.audioUrl).toContain(repair);
    expect(signedFor).toHaveBeenCalledWith(repair);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.upload.mock.calls[0]?.[0]).toBe(repair);
    expect(Object.keys(body).sort()).toEqual(['audioUrl', 'cached', 'durationMs', 'meta', 'path']);
  });
});

describe('POST /tts errors (AC-T21-6)', () => {
  it('(AC-T21-6) (TC-8) not_configured from resolve is 503 and nothing is uploaded', async () => {
    const h = setup({ noProvider: true });
    const res = await h.postJson({ text: 'hi' });
    expect(res.status).toBe(503);
    expect((await errorOf(res)).kind).toBe('not_configured');
    expect(h.upload).not.toHaveBeenCalled();
  });

  it('(AC-T21-6) (TC-8) timeout and rate_limited from synthesize keep their status and body, with no upload', async () => {
    const slow = setup({ synth: () => Promise.resolve(err(providerError('timeout'))) });
    const r1 = await slow.postJson({ text: 'hi' });
    expect(r1.status).toBe(504);
    expect((await errorOf(r1)).kind).toBe('timeout');
    const busy = setup({ synth: () => Promise.resolve(err(providerError('rate_limited'))) });
    const r2 = await busy.postJson({ text: 'hi' });
    expect(r2.status).toBe(429);
    expect(await errorOf(r2)).toMatchObject({ kind: 'rate_limited', retryAfterSec: 5, retryable: true });
    expect(slow.upload).not.toHaveBeenCalled();
    expect(busy.upload).not.toHaveBeenCalled();
  });

  it('(AC-T21-6) (TC-8) a signedUrl storage error is 502 storage_failed, retryable, with no path or text in the message', async () => {
    const h = setup({
      store: { signedUrl: () => Promise.resolve(err({ kind: 'storage_failed', op: 'sign', message: 'storage sign failed' })) },
    });
    const res = await h.postJson({ text: 'secret sentence' });
    expect(res.status).toBe(502);
    const e = await errorOf(res);
    expect(e).toMatchObject({ kind: 'storage_failed', retryable: true });
    expect(e.message).not.toMatch(/secret|\.mp3/);
  });

  it('(AC-T21-6) a db_failed from the store is 500', async () => {
    const h = setup({ store: { find: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })) } });
    expect((await h.postJson({ text: 'hi' })).status).toBe(500);
  });
});

describe('POST /tts provider_call (AC-T21-15)', () => {
  it('(AC-T21-15) (TC-21) a miss writes one row on success and one on failure, with no text or path', async () => {
    const okRun = setup();
    await okRun.postJson({ text: 'hi' });
    expect(okRun.calls).toEqual([{ capability: 'tts', provider: 'azure-speech', model: null, tier: 'free', errorKind: null, latencyMs: 250 }]);

    const failRun = setup({ synth: () => Promise.resolve(err(providerError('timeout'))) });
    await failRun.postJson({ text: 'hi' });
    expect(failRun.calls).toHaveLength(1);
    expect(failRun.calls[0]).toMatchObject({ capability: 'tts', errorKind: 'timeout', tier: 'free' });
    expect(JSON.stringify([...okRun.calls, ...failRun.calls])).not.toMatch(/"hi"|\.mp3/);
  });

  it('(AC-T21-15) (TC-21) a cache hit and a failed resolve write nothing', async () => {
    const hit = setup({ store: { find: () => Promise.resolve(ok({ bytes: 100 })) } });
    await hit.postJson({ text: 'hi' });
    expect(hit.calls).toHaveLength(0);
    const none = setup({ noProvider: true });
    await none.postJson({ text: 'hi' });
    expect(none.calls).toHaveLength(0);
  });

  it('(AC-T21-15) (TC-22) a failing recordCall does not change the response, still uploads, and logs one line with only the kind', async () => {
    const h = setup({ store: { recordCall: () => Promise.resolve(err({ kind: 'db_failed', message: 'insert provider_call failed (42)' })) } });
    const res = await h.postJson({ text: 'hi' });
    expect(res.status).toBe(200);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.logs).toEqual(['tts recordCall kind=db_failed']);
  });
});

describe('POST /tts usage wiring (AC-T20-6)', () => {
  const wired = (paidUsage: () => ReturnType<SettingsStore['paidUsageThisMonthNtd']>) => {
    const synthesize = vi.fn<TtsProvider['synthesize']>(() => Promise.resolve(ok(AUDIO)));
    const fake: TtsProvider = { id: 'azure-speech', capability: 'tts', tier: 'free', displayName: 'Fake', synthesize };
    const providers = createRegistry({ providers: [fake], env: () => undefined });
    const resolve = vi.spyOn(providers, 'resolve');
    const store = makeTestTtsStore({
      readVoice: () => Promise.resolve(ok(AVA)),
      find: () => Promise.resolve(ok(null)),
      upload: () => Promise.resolve(ok(null)),
      signedUrl: () => Promise.resolve(ok(SIGNED)),
      recordCall: () => Promise.resolve(ok(null)),
    });
    const handle = createRouter(
      makeTestRouterDeps({
        auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
        routeDeps: ok(
          makeTestRouteDeps({
            providers,
            ttsStore: () => store,
            settingsStore: () => makeTestSettingsStore({ read: azureRead, paidUsageThisMonthNtd: paidUsage }),
          }),
        ),
      }),
    );
    const post = () =>
      handle(new Request('https://example.test/functions/v1/api/tts', { method: 'POST', headers: bearer, body: JSON.stringify({ text: 'hi' }) }));
    return { post, resolve, synthesize };
  };

  it('(AC-T20-6) (TC-10) passes the monthly paid usage (120) to resolve as the third argument on a cache miss', async () => {
    const w = wired(() => Promise.resolve(ok(NtdSchema.parse(120))));
    const res = await w.post();
    expect(res.status).toBe(200);
    expect(w.resolve).toHaveBeenCalledTimes(1);
    expect(w.resolve.mock.calls[0]?.[0]).toBe('tts');
    expect(w.resolve.mock.calls[0]?.[2]).toBe(120);
  });

  it('(AC-T20-6) (TC-10) a failing usage query is its error status; resolve and synthesize are never called', async () => {
    const w = wired(() => Promise.resolve(err({ kind: 'db_failed', message: 'select provider_call usage failed' })));
    const res = await w.post();
    expect(res.status).toBe(500);
    expect((await errorOf(res)).kind).toBe('db_failed');
    expect(w.resolve).not.toHaveBeenCalled();
    expect(w.synthesize).not.toHaveBeenCalled();
  });
});

describe('POST /tts reads the user provider settings (T-055)', () => {
  const GEMINI_VOICE: VoiceId = 'gemini:Kore';
  const DB_FAILED = { kind: 'db_failed', message: 'select profile settings failed' } as const;
  const settingsOf = (settings: unknown) => (): ReturnType<SettingsStore['read']> => Promise.resolve(ok({ settings, slotStart: {} }));

  function harness(opts: { read?: SettingsStore['read']; usage?: number; voice?: () => VoiceId; cached?: boolean } = {}) {
    const made = (id: 'azure-speech' | 'gemini' | 'gemini-paid', tier: 'free' | 'paid') => {
      const synthesize = vi.fn<TtsProvider['synthesize']>(() => Promise.resolve(ok(AUDIO)));
      const provider: TtsProvider = { id, capability: 'tts', tier, displayName: 'Fake', synthesize };
      return { provider, synthesize };
    };
    const azure = made('azure-speech', 'free');
    const gemini = made('gemini', 'free');
    const paid = made('gemini-paid', 'paid');
    const registry = createRegistry({
      providers: [azure.provider, gemini.provider, paid.provider],
      env: (name) => (name === 'GEMINI_PAID_API_KEY' ? 'k-123' : undefined),
    });
    const resolve = vi.spyOn(registry, 'resolve');
    const store = makeTestTtsStore({
      readVoice: () => Promise.resolve(ok(opts.voice === undefined ? AVA : opts.voice())),
      find: () => Promise.resolve(ok(opts.cached === true ? { bytes: 4200 } : null)),
      // Gemini 語音的快取是 .wav，命中時會下載檢查（§4.12.6）。
      download: () => Promise.resolve(ok(makeWav())),
      upload: () => Promise.resolve(ok(null)),
      signedUrl: () => Promise.resolve(ok(SIGNED)),
      recordCall: () => Promise.resolve(ok(null)),
    });
    const find = vi.spyOn(store, 'find');
    const upload = vi.spyOn(store, 'upload');
    const recordCall = vi.spyOn(store, 'recordCall');
    const handle = createRouter(
      makeTestRouterDeps({
        auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
        routeDeps: ok(
          makeTestRouteDeps({
            providers: registry,
            ttsStore: () => store,
            settingsStore: () =>
              makeTestSettingsStore({
                read: opts.read ?? azureRead,
                paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(opts.usage ?? 0))),
              }),
          }),
        ),
      }),
    );
    const post = () =>
      handle(new Request('https://example.test/functions/v1/api/tts', { method: 'POST', headers: bearer, body: JSON.stringify({ text: 'hello' }) }));
    return { post, azure, gemini, paid, resolve, find, upload, recordCall };
  }

  it('(AC-T55-4) (TC-7) the provider and the voice come from settings; a change between two requests is used by the second one', async () => {
    let settings: unknown = AZURE_TTS_SETTINGS;
    let voice: VoiceId = AVA;
    const h = harness({ read: () => settingsOf(settings)(), voice: () => voice });
    const first = TtsResponseSchema.parse(await (await h.post()).json());
    expect(first.meta.ttsProvider).toBe('azure-speech');
    expect(h.resolve.mock.calls[0]?.[1].tts.provider).toBe('azure-speech');

    settings = { tts: { provider: 'gemini', voice: GEMINI_VOICE } };
    voice = GEMINI_VOICE;
    const second = TtsResponseSchema.parse(await (await h.post()).json());
    expect(second.meta.ttsProvider).toBe('gemini');
    expect(h.resolve.mock.calls[1]?.[1].tts.provider).toBe('gemini');
    expect(second.path).not.toBe(first.path);
    expect(h.azure.synthesize).toHaveBeenCalledTimes(1);
    expect(h.gemini.synthesize).toHaveBeenCalledTimes(1);
  });

  it('(AC-T55-4) (TC-8) a cache hit still reports the settings provider and calls neither resolve nor synthesize', async () => {
    const h = harness({ read: settingsOf({ tts: { provider: 'gemini' } }), cached: true, voice: () => GEMINI_VOICE });
    const res = await h.post();
    expect(res.status).toBe(200);
    const body = TtsResponseSchema.parse(await res.json());
    expect(body.cached).toBe(true);
    expect(body.meta.ttsProvider).toBe('gemini');
    expect(h.resolve).not.toHaveBeenCalled();
    expect(h.gemini.synthesize).not.toHaveBeenCalled();
    expect(h.azure.synthesize).not.toHaveBeenCalled();
  });

  it('(AC-T55-5) (TC-9) an unconsented or capped paid provider is 403; unreadable or invalid settings fail before cache, synthesis, upload and provider_call', async () => {
    const consent = { paid_consent_at: '2026-11-01T00:00:00Z', monthly_paid_cap_ntd: 300 } as const;
    const paid = { tts: { provider: 'gemini-paid', voice: GEMINI_VOICE } };
    const blocked = [
      { read: settingsOf(paid), usage: 0, reason: 'no_consent' },
      { read: settingsOf({ ...paid, ...consent }), usage: 300, reason: 'monthly_cap_reached' },
    ];
    for (const c of blocked) {
      const h = harness({ read: c.read, usage: c.usage, voice: () => GEMINI_VOICE });
      const res = await h.post();
      expect(res.status).toBe(403);
      const e = await errorOf(res);
      expect(e.kind).toBe('paid_not_allowed');
      expect(JSON.stringify(e)).toContain(c.reason);
      expect(h.paid.synthesize).not.toHaveBeenCalled();
      expect(h.upload).not.toHaveBeenCalled();
      expect(h.recordCall).not.toHaveBeenCalled();
    }
    const failing = [
      { read: () => Promise.resolve(err(DB_FAILED)), status: 500, kind: 'db_failed' },
      { read: settingsOf({ tts: { voice: 'x' } }), status: 500, kind: 'internal' },
    ];
    for (const c of failing) {
      const h = harness({ read: c.read });
      const res = await h.post();
      expect(res.status).toBe(c.status);
      expect((await errorOf(res)).kind).toBe(c.kind);
      expect(h.find).not.toHaveBeenCalled();
      expect(h.resolve).not.toHaveBeenCalled();
      for (const p of [h.azure, h.gemini, h.paid]) expect(p.synthesize).not.toHaveBeenCalled();
      expect(h.upload).not.toHaveBeenCalled();
      expect(h.recordCall).not.toHaveBeenCalled();
    }
  });
});

describe('POST /tts with the default Gemini WAV voice (AC-T67-4, AC-T67-6)', () => {
  const KORE: VoiceId = 'gemini:Kore';
  const WAV_AUDIO: TtsResult = { audio: makeWav({ dataBytes: 9600 }), mime: 'audio/wav', durationMs: 200 };

  async function wavSetup(objects: Map<string, Uint8Array>, opts: { readonly downloadFails?: boolean } = {}) {
    const main = await ttsObjectPath(USER, KORE, 'Hello world');
    const synthesize = vi.fn<TtsProvider['synthesize']>(() => Promise.resolve(ok(WAV_AUDIO)));
    const fake: TtsProvider = { id: 'gemini', capability: 'tts', tier: 'free', displayName: 'Fake', synthesize };
    const writes: string[] = [];
    const store = makeTestTtsStore({
      readVoice: () => Promise.resolve(ok(KORE)),
      find: (p) => Promise.resolve(ok(objects.has(p) ? { bytes: objects.get(p)?.length ?? 0 } : null)),
      download: (p) =>
        Promise.resolve(opts.downloadFails === true ? err({ kind: 'storage_failed', op: 'download', message: 'x' }) : ok(objects.get(p) ?? new Uint8Array(0))),
      upload: (p, audio) => {
        writes.push(p);
        objects.set(p, audio);
        return Promise.resolve(ok(null));
      },
      signedUrl: (p) => Promise.resolve(ok(`${SIGNED}&p=${p}`)),
      recordCall: () => Promise.resolve(ok(null)),
    });
    const handle = createRouter(
      makeTestRouterDeps({
        auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
        routeDeps: ok(
          makeTestRouteDeps({
            providers: createRegistry({ providers: [fake], env: () => undefined }),
            ttsStore: () => store,
            settingsStore: () => makeTestSettingsStore({ read: () => Promise.resolve(ok({ settings: {}, slotStart: {} })) }),
          }),
        ),
      }),
    );
    const post = () =>
      handle(new Request('https://example.test/functions/v1/api/tts', { method: 'POST', headers: bearer, body: JSON.stringify({ text: 'Hello world' }) }));
    return { post, main, synthesize, writes };
  }

  it('(AC-T67-4) (TC-5) a miss uses the default settings: .wav path, audio/wav upload, meta gemini and gemini:Kore, adapter duration', async () => {
    const h = await wavSetup(new Map());
    const res = await h.post();
    expect(res.status).toBe(200);
    const body = TtsResponseSchema.parse(await res.json());
    expect(body).toMatchObject({ cached: false, durationMs: 200, path: h.main, meta: { ttsProvider: 'gemini', voice: KORE } });
    expect(body.path.endsWith('.wav')).toBe(true);
    expect(h.writes).toEqual([h.main]);
  });

  it('(AC-T67-6) (TC-7) a cached healthy WAV is downloaded for its duration (data chunk only), no synthesis', async () => {
    const h = await wavSetup(new Map([[await ttsObjectPath(USER, KORE, 'Hello world'), makeWav()]]));
    const body = TtsResponseSchema.parse(await (await h.post()).json());
    expect(body).toMatchObject({ cached: true, durationMs: 100, path: h.main });
    expect(h.synthesize).not.toHaveBeenCalled();
  });

  it('(AC-T67-6) (TC-7) a damaged cached WAV is repaired into .r1.wav and the response path is the copy', async () => {
    const main = await ttsObjectPath(USER, KORE, 'Hello world');
    const h = await wavSetup(new Map([[main, makeWav({ channels: 2 })]]));
    const body = TtsResponseSchema.parse(await (await h.post()).json());
    expect(body).toMatchObject({ cached: false, path: ttsRepairPath(main), durationMs: 200 });
    expect(h.writes).toEqual([ttsRepairPath(main)]);
  });

  it('(AC-T67-6) (TC-7) a download failure is 502 storage_failed (download): nothing is synthesized or written', async () => {
    const main = await ttsObjectPath(USER, KORE, 'Hello world');
    const h = await wavSetup(new Map([[main, makeWav()]]), { downloadFails: true });
    const res = await h.post();
    expect(res.status).toBe(502);
    expect((await errorOf(res)).kind).toBe('storage_failed');
    expect(h.synthesize).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
  });
});

describe('test factories (AC-T21-8, AC-T21-15)', () => {
  it('(AC-T21-8) (TC-10) un-stubbed TtsStore and RouteDeps.ttsStore methods return not stubbed', async () => {
    const path = StoragePathSchema.parse(`${SUB}/${'a'.repeat(64)}.mp3`);
    expect(expectErr(await makeTestTtsStore().find(path)).message).toContain('not stubbed:');
    const ctx = { userId: USER, accessToken: 'a.b.c' } as Parameters<ReturnType<typeof makeTestRouteDeps>['ttsStore']>[0];
    const e = expectErr(await makeTestRouteDeps().ttsStore(ctx).upload(path, new Uint8Array(), 'audio/mpeg'));
    expect(e.message).toContain('not stubbed:');
  });

  it('(AC-T21-15) (TC-22) makeTestTtsStore().recordCall returns not stubbed', async () => {
    const r = { capability: 'tts', provider: 'azure-speech', model: null, tier: 'free', errorKind: null, latencyMs: 1 } as const;
    expect(expectErr(await makeTestTtsStore().recordCall(r)).message).toContain('not stubbed:');
  });
});
