import {
  ApiErrorBodySchema,
  err,
  NtdSchema,
  ok,
  PlanDateSchema,
  ShadowResultSchema,
  StoragePathSchema,
  UserIdSchema,
  type Ntd,
  type PronunciationProvider,
  type PronunciationResult,
  type ProviderError,
  type ShadowItem,
  type SttProvider,
  type Transcript,
  type TtsProvider,
  type TtsResult,
  type WordTiming,
} from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import type { ShadowAttemptInsert, ShadowStore } from '../_shared/db/shadow-store.ts';
import { makeTestSettingsStore, makeTestTtsStore, makeTestUserDb } from '../_shared/db/test/fakes.ts';
import type { TtsStore } from '../_shared/db/tts-store.ts';
import { createRegistry } from '../_shared/providers/registry.ts';
import { createRouter, ROUTES } from './router.ts';
import { ASSESS_TIMEOUT_MS, SHADOW_STT_TIMEOUT_MS } from './shadow.ts';
import { makeTestRouteDeps, makeTestRouterDeps, makeTestShadowStore } from './test/route-deps.ts';

const SUB = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: SUB, is_anonymous: false };
const USER = UserIdSchema.parse(SUB);
const TODAY = PlanDateSchema.parse('2026-11-27');
const NOW = new Date('2026-11-27T00:00:00Z');
const UUID = '11111111-2222-4333-8444-555555555555';
const TEXT = 'The quick / brown fox jumps';
const FAKE_TEXT_IN_LOG = 'secret-recognized-words';

// ---- WAV 與 multipart 組裝 ----
function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}
function u16(n: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, true);
  return b;
}
const text = (s: string): Uint8Array => Uint8Array.from(Array.from(s, (c) => c.charCodeAt(0)));
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const chunk = (id: string, payload: Uint8Array): Uint8Array => concat(text(id), u32(payload.length), payload);
type FmtOpts = { audioFormat?: number; channels?: number; rate?: number; blockAlign?: number; byteRate?: number };
function fmt(o: FmtOpts = {}): Uint8Array {
  return chunk(
    'fmt ',
    concat(u16(o.audioFormat ?? 1), u16(o.channels ?? 1), u32(o.rate ?? 16_000), u32(o.byteRate ?? 32_000), u16(o.blockAlign ?? 2), u16(16)),
  );
}
function riff(...chunks: Uint8Array[]): Uint8Array {
  const body = concat(text('WAVE'), ...chunks);
  return concat(text('RIFF'), u32(body.length), body);
}
/** 16 kHz mono 16-bit；`dataBytes` 個位元組的靜音。 */
const wavOf = (dataBytes = 32_000, ...after: Uint8Array[]): Uint8Array => riff(fmt(), chunk('data', new Uint8Array(dataBytes)), ...after);
const wavFile = (bytes: Uint8Array, type = 'audio/wav'): File => new File([new Uint8Array(bytes)], 'a.wav', { type });
const META = JSON.stringify({ planDate: '2026-11-27', itemIndex: 2 });

type FormParts = { readonly audio?: readonly (Blob | string)[]; readonly meta?: readonly (Blob | string)[]; readonly extra?: Record<string, string> };
function formOf(parts: FormParts): FormData {
  const f = new FormData();
  for (const a of parts.audio ?? []) f.append('audio', a);
  for (const m of parts.meta ?? []) f.append('meta', m);
  for (const [k, v] of Object.entries(parts.extra ?? {})) f.append(k, v);
  return f;
}
const goodForm = (bytes: Uint8Array = wavOf()): FormParts => ({ audio: [wavFile(bytes)], meta: [META] });

// ---- 假依賴 ----
const word = (w: string, startMs: number, endMs: number): WordTiming => ({ word: w, startMs, endMs, confidence: null });
const WORDS = [word('The', 0, 500), word('quick', 500, 1500), word('brown', 1500, 3000), word('fox', 3000, 4000), word('jumps', 4000, 5000)];
const providerError = (kind: ProviderError['kind'], capability: ProviderError['capability'] = 'pronunciation'): ProviderError => {
  const base = { provider: 'azure-speech', capability, message: 'x' } as const;
  switch (kind) {
    case 'quota_exhausted':
    case 'rate_limited':
      return { ...base, kind, retryAfterSec: 3 };
    case 'paid_not_allowed':
      return { ...base, kind, reason: 'no_consent' };
    default:
      return { ...base, kind };
  }
};

type Setup = {
  scoring?: boolean;
  item?: ShadowItem | null;
  assess?: () => ReturnType<PronunciationProvider['assess']>;
  transcribe?: () => ReturnType<SttProvider['transcribe']>;
  synth?: () => ReturnType<TtsProvider['synthesize']>;
  find?: TtsStore['find'];
  settings?: unknown;
  shadow?: Partial<ShadowStore>;
  now?: () => Date;
  usage?: Ntd;
  providerCallFails?: boolean;
  noPron?: boolean;
};

const pronResult = (over: Partial<PronunciationResult> = {}): PronunciationResult => ({
  score0to100: 82,
  recognizedText: 'the quick brown fox jumps',
  words: WORDS,
  provider: 'azure-speech',
  ...over,
});
const transcriptOf = (over: Partial<Extract<Transcript, { timing: 'words' }>> = {}): Transcript => ({
  text: 'the quick brown fox jumps',
  language: 'en',
  durationMs: 5000,
  provider: 'groq',
  model: 'whisper-large-v3-turbo',
  timing: 'words',
  words: WORDS,
  ...over,
});
const MP3: TtsResult = { audio: new Uint8Array([1, 2, 3]), mime: 'audio/mpeg', durationMs: 5000 };

function setup(o: Setup = {}) {
  const assess = vi.fn<PronunciationProvider['assess']>(() => (o.assess === undefined ? Promise.resolve(ok(pronResult())) : o.assess()));
  const transcribe = vi.fn<SttProvider['transcribe']>(() => (o.transcribe === undefined ? Promise.resolve(ok(transcriptOf())) : o.transcribe()));
  const synthesize = vi.fn<TtsProvider['synthesize']>(() => (o.synth === undefined ? Promise.resolve(ok(MP3)) : o.synth()));
  const pron: PronunciationProvider = { id: 'azure-speech', capability: 'pronunciation', tier: 'free', displayName: 'P', assess };
  const stt: SttProvider = { id: 'groq', capability: 'stt', tier: 'free', displayName: 'S', transcribe };
  const tts: TtsProvider = { id: 'azure-speech', capability: 'tts', tier: 'free', displayName: 'T', synthesize };
  const paidPron: PronunciationProvider = { ...pron, id: 'azure-speech-paid', tier: 'paid' };
  const registry = createRegistry({ providers: o.noPron === true ? [stt, tts] : [pron, paidPron, stt, tts], env: () => undefined });
  const resolve = vi.spyOn(registry, 'resolve');

  const calls: ProviderCallRecord[] = [];
  const logs: string[] = [];
  const inserted: ShadowAttemptInsert[] = [];
  const uploads: { path: string; bytes: Uint8Array }[] = [];
  const item = o.item === undefined ? { source: 'news' as const, text: TEXT, tts_path: null } : o.item;
  const shadow = makeTestShadowStore({
    readShadowItem: () => Promise.resolve(ok(item)),
    uploadAudio: (path, bytes) => {
      uploads.push({ path, bytes });
      return Promise.resolve(ok(null));
    },
    insertAttempt: (row) => {
      inserted.push(row);
      return Promise.resolve(ok(null));
    },
    ...o.shadow,
  });
  const readShadowItem = vi.spyOn(shadow, 'readShadowItem');
  const uploadAudio = vi.spyOn(shadow, 'uploadAudio');
  const insertAttempt = vi.spyOn(shadow, 'insertAttempt');
  const ttsUpload = vi.fn<TtsStore['upload']>(() => Promise.resolve(ok(null)));
  const ttsStore = makeTestTtsStore({
    find: o.find ?? (() => Promise.resolve(ok({ bytes: 30_000 }))),
    upload: ttsUpload,
    recordCall: (r) => {
      calls.push(r);
      return Promise.resolve(o.providerCallFails === true ? err({ kind: 'db_failed' as const, message: 'x' }) : ok(null));
    },
  });
  const userDb = makeTestUserDb({
    insertProviderCall: (r) => {
      calls.push(r);
      return Promise.resolve(o.providerCallFails === true ? err({ kind: 'db_failed' as const, message: 'x' }) : ok(null));
    },
  });
  const usage = vi.fn(() => Promise.resolve(ok(o.usage ?? NtdSchema.parse(0))));
  // v1.33（ADR-024）：預設朗讀改為 gemini；這個檔的假 TTS 是 azure-speech（MP3），所以預設明確存 Azure 設定。
  const azureTts = { tts: { provider: 'azure-speech', voice: 'azure:en-US-AvaNeural' } };
  const rawSettings = { ...azureTts, ...(o.settings ?? (o.scoring === false ? { pronunciation: { scoring: false } } : {})) };
  const settingsStore = makeTestSettingsStore({
    read: () => Promise.resolve(ok({ settings: rawSettings, slotStart: {} })),
    paidUsageThisMonthNtd: usage,
  });
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(
        makeTestRouteDeps({
          now: o.now ?? (() => NOW),
          providers: registry,
          shadowStore: () => shadow,
          ttsStore: () => ttsStore,
          userDb: () => userDb,
          settingsStore: () => settingsStore,
          log: (line) => logs.push(line),
        }),
      ),
    }),
  );
  const post = (parts: FormParts | null) =>
    handle(
      new Request('https://example.test/functions/v1/api/shadow/attempts', {
        method: 'POST',
        headers: { Authorization: 'Bearer a.b.c' },
        body: parts === null ? 'not multipart' : formOf(parts),
      }),
    );
  const noProviderCalls = (): void => {
    expect(assess).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
    expect(synthesize).not.toHaveBeenCalled();
    expect(uploadAudio).not.toHaveBeenCalled();
    expect(insertAttempt).not.toHaveBeenCalled();
  };
  return { post, assess, transcribe, synthesize, resolve, calls, logs, inserted, uploads, readShadowItem, uploadAudio, insertAttempt, ttsUpload, usage, noProviderCalls };
}

async function errorOf(res: Response) {
  return ApiErrorBodySchema.parse(await res.json()).error;
}
const paths = async (res: Response): Promise<(string | undefined)[]> => (await errorOf(res)).issues?.map((i) => i.path) ?? [];

describe('POST /shadow/attempts multipart (AC-T30-1)', () => {
  it('(AC-T30-1) (TC-1) rejects non-multipart, missing audio, missing meta and unparsable meta with 400 validation and no provider calls', async () => {
    const h = setup();
    const notMultipart = await h.post(null);
    expect(notMultipart.status).toBe(400);
    expect(await paths(notMultipart)).toEqual(['body']);
    expect(await paths(await h.post({ meta: [META] }))).toEqual(['audio']);
    expect(await paths(await h.post({ audio: [wavFile(wavOf())] }))).toEqual(['meta']);
    const bad = await h.post({ audio: [wavFile(wavOf())], meta: ['{'] });
    expect(bad.status).toBe(400);
    expect(await paths(bad)).toEqual(['meta']);
    h.noProviderCalls();
    expect(h.readShadowItem).not.toHaveBeenCalled();
    expect(h.resolve).not.toHaveBeenCalled();
  });

  it('(AC-T30-1) (TC-2) reports meta.itemIndex and meta.planDate', async () => {
    const h = setup();
    const a = await h.post({ audio: [wavFile(wavOf())], meta: [JSON.stringify({ planDate: '2026-11-27', itemIndex: 5 })] });
    expect(await paths(a)).toEqual(['meta.itemIndex']);
    const b = await h.post({ audio: [wavFile(wavOf())], meta: [JSON.stringify({ planDate: 'nope', itemIndex: 1 })] });
    expect(await paths(b)).toEqual(['meta.planDate']);
    h.noProviderCalls();
  });

  it('(AC-T30-1) (TC-15) ignores unknown fields; rejects extra meta keys, null meta, non-file audio, file meta and duplicates', async () => {
    const h = setup();
    expect((await h.post({ ...goodForm(), extra: { x: 'ignored' } })).status).toBe(200);

    const cases: { parts: FormParts; expected: string[] }[] = [
      { parts: { audio: [wavFile(wavOf())], meta: [JSON.stringify({ planDate: '2026-11-27', itemIndex: 1, userId: 'u' })] }, expected: ['meta.userId'] },
      { parts: { audio: [wavFile(wavOf())], meta: ['null'] }, expected: ['meta'] },
      { parts: { audio: ['text'], meta: [META] }, expected: ['audio'] },
      { parts: { audio: [wavFile(wavOf())], meta: [new File([META], 'm.json')] }, expected: ['meta'] },
      { parts: { audio: [wavFile(wavOf()), wavFile(wavOf())], meta: [META] }, expected: ['audio'] },
      { parts: { audio: [wavFile(wavOf())], meta: [META, META] }, expected: ['meta'] },
      { parts: { audio: ['text'], meta: ['{'] }, expected: ['audio', 'meta'] },
    ];
    for (const c of cases) {
      const res = await h.post(c.parts);
      expect(res.status).toBe(400);
      expect(await paths(res)).toEqual(c.expected);
    }
    expect(h.assess).toHaveBeenCalledTimes(1); // 只有第一個成功的請求
  });

  it('(AC-T30-1) (TC-19) planDate must be today in Taipei, checked before the plan is read', async () => {
    const h = setup({ item: null });
    for (const planDate of ['2026-11-26', '2026-11-28']) {
      const res = await h.post({ audio: [wavFile(wavOf())], meta: [JSON.stringify({ planDate, itemIndex: 0 })] });
      expect(res.status).toBe(400);
      expect(await paths(res)).toEqual(['meta.planDate']);
    }
    expect(h.readShadowItem).not.toHaveBeenCalled();

    const before = setup({ now: () => new Date('2026-11-27T15:59:59Z') });
    expect((await before.post(goodForm())).status).toBe(200);
    const after = setup({ now: () => new Date('2026-11-27T16:00:00Z') });
    const late = await after.post(goodForm());
    expect(await paths(late)).toEqual(['meta.planDate']);
    after.noProviderCalls();
  });
});

describe('POST /shadow/attempts audio (AC-T30-11, AC-T30-12, AC-T30-13, AC-T30-14)', () => {
  it('(AC-T30-11) (TC-16) accepts exactly 1,048,576 bytes and rejects 1,048,577 before parsing', async () => {
    const h = setup();
    const fill = (total: number): Uint8Array => {
      const base = wavOf(32_000);
      return concat(base, chunk('JUNK', new Uint8Array(total - base.length - 8)));
    };
    const exact = fill(1_048_576);
    expect(exact.length).toBe(1_048_576);
    expect((await h.post(goodForm(exact))).status).toBe(200);

    const over = concat(fill(1_048_576), new Uint8Array(1));
    const res = await h.post(goodForm(over));
    expect(res.status).toBe(400);
    const e = await errorOf(res);
    expect(e.issues).toEqual([{ path: 'audio', message: 'audio is too large' }]); // parser 沒跑：訊息是大小檢查的
    expect(h.assess).toHaveBeenCalledTimes(1);
  });

  it('(AC-T30-11) (TC-17) accepts the three WAV MIME types (case and parameters ignored) or none; rejects mpeg and webm', async () => {
    const h = setup();
    for (const type of ['audio/wav', 'audio/wave', 'audio/x-wav', '', 'audio/WAV', 'audio/wav; codecs=1']) {
      const res = await h.post({ audio: [wavFile(wavOf(), type)], meta: [META] });
      expect(res.status, type).toBe(200);
    }
    for (const type of ['audio/mpeg', 'audio/webm']) {
      const res = await h.post({ audio: [wavFile(wavOf(), type)], meta: [META] });
      expect(res.status).toBe(400);
      expect(await paths(res)).toEqual(['audio']);
    }
    expect(h.assess).toHaveBeenCalledTimes(6);
  });

  it('(AC-T30-11) (TC-18) rejects 8 kHz, stereo, float, wrong blockAlign, fmt after data, and non-WAV content', async () => {
    const h = setup();
    const data = chunk('data', new Uint8Array(32_000));
    const bad: Uint8Array[] = [
      riff(fmt({ rate: 8000, byteRate: 16_000 }), data),
      riff(fmt({ channels: 2, blockAlign: 4, byteRate: 64_000 }), data),
      riff(fmt({ audioFormat: 3 }), data),
      riff(fmt({ blockAlign: 4 }), data),
      riff(data, fmt()),
      new Uint8Array(40_000).fill(0xff),
    ];
    for (const bytes of bad) {
      const res = await h.post(goodForm(bytes));
      expect(res.status).toBe(400);
      expect(await paths(res)).toEqual(['audio']);
    }
    h.noProviderCalls();
  });

  it('(AC-T30-12) (TC-23) rejects an understated data size followed by silence, 0x7f bytes, blank ids, oversize and odd sizes', async () => {
    const h = setup();
    const head = (declared: number, rest: Uint8Array): Uint8Array =>
      riff(fmt(), concat(text('data'), u32(declared), new Uint8Array(declared)), rest);
    const bad = [
      head(32_000, new Uint8Array(960_000)),
      head(32_000, new Uint8Array(960_000).fill(0x7f)),
      head(32_000, chunk('    ', new Uint8Array(2))),
      riff(fmt(), concat(text('data'), u32(64_000), new Uint8Array(32_000))),
      riff(fmt(), concat(text('data'), u32(32_001), new Uint8Array(32_001))),
    ];
    for (const bytes of bad) {
      const res = await h.post(goodForm(bytes));
      expect(res.status).toBe(400);
      expect(await paths(res)).toEqual(['audio']);
    }
    h.noProviderCalls();
  });

  it('(AC-T30-13) (TC-25) compares dataBytes: 9_600 and 960_000 pass; 9_584, 960_002 and 0 are rejected', async () => {
    const h = setup();
    for (const [n, status] of [[9_600, 200], [9_584, 400], [960_000, 200], [960_002, 400], [0, 400]] as const) {
      const res = await h.post(goodForm(wavOf(n)));
      expect(res.status, String(n)).toBe(status);
    }
  });

  it('(AC-T30-14) (TC-26) (TC-28) sends and stores the same normalized bytes: no ignored chunks, no understated tail', async () => {
    const h = setup();
    const withJunk = riff(chunk('LIST', new Uint8Array(6)), fmt(), chunk('data', new Uint8Array(32_000)), chunk('JUNK', new Uint8Array(320_000)));
    expect((await h.post(goodForm(withJunk))).status).toBe(200);
    const sent = h.assess.mock.calls[0]?.[0].bytes;
    const stored = h.uploads[0]?.bytes;
    expect(sent).toBeDefined();
    expect(stored).toBe(sent);
    expect(sent?.length).toBe(44 + 32_000);
    const v = new DataView((sent ?? new Uint8Array(44)).buffer);
    expect(v.getUint32(4, true)).toBe(44 + 32_000 - 8);
    expect(v.getUint32(40, true)).toBe(32_000);
  });
});

describe('POST /shadow/attempts plan, settings and reference (AC-T30-2, AC-T30-3, AC-T30-10)', () => {
  it('(AC-T30-2) (TC-3) answers 503 plan_not_ready when there is no ready item, without calling a provider', async () => {
    const h = setup({ item: null });
    const res = await h.post(goodForm());
    expect(res.status).toBe(503);
    expect((await errorOf(res)).kind).toBe('plan_not_ready');
    h.noProviderCalls();
    expect(h.resolve).not.toHaveBeenCalled();
  });

  it('(AC-T30-3) (TC-4) takes the reference duration from the cached TTS object and does not synthesize', async () => {
    const h = setup();
    const res = await h.post(goodForm());
    expect(res.status).toBe(200);
    expect(h.synthesize).not.toHaveBeenCalled();
    expect((await res.json() as { speedRatio: number }).speedRatio).toBe(1); // 30000 bytes → 5000 ms；說話 0～5000 ms
  });

  it('(AC-T30-3) (TC-5) synthesizes and uploads on a cache miss; a synth failure is returned and nothing is scored', async () => {
    const h = setup({ find: () => Promise.resolve(ok(null)) });
    expect((await h.post(goodForm())).status).toBe(200);
    expect(h.synthesize).toHaveBeenCalledTimes(1);
    expect(h.ttsUpload).toHaveBeenCalledTimes(1);

    const failing = setup({ find: () => Promise.resolve(ok(null)), synth: () => Promise.resolve(err(providerError('timeout', 'tts'))) });
    const res = await failing.post(goodForm());
    expect(res.status).toBe(504);
    expect((await errorOf(res)).kind).toBe('timeout');
    expect(failing.assess).not.toHaveBeenCalled();
  });

  it('(AC-T30-3) (TC-21) a storage read failure is 502 storage_failed (download) without synthesizing; a 0-byte cache is re-synthesized', async () => {
    const broken = setup({ find: () => Promise.resolve(err({ kind: 'storage_failed' as const, op: 'download' as const, message: 'x' })) });
    const res = await broken.post(goodForm());
    expect(res.status).toBe(502);
    const e = await errorOf(res);
    expect(e.kind).toBe('storage_failed');
    expect(broken.synthesize).not.toHaveBeenCalled();

    const zero = setup({ find: () => Promise.resolve(ok({ bytes: 0 })) });
    expect((await zero.post(goodForm())).status).toBe(200);
    expect(zero.synthesize).toHaveBeenCalledTimes(1);
    // 主路徑與副本都是 0 位元組：不寫任何物件（AC-T64-4）。
    expect(zero.ttsUpload).not.toHaveBeenCalled();
  });

  it('(AC-T64-6) (TC-6) a 0-byte main path without a repair copy: scored normally, only the repair copy is inserted, no validation error', async () => {
    const h = setup({ find: (p) => Promise.resolve(ok(p.endsWith('.r1.mp3') ? null : { bytes: 0 })) });
    const res = await h.post(goodForm());
    expect(res.status).toBe(200);
    expect(ShadowResultSchema.safeParse(await res.json()).success).toBe(true);
    expect(h.synthesize).toHaveBeenCalledTimes(1);
    expect(h.ttsUpload).toHaveBeenCalledTimes(1);
    expect(h.ttsUpload.mock.calls[0]?.[0].endsWith('.r1.mp3')).toBe(true);
  });

  it('(AC-T30-10) (TC-21) invalid stored settings are 500 internal; a refused paid provider is 403 with no provider_call', async () => {
    const bad = setup({ settings: { pronunciation: { scoring: 'yes' } } });
    const res = await bad.post(goodForm());
    expect(res.status).toBe(500);
    expect((await errorOf(res)).kind).toBe('internal');
    bad.noProviderCalls();

    const paid = setup({ settings: { pronunciation: { provider: 'azure-speech-paid' } } });
    const refused = await paid.post(goodForm());
    expect(refused.status).toBe(403);
    expect(paid.assess).not.toHaveBeenCalled();
    expect(paid.calls).toHaveLength(0);
  });

  it('(AC-T30-10) (TC-14) passes sumPaidUsageThisMonthNtd to resolve, and logs carry no text or paths', async () => {
    const h = setup({ usage: NtdSchema.parse(42), assess: () => Promise.resolve(ok(pronResult({ recognizedText: FAKE_TEXT_IN_LOG }))), providerCallFails: true });
    await h.post(goodForm());
    expect(h.resolve.mock.calls.some((c) => c[0] === 'pronunciation' && c[2] === 42)).toBe(true);
    for (const line of h.logs) {
      expect(line).not.toContain(FAKE_TEXT_IN_LOG);
      expect(line).not.toContain('quick');
      expect(line).not.toContain(SUB);
      expect(line).not.toContain('shadow/');
    }
  });

  it('(AC-T30-10) (TC-14) makeTestShadowStore returns "not stubbed" for methods that are not overridden', async () => {
    const row: ShadowAttemptInsert = {
      planDate: TODAY,
      itemIndex: 0,
      audioPath: StoragePathSchema.parse(`${USER}/shadow/x.wav`),
      recognizedText: '',
      accuracy: 0,
      speedRatio: 0,
      pronScore: null,
      sttProvider: 'groq',
      pronProvider: null,
      passed: false,
    };
    const store = makeTestShadowStore();
    for (const r of [await store.insertAttempt(row), await store.uploadAudio(row.audioPath, new Uint8Array()), await store.readShadowItem(TODAY, 0)]) {
      expect(!r.ok && r.error.message.startsWith('not stubbed:')).toBe(true);
    }
    expect(makeTestRouteDeps().shadowStore).toBeTypeOf('function');
    expect(Object.keys(ROUTES)).toContain('POST /shadow/attempts');
  });
});

describe('POST /shadow/attempts scoring (AC-T30-4, AC-T30-5, AC-T30-6, AC-T30-7)', () => {
  it('(AC-T30-4) (TC-6) normal mode calls only assess (no "/", 8000 ms) and reports the Azure ids', async () => {
    const h = setup();
    const res = await h.post(goodForm());
    expect(res.status).toBe(200);
    const body = ShadowResultSchema.parse(await res.json());
    expect(body).toMatchObject({ scoring: 'azure', pronScore: 82, passed: true, meta: { sttProvider: 'azure-speech', pronProvider: 'azure-speech' } });
    expect(h.assess).toHaveBeenCalledTimes(1);
    expect(h.assess.mock.calls[0]?.[1]).toBe('The quick brown fox jumps');
    expect(h.assess.mock.calls[0]?.[2]).toEqual({ timeoutMs: ASSESS_TIMEOUT_MS });
    expect(ASSESS_TIMEOUT_MS).toBe(8000);
    expect(h.transcribe).not.toHaveBeenCalled();
    expect(h.inserted[0]).toMatchObject({ sttProvider: 'azure-speech', pronProvider: 'azure-speech', pronScore: 82 });
  });

  it('(AC-T30-5) (TC-7) every assess error is returned as-is; no STT, upload or row', async () => {
    const expected: [ProviderError['kind'], number][] = [
      ['rate_limited', 429],
      ['unavailable', 502],
      ['timeout', 504],
      ['not_configured', 503],
      ['invalid_response', 502],
    ];
    for (const [kind, status] of expected) {
      const h = setup({ assess: () => Promise.resolve(err(providerError(kind))) });
      const res = await h.post(goodForm());
      expect(res.status, kind).toBe(status);
      expect((await errorOf(res)).kind).toBe(kind);
      expect(h.transcribe).not.toHaveBeenCalled();
      expect(h.uploadAudio).not.toHaveBeenCalled();
      expect(h.insertAttempt).not.toHaveBeenCalled();
    }
  });

  it('(AC-T30-6) (TC-8) "off" mode calls only transcribe with word timestamps and 25000 ms', async () => {
    const h = setup({ scoring: false });
    const res = await h.post(goodForm());
    expect(res.status).toBe(200);
    expect(ShadowResultSchema.parse(await res.json())).toMatchObject({ scoring: 'off', pronScore: null, meta: { sttProvider: 'groq', pronProvider: null } });
    expect(h.assess).not.toHaveBeenCalled();
    expect(h.transcribe.mock.calls[0]?.[1]).toEqual({ language: 'en', wordTimestamps: true, timeoutMs: SHADOW_STT_TIMEOUT_MS });
    expect(SHADOW_STT_TIMEOUT_MS).toBe(25_000);
    expect(h.inserted[0]).toMatchObject({ sttProvider: 'groq', pronProvider: null, pronScore: null });
  });

  it('(AC-T30-6) (TC-9) an STT failure is returned; nothing is uploaded or written', async () => {
    const h = setup({ scoring: false, transcribe: () => Promise.resolve(err(providerError('quota_exhausted', 'stt'))) });
    const res = await h.post(goodForm());
    expect(res.status).toBe(429);
    expect(h.assess).not.toHaveBeenCalled();
    expect(h.uploadAudio).not.toHaveBeenCalled();
    expect(h.insertAttempt).not.toHaveBeenCalled();
  });

  it('(AC-T30-6) (TC-20) edge cases of "off" mode: no timing, text without words, empty result, slow speech', async () => {
    const noneTranscript: Transcript = { text: 'the quick', language: 'en', durationMs: 1, provider: 'groq', model: 'whisper-large-v3-turbo', timing: 'none' };
    const a = setup({ scoring: false, transcribe: () => Promise.resolve(ok(noneTranscript)) });
    const resA = await a.post(goodForm());
    expect(resA.status).toBe(502);
    expect(a.uploadAudio).not.toHaveBeenCalled();

    const b = setup({ scoring: false, transcribe: () => Promise.resolve(ok(transcriptOf({ words: [] }))) });
    expect((await b.post(goodForm())).status).toBe(502);
    expect(b.uploadAudio).not.toHaveBeenCalled();

    const c = setup({ scoring: false, transcribe: () => Promise.resolve(ok(transcriptOf({ text: '', words: [] }))) });
    const resC = await c.post(goodForm());
    expect(resC.status).toBe(200);
    expect(await resC.json()).toMatchObject({ accuracy: 0, speedRatio: 0, passed: false });
    expect(c.uploadAudio).toHaveBeenCalledTimes(1);
    expect(c.insertAttempt).toHaveBeenCalledTimes(1);

    const slow = WORDS.map((w, i) => word(w.word, i * 1800, i * 1800 + 1800));
    const d = setup({ scoring: false, transcribe: () => Promise.resolve(ok(transcriptOf({ words: slow }))) });
    expect(await (await d.post(goodForm())).json()).toMatchObject({ passed: false });
  });

  it('(AC-T30-7) (TC-10) passed only depends on accuracy ≥ 0.8 and speed ratio ≥ 0.7, not on the pronunciation score', async () => {
    const run = async (recognizedText: string, spokenMs: number, score = 82): Promise<boolean> => {
      const words = [word('a', 0, spokenMs)];
      const h = setup({ assess: () => Promise.resolve(ok(pronResult({ recognizedText, words, score0to100: score }))) });
      const body = (await (await h.post(goodForm())).json()) as { passed: boolean };
      return body.passed;
    };
    expect(await run('the quick brown fox', 7142)).toBe(true); // 0.8 / 0.7001
    expect(await run('the quick brown', 5000)).toBe(false); // 0.6
    expect(await run('the quick brown fox', 7300)).toBe(false); // speed 0.685
    expect(await run('the quick brown fox jumps', 5000, 10)).toBe(true);
  });
});

describe('POST /shadow/attempts writes (AC-T30-8, AC-T30-9)', () => {
  it('(AC-T30-8) (TC-11) uploads the normalized WAV to <user>/shadow/<date>/<index>-<uuid>.wav and inserts exactly the allowed columns', async () => {
    const spy = vi.spyOn(crypto, 'randomUUID').mockReturnValue(UUID);
    try {
      const h = setup();
      expect((await h.post(goodForm())).status).toBe(200);
      const path = `${SUB}/shadow/${TODAY}/2-${UUID}.wav`;
      expect(h.uploads[0]?.path).toBe(path);
      expect(h.inserted).toEqual([
        {
          planDate: TODAY,
          itemIndex: 2,
          audioPath: path,
          recognizedText: 'the quick brown fox jumps',
          accuracy: 1,
          speedRatio: 1,
          pronScore: 82,
          sttProvider: 'azure-speech',
          pronProvider: 'azure-speech',
          passed: true,
        },
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it('(AC-T30-8) (TC-12) an upload failure is 502 storage_failed and no row; an insert failure is 500 db_failed without deleting the object', async () => {
    const up = setup({ shadow: { uploadAudio: () => Promise.resolve(err({ kind: 'storage_failed' as const, op: 'upload' as const, message: 'x' })) } });
    const res = await up.post(goodForm());
    expect(res.status).toBe(502);
    expect((await errorOf(res)).kind).toBe('storage_failed');
    expect(up.insertAttempt).not.toHaveBeenCalled();

    const row = setup({ shadow: { insertAttempt: () => Promise.resolve(err({ kind: 'db_failed' as const, message: 'x' })) } });
    const res2 = await row.post(goodForm());
    expect(res2.status).toBe(500);
    expect((await errorOf(res2)).kind).toBe('db_failed');
    expect(row.uploadAudio).toHaveBeenCalledTimes(1);
  });

  it('(AC-T30-9) (TC-13) writes one provider_call per external call, and a recording failure does not change the response', async () => {
    const ok1 = setup();
    await ok1.post(goodForm());
    expect(ok1.calls).toEqual([expect.objectContaining({ capability: 'pronunciation', provider: 'azure-speech', errorKind: null })]);

    const failed = setup({ assess: () => Promise.resolve(err(providerError('timeout'))) });
    await failed.post(goodForm());
    expect(failed.calls).toEqual([expect.objectContaining({ capability: 'pronunciation', errorKind: 'timeout' })]);

    const synth = setup({ find: () => Promise.resolve(ok(null)) });
    await synth.post(goodForm());
    expect(synth.calls.map((c) => c.capability)).toEqual(['tts', 'pronunciation']);

    const stt = setup({ scoring: false });
    await stt.post(goodForm());
    expect(stt.calls).toEqual([expect.objectContaining({ capability: 'stt', provider: 'groq', errorKind: null })]);

    const cached = setup();
    await cached.post(goodForm());
    expect(cached.calls.some((c) => c.capability === 'tts')).toBe(false);

    const broken = setup({ providerCallFails: true });
    expect((await broken.post(goodForm())).status).toBe(200);
    expect(broken.logs.some((l) => l.startsWith('shadow recordCall kind='))).toBe(true);

    const noProvider = setup({ noPron: true });
    expect((await noProvider.post(goodForm())).status).toBe(503);
    expect(noProvider.calls).toHaveLength(0);
  });

  it('(AC-T30-16) (TC-39) (AC-T30-9) (TC-13) (AC-T30-6) (TC-9) an STT failure in "off" mode is recorded with its error kind', async () => {
    const h = setup({ scoring: false, transcribe: () => Promise.resolve(err(providerError('quota_exhausted', 'stt'))) });
    expect((await h.post(goodForm())).status).toBe(429);
    expect(h.calls).toEqual([expect.objectContaining({ capability: 'stt', errorKind: 'quota_exhausted' })]);
  });

  it('(AC-T30-16) (TC-40) (AC-T30-10) (TC-14) "off" mode passes the paid usage to resolve for stt', async () => {
    const h = setup({ scoring: false, usage: NtdSchema.parse(42) });
    expect((await h.post(goodForm())).status).toBe(200);
    expect(h.resolve.mock.calls.some((c) => c[0] === 'stt' && c[2] === 42)).toBe(true);
  });
});
