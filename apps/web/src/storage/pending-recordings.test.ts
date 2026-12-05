import { describe, expect, it } from 'vitest';
import { openPendingRecordingStore } from './pending-recordings';
import type { PendingRecording, PendingRecordingStore } from './pending-recordings';
import { createFakeIdb } from './test/fake-idb';
import type { FakeIdbOptions } from './test/fake-idb';

/** 固定種子的偽隨機位元組（不用 Math.random）。 */
function bytes(length: number, seed: number): ArrayBuffer {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) {
    x = (Math.imul(x, 1_103_515_245) + 12_345) >>> 0;
    out[i] = x >>> 24;
  }
  out[0] = 0;
  out[1] = 255;
  return out.buffer;
}

function recording(id: string, createdAt: string, over: Partial<PendingRecording> = {}): PendingRecording {
  return { id, kind: 'shadow', mime: 'audio/wav', durationMs: 1_234, createdAt, audio: bytes(16, 7), meta: { planDate: '2026-12-03', itemIndex: 2 }, ...over };
}

async function open(options?: FakeIdbOptions): Promise<{ store: PendingRecordingStore; idb: ReturnType<typeof createFakeIdb> }> {
  const idb = createFakeIdb(options);
  const r = await openPendingRecordingStore(idb);
  if (!r.ok) throw new Error(r.error.message);
  return { store: r.value, idb };
}

async function must<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: { message: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

describe('pending recording store', () => {
  it('(AC-T29-12) (TC-23) round-trips wav and webm records byte for byte', async () => {
    const { store } = await open();
    const wav = recording('a', '2026-12-03T01:00:00Z', { audio: bytes(100_000, 1) });
    const webm = recording('b', '2026-12-03T02:00:00Z', { kind: 'evening', mime: 'audio/webm', durationMs: 90_000, audio: bytes(100_000, 2), meta: { answerId: 'x' } });
    expect((await store.put(wav)).ok).toBe(true);
    expect((await store.put(webm)).ok).toBe(true);
    for (const expected of [wav, webm]) {
      const got = await must(store.get(expected.id));
      expect(got).not.toBeNull();
      if (got === null) continue;
      expect(new Uint8Array(got.audio)).toEqual(new Uint8Array(expected.audio));
      expect({ ...got, audio: null }).toEqual({ ...expected, audio: null });
    }
  });

  it('(AC-T29-12) (TC-24) overwrite, missing get/remove, and list ordering', async () => {
    const { store } = await open();
    await store.put(recording('a', '2026-12-03T01:00:00Z', { durationMs: 1 }));
    await store.put(recording('a', '2026-12-03T01:00:00Z', { durationMs: 2 }));
    expect((await must(store.get('a')))?.durationMs).toBe(2);
    expect(await must(store.get('missing'))).toBeNull();
    expect((await store.remove('missing')).ok).toBe(true);
    await store.put(recording('c', '2026-12-03T03:00:00Z'));
    await store.put(recording('b2', '2026-12-03T02:00:00Z'));
    await store.put(recording('b1', '2026-12-03T02:00:00Z'));
    const ids = (await must(store.list())).map((r) => r.id);
    expect(ids).toEqual(['a', 'b1', 'b2', 'c']);
    expect((await store.remove('a')).ok).toBe(true);
    expect(await must(store.get('a'))).toBeNull();
  });

  it('(AC-T29-12) (TC-25) returned objects are copies and data survives reopening', async () => {
    const { store, idb } = await open();
    await store.put(recording('a', '2026-12-03T01:00:00Z'));
    const got = await must(store.get('a'));
    if (got === null) throw new Error('missing');
    new Uint8Array(got.audio)[3] = 99;
    Object.assign(got.meta, { planDate: 'changed' });
    const again = await must(store.get('a'));
    expect(again?.meta).toEqual({ planDate: '2026-12-03', itemIndex: 2 });
    expect(new Uint8Array(again?.audio ?? new ArrayBuffer(0))[3]).not.toBe(99);
    const reopened = await openPendingRecordingStore(idb);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(idb.opens.count).toBe(2);
    expect((await must(reopened.value.get('a')))?.id).toBe('a');
    expect(await must(reopened.value.list())).toHaveLength(1);
  });

  it('(AC-T29-13) (TC-26) missing factory is unsupported and a failing open is failed', async () => {
    const none = await openPendingRecordingStore(undefined);
    expect(!none.ok && none.error.reason).toBe('unsupported');
    const bad = await openPendingRecordingStore(createFakeIdb({ openError: true }));
    expect(!bad.ok && bad.error.reason).toBe('failed');
  });

  it('(AC-T29-13) (TC-27) quota errors map to quota; an abort before complete fails and writes nothing', async () => {
    const thrown = await open({ putFailure: 'throw-quota' });
    const a = await thrown.store.put(recording('a', '2026-12-03T01:00:00Z'));
    expect(!a.ok && a.error.reason).toBe('quota');

    const quotaAbort = await open({ putFailure: 'abort-quota' });
    const b = await quotaAbort.store.put(recording('a', '2026-12-03T01:00:00Z'));
    expect(!b.ok && b.error.reason).toBe('quota');
    expect(quotaAbort.idb.records.size).toBe(0);

    const aborted = await open({ putFailure: 'abort-after-success' });
    const c = await aborted.store.put(recording('a', '2026-12-03T01:00:00Z'));
    expect(!c.ok && c.error.reason).toBe('failed');
    expect(aborted.idb.records.size).toBe(0);
    expect(await must(aborted.store.get('a'))).toBeNull();
  });
});
