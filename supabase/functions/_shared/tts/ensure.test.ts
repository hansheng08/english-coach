import { err, NtdSchema, ok, StoragePathSchema, UserIdSchema, type TtsProvider, type TtsResult, type VoiceId } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import { makeTestSettingsStore, makeTestTtsStore } from '../db/test/fakes.ts';
import type { TtsStore } from '../db/tts-store.ts';
import { createRegistry, DEFAULT_SETTINGS } from '../providers/registry.ts';
import { ttsRepairPath } from './cache.ts';
import { ensureTtsAudio } from './ensure.ts';
import { makeWav } from './test/wav-fixture.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const PATH = StoragePathSchema.parse(`${USER}/${'a'.repeat(64)}.mp3`);
const VOICE: VoiceId = 'azure:en-US-AvaNeural';
const AUDIO: TtsResult = { audio: new Uint8Array([1, 2, 3]), mime: 'audio/mpeg', durationMs: 4200 };

function setup(find: TtsStore['find'], synth: TtsProvider['synthesize'] = () => Promise.resolve(ok(AUDIO))) {
  const synthesize = vi.fn<TtsProvider['synthesize']>(synth);
  const provider: TtsProvider = { id: 'azure-speech', capability: 'tts', tier: 'free', displayName: 'T', synthesize };
  const calls: ProviderCallRecord[] = [];
  const logs: string[] = [];
  const upload = vi.fn<TtsStore['upload']>(() => Promise.resolve(ok(null)));
  const store = makeTestTtsStore({
    find,
    upload,
    recordCall: (r) => {
      calls.push(r);
      return Promise.resolve(ok(null));
    },
  });
  const run = () =>
    ensureTtsAudio(
      {
        now: () => new Date('2026-11-27T00:00:00Z'),
        store,
        settingsStore: makeTestSettingsStore({ paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(0))) }),
        providers: createRegistry({ providers: [provider], env: () => undefined }),
        // v1.33：預設朗讀改為 gemini；這裡的假供應商是 azure-speech，所以明確指定 Azure 設定（MP3 路徑不變）。
        settings: { ...DEFAULT_SETTINGS, tts: { provider: 'azure-speech' } },
        log: (l) => logs.push(l),
      },
      { path: PATH, text: 'hello', voice: VOICE },
    );
  return { run, synthesize, upload, calls, logs };
}

const REPAIR = ttsRepairPath(PATH);

/** 記憶體裡的 Storage：`upload` 是 insert（已存在不覆寫、算成功）；`sizes` 是路徑 → 位元組數。 */
function setupMap(sizes: Map<string, number>, synth?: TtsProvider['synthesize']) {
  const writes: string[] = [];
  const h = setup(
    (p) => Promise.resolve(ok(sizes.has(p) ? { bytes: sizes.get(p) ?? 0 } : null)),
    synth,
  );
  h.upload.mockImplementation((p, audio) => {
    writes.push(p);
    if (!sizes.has(p)) sizes.set(p, audio.length * 10_000);
    return Promise.resolve(ok(null));
  });
  return { ...h, writes };
}

describe('ensureTtsAudio repair copy (AC-T64-2 … AC-T64-5)', () => {
  it('(AC-T64-2) (TC-2) a missing main path is synthesized once, inserted on the main path and returned as not cached', async () => {
    const h = setupMap(new Map());
    expect(expectOk(await h.run())).toEqual({ durationMs: 4200, cached: false, ttsProvider: 'azure-speech', path: PATH });
    expect(h.writes).toEqual([PATH]);
    expect(h.synthesize).toHaveBeenCalledTimes(1);
    expect(h.upload.mock.calls.every((c) => c[0] === PATH)).toBe(true);
  });

  it('(AC-T64-2) (TC-2) a healthy main path is cached: no synthesis, no call record, main path returned; a find error is 502 storage_failed (download)', async () => {
    const h = setupMap(new Map([[PATH, 30_000]]));
    expect(expectOk(await h.run())).toMatchObject({ cached: true, path: PATH, durationMs: 5000 });
    expect(h.synthesize).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(0);

    const broken = setup(() => Promise.resolve(err({ kind: 'storage_failed' as const, op: 'download' as const, message: 'x' })));
    const e = expectErr(await broken.run());
    expect(e).toMatchObject({ kind: 'storage_failed', op: 'download' });
    expect(broken.synthesize).not.toHaveBeenCalled();
  });

  it('(AC-T64-3) (TC-3) a damaged main path with no repair copy: synthesize once, insert only the repair copy, return it as not cached', async () => {
    for (const bytes of [0, 1, 2]) {
      const h = setupMap(new Map([[PATH, bytes]]));
      const r = expectOk(await h.run());
      expect(r).toMatchObject({ cached: false, path: REPAIR, durationMs: 4200 });
      expect(Number.isInteger(r.durationMs) && r.durationMs > 0).toBe(true);
      expect(h.writes).toEqual([REPAIR]);
      expect(h.synthesize).toHaveBeenCalledTimes(1);
      expect(h.calls).toHaveLength(1);
    }
  });

  it('(AC-T64-3) (TC-3) a damaged main path with a healthy repair copy: no synthesis, no call record, no write, repair path cached', async () => {
    const h = setupMap(new Map([[PATH, 0], [REPAIR, 30_000]]));
    expect(expectOk(await h.run())).toMatchObject({ cached: true, path: REPAIR, durationMs: 5000 });
    expect(h.synthesize).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(0);
    expect(h.writes).toEqual([]);
  });

  it('(AC-T64-4) (TC-4) both damaged: synthesize once, write nothing, return the main path with the synthesized duration', async () => {
    const h = setupMap(new Map([[PATH, 0], [REPAIR, 1]]));
    expect(expectOk(await h.run())).toEqual({ durationMs: 4200, cached: false, ttsProvider: 'azure-speech', path: PATH });
    expect(h.synthesize).toHaveBeenCalledTimes(1);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it('(AC-T64-4) (TC-4) a find error on the repair copy is 502 storage_failed (download) without synthesizing', async () => {
    const storageError = err({ kind: 'storage_failed' as const, op: 'download' as const, message: 'x' });
    const h = setup((p) => Promise.resolve(p === PATH ? ok({ bytes: 0 }) : storageError));
    expect(expectErr(await h.run())).toMatchObject({ kind: 'storage_failed', op: 'download' });
    expect(h.synthesize).not.toHaveBeenCalled();
  });

  it('(AC-T64-4) (TC-4) a synth failure on a damaged main path is returned and records one failed call; nothing is written', async () => {
    const h = setupMap(
      new Map([[PATH, 0]]),
      () => Promise.resolve(err({ kind: 'timeout' as const, provider: 'azure-speech' as const, capability: 'tts' as const, message: 'x' })),
    );
    expect(expectErr(await h.run()).kind).toBe('timeout');
    expect(h.calls).toEqual([expect.objectContaining({ errorKind: 'timeout' })]);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it('(AC-T64-5) (TC-5) every upload is insert-only: the store contract is upsert false, so an already-existing repair copy is not overwritten', async () => {
    const h = setupMap(new Map([[PATH, 0]]));
    expectOk(await h.run());
    // 假 store 的 upload 與 TtsStore 一樣不覆寫既有物件；第二次呼叫直接命中副本。
    const second = expectOk(await h.run());
    expect(second).toMatchObject({ cached: true, path: REPAIR });
    expect(h.writes).toEqual([REPAIR]);
  });

  it('(AC-T64-5) (TC-5) two concurrent repairs of the same damaged main path both succeed and leave one repair object', async () => {
    const sizes = new Map([[PATH, 0]]);
    const a = setupMap(sizes);
    const b = setupMap(sizes);
    const [ra, rb] = await Promise.all([a.run(), b.run()]);
    expect(expectOk(ra).path).toBe(REPAIR);
    expect(expectOk(rb).path).toBe(REPAIR);
    expect([...sizes.keys()].sort()).toEqual([PATH, REPAIR].sort());
    expect(sizes.get(PATH)).toBe(0);
  });

  it('(AC-T64-5) (TC-5) main path raced to a 0-byte object during upload (QA-T64-E8): falls to the repair copy, never returns the damaged main path', async () => {
    const sizes = new Map<string, number>();
    const h = setupMap(sizes);
    h.upload.mockImplementation((p) => {
      h.writes.push(p);
      // 別人搶先寫入 0 位元組；insert-only 所以本次內容不覆寫。
      if (!sizes.has(p)) sizes.set(p, p === PATH ? 0 : 30_000);
      return Promise.resolve(ok(null));
    });
    const r = expectOk(await h.run());
    expect(r).toMatchObject({ cached: false, path: REPAIR, durationMs: 4200 });
    expect(h.synthesize).toHaveBeenCalledTimes(1);
    expect(h.writes).toEqual([PATH, REPAIR]);
  });

  it('(AC-T64-5) (TC-5) repair copy raced to a 0-byte object during upload (QA-T64-E7): find runs 3 times, main path and synthesized duration returned, no further write', async () => {
    const sizes = new Map([[PATH, 0]]);
    const finds: string[] = [];
    const h = setup((p) => {
      finds.push(p);
      return Promise.resolve(ok(sizes.has(p) ? { bytes: sizes.get(p) ?? 0 } : null));
    });
    h.upload.mockImplementation((p) => {
      sizes.set(p, 0);
      return Promise.resolve(ok(null));
    });
    const r = expectOk(await h.run());
    expect(r).toEqual({ durationMs: 4200, cached: false, ttsProvider: 'azure-speech', path: PATH });
    expect(finds).toEqual([PATH, REPAIR, REPAIR]);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.synthesize).toHaveBeenCalledTimes(1);
  });

  it('(AC-T64-5) (TC-5) a find error after upload is 502 storage_failed (download) on both the main path and the repair copy', async () => {
    const storageError = err({ kind: 'storage_failed' as const, op: 'download' as const, message: 'x' });
    const mainMiss = setup((p) => (p === PATH && mainMiss.upload.mock.calls.length > 0 ? Promise.resolve(storageError) : Promise.resolve(ok(null))));
    expect(expectErr(await mainMiss.run())).toMatchObject({ kind: 'storage_failed', op: 'download' });

    const repairMiss = setup((p) => {
      if (p === PATH) return Promise.resolve(ok({ bytes: 0 }));
      return repairMiss.upload.mock.calls.length > 0 ? Promise.resolve(storageError) : Promise.resolve(ok(null));
    });
    expect(expectErr(await repairMiss.run())).toMatchObject({ kind: 'storage_failed', op: 'download' });
  });

  it('(AC-T64-5) (TC-5) a fake store that does not keep the uploaded object (find still null) returns the uploaded path as before', async () => {
    const main = setup(() => Promise.resolve(ok(null)));
    expect(expectOk(await main.run())).toMatchObject({ path: PATH, cached: false });
    const repair = setup((p) => Promise.resolve(ok(p === PATH ? { bytes: 0 } : null)));
    expect(expectOk(await repair.run())).toMatchObject({ path: REPAIR, cached: false });
  });
});

describe('ensureTtsAudio (AC-T30-3)', () => {
  it('(AC-T30-3) (TC-4) a cache hit uses the object size and does not synthesize or record a call', async () => {
    const h = setup(() => Promise.resolve(ok({ bytes: 30_000 })));
    expect(expectOk(await h.run())).toEqual({ durationMs: 5000, cached: true, ttsProvider: 'azure-speech', path: PATH });
    expect(h.synthesize).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(0);
  });

  it('(AC-T30-3) (TC-5) a miss synthesizes, uploads and records one call', async () => {
    const h = setup(() => Promise.resolve(ok(null)));
    expect(expectOk(await h.run())).toEqual({ durationMs: 4200, cached: false, ttsProvider: 'azure-speech', path: PATH });
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.calls).toEqual([expect.objectContaining({ capability: 'tts', errorKind: null })]);
  });

  it('(AC-T30-3) (TC-21) (TC-31) a 0-byte object is a miss: re-synthesized and inserted as a repair copy (never the main path)', async () => {
    const h = setup(() => Promise.resolve(ok({ bytes: 0 })));
    // find 對任何路徑都回 0 位元組：主路徑與副本皆損壞，不寫任何物件（AC-T64-4）。
    expect(expectOk(await h.run()).cached).toBe(false);
    expect(h.synthesize).toHaveBeenCalledTimes(1);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it('(AC-T30-16) (TC-41) (AC-T30-3) (TC-21) a 1- or 2-byte object (duration computes to 0) is a miss', async () => {
    for (const bytes of [1, 2]) {
      const h = setup(() => Promise.resolve(ok({ bytes })));
      expect(expectOk(await h.run()).cached).toBe(false);
      expect(h.synthesize).toHaveBeenCalledTimes(1);
    }
  });

  it('(AC-T30-3) (TC-21) a storage error from find is returned without synthesizing', async () => {
    const h = setup(() => Promise.resolve(err({ kind: 'storage_failed' as const, op: 'download' as const, message: 'x' })));
    expect(expectErr(await h.run()).kind).toBe('storage_failed');
    expect(h.synthesize).not.toHaveBeenCalled();
  });

  it('(AC-T30-9) (TC-13) a synth failure is recorded with its kind and returned; nothing is uploaded', async () => {
    const h = setup(
      () => Promise.resolve(ok(null)),
      () => Promise.resolve(err({ kind: 'timeout' as const, provider: 'azure-speech' as const, capability: 'tts' as const, message: 'x' })),
    );
    expect(expectErr(await h.run()).kind).toBe('timeout');
    expect(h.calls).toEqual([expect.objectContaining({ errorKind: 'timeout' })]);
    expect(h.upload).not.toHaveBeenCalled();
  });
});

// ---- T-067：Gemini（WAV）路徑 ----
const WAV_VOICE: VoiceId = 'gemini:Kore';
const WAV_PATH = StoragePathSchema.parse(`${USER}/${'c'.repeat(64)}.wav`);
const WAV_REPAIR = ttsRepairPath(WAV_PATH);
const GOOD = makeWav();
const WAV_AUDIO: TtsResult = { audio: makeWav({ dataBytes: 9600 }), mime: 'audio/wav', durationMs: 200 };
const storageDown = () => err({ kind: 'storage_failed' as const, op: 'download' as const, message: 'x' });

/** 記憶體裡的 WAV Storage：`objects` 是路徑 → 內容；`find` 回大小、`download` 回內容。 */
function setupWav(objects: Map<string, Uint8Array>, opts: { readonly downloadFails?: boolean } = {}) {
  const synthesize = vi.fn<TtsProvider['synthesize']>(() => Promise.resolve(ok(WAV_AUDIO)));
  const provider: TtsProvider = { id: 'gemini', capability: 'tts', tier: 'free', displayName: 'T', synthesize };
  const writes: string[] = [];
  const downloads: string[] = [];
  const calls: ProviderCallRecord[] = [];
  const store = makeTestTtsStore({
    find: (p) => Promise.resolve(ok(objects.has(p) ? { bytes: objects.get(p)?.length ?? 0 } : null)),
    download: (p) => {
      downloads.push(p);
      const body = objects.get(p);
      return Promise.resolve(opts.downloadFails === true || body === undefined ? storageDown() : ok(body));
    },
    upload: (p, audio) => {
      writes.push(p);
      if (!objects.has(p)) objects.set(p, audio);
      return Promise.resolve(ok(null));
    },
    recordCall: (r) => {
      calls.push(r);
      return Promise.resolve(ok(null));
    },
  });
  const run = () =>
    ensureTtsAudio(
      {
        now: () => new Date('2026-12-22T00:00:00Z'),
        store,
        settingsStore: makeTestSettingsStore({ paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(0))) }),
        providers: createRegistry({ providers: [provider], env: () => undefined }),
        settings: DEFAULT_SETTINGS,
        log: () => undefined,
      },
      { path: WAV_PATH, text: 'hello', voice: WAV_VOICE },
    );
  return { run, synthesize, writes, downloads, calls };
}

describe('ensureTtsAudio with WAV (AC-T67-6)', () => {
  it('(AC-T67-6) (TC-7) a healthy cached WAV is downloaded and parsed: duration comes from the data chunk, no synthesis', async () => {
    const h = setupWav(new Map([[WAV_PATH, GOOD]]));
    expect(expectOk(await h.run())).toEqual({ durationMs: 100, cached: true, ttsProvider: 'gemini', path: WAV_PATH });
    expect(h.downloads).toEqual([WAV_PATH]);
    expect(h.synthesize).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(0);
  });

  it('(AC-T67-6) (TC-7) a missing WAV is synthesized once, inserted on the main path, duration from the adapter, no download', async () => {
    const h = setupWav(new Map());
    expect(expectOk(await h.run())).toEqual({ durationMs: 200, cached: false, ttsProvider: 'gemini', path: WAV_PATH });
    expect(h.writes).toEqual([WAV_PATH]);
    expect(h.downloads).toEqual([]);
    expect(h.calls).toHaveLength(1);
  });

  it('(AC-T67-6) (TC-7) a damaged WAV (0 bytes or unparsable) with no repair copy goes to .r1.wav and leaves the main path alone', async () => {
    for (const bad of [new Uint8Array(0), makeWav({ rate: 16000 }), GOOD.slice(0, 20)]) {
      const objects = new Map([[WAV_PATH, bad]]);
      const h = setupWav(objects);
      expect(expectOk(await h.run())).toMatchObject({ cached: false, path: WAV_REPAIR, durationMs: 200 });
      expect(h.writes).toEqual([WAV_REPAIR]);
      expect(objects.get(WAV_PATH)).toBe(bad);
    }
  });

  it('(AC-T67-6) (TC-7) a damaged main WAV with a healthy repair copy uses it: no synthesis, no call record, duration from parseTtsWav', async () => {
    const h = setupWav(new Map([[WAV_PATH, new Uint8Array(0)], [WAV_REPAIR, GOOD]]));
    expect(expectOk(await h.run())).toEqual({ durationMs: 100, cached: true, ttsProvider: 'gemini', path: WAV_REPAIR });
    expect(h.synthesize).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
  });

  it('(AC-T67-6) (TC-7) both main and repair WAV damaged: synthesize once, write nothing, main path with the synthesized duration', async () => {
    const h = setupWav(new Map([[WAV_PATH, makeWav({ bits: 8 })], [WAV_REPAIR, new Uint8Array(0)]]));
    expect(expectOk(await h.run())).toEqual({ durationMs: 200, cached: false, ttsProvider: 'gemini', path: WAV_PATH });
    expect(h.writes).toEqual([]);
  });

  it('(AC-T67-6) (TC-7) a download failure is 502 storage_failed (download): nothing is synthesized and the object is not treated as damaged', async () => {
    const h = setupWav(new Map([[WAV_PATH, GOOD]]), { downloadFails: true });
    expect(expectErr(await h.run())).toMatchObject({ kind: 'storage_failed', op: 'download' });
    expect(h.synthesize).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
  });

  it('(AC-T67-6) (TC-7) after uploading a WAV only the size is re-checked: no download', async () => {
    const fresh = setupWav(new Map());
    expectOk(await fresh.run());
    expect(fresh.downloads).toEqual([]);
  });

  it('(AC-T67-6) (TC-8) an MP3 cache hit still uses the size: the unstubbed download of the test store is never reached', async () => {
    const h = setup(() => Promise.resolve(ok({ bytes: 30_000 })));
    expect(expectOk(await h.run())).toMatchObject({ durationMs: 5000, cached: true });
  });
});
