import { err, NtdSchema, ok, StoragePathSchema, UserIdSchema, type TtsProvider, type TtsResult, type VoiceId } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import { makeTestSettingsStore, makeTestTtsStore } from '../db/test/fakes.ts';
import type { TtsStore } from '../db/tts-store.ts';
import { createRegistry, DEFAULT_SETTINGS } from '../providers/registry.ts';
import { ensureTtsAudio } from './ensure.ts';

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
        settings: DEFAULT_SETTINGS,
        log: (l) => logs.push(l),
      },
      { path: PATH, text: 'hello', voice: VOICE },
    );
  return { run, synthesize, upload, calls, logs };
}

describe('ensureTtsAudio (AC-T30-3)', () => {
  it('(AC-T30-3) (TC-4) a cache hit uses the object size and does not synthesize or record a call', async () => {
    const h = setup(() => Promise.resolve(ok({ bytes: 30_000 })));
    expect(expectOk(await h.run())).toEqual({ durationMs: 5000, cached: true, ttsProvider: 'azure-speech' });
    expect(h.synthesize).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(0);
  });

  it('(AC-T30-3) (TC-5) a miss synthesizes, uploads and records one call', async () => {
    const h = setup(() => Promise.resolve(ok(null)));
    expect(expectOk(await h.run())).toEqual({ durationMs: 4200, cached: false, ttsProvider: 'azure-speech' });
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.calls).toEqual([expect.objectContaining({ capability: 'tts', errorKind: null })]);
  });

  it('(AC-T30-3) (TC-21) (TC-31) a 0-byte object is treated as a miss and re-synthesized', async () => {
    const h = setup(() => Promise.resolve(ok({ bytes: 0 })));
    expect(expectOk(await h.run()).cached).toBe(false);
    expect(h.synthesize).toHaveBeenCalledTimes(1);
    expect(h.upload).toHaveBeenCalledTimes(1);
  });

  it('(AC-T30-16) (TC-41) (AC-T30-3) (TC-21) a 1- or 2-byte object (duration computes to 0) is treated as a miss', async () => {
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
