// QA probes for T-029 pending-recordings.ts (AC-T29-12, AC-T29-13): ordering ties, remove/re-put, and error paths driven by a
// hand-written IndexedDB stand-in (not the task's fake) — success only on transaction complete, never an exception.
import { describe, expect, it } from 'vitest';
import { openPendingRecordingStore } from './pending-recordings';
import type { IdbFactoryLike, PendingRecording } from './pending-recordings';
import { createFakeIdb } from './test/fake-idb';

type H = ((e: unknown) => void) | null;
type Req = { result: unknown; error: unknown; onsuccess: H; onerror: H };

function rec(id: string, createdAt: string, kind: 'shadow' | 'evening' = 'shadow'): PendingRecording {
  return { id, kind, mime: kind === 'shadow' ? 'audio/wav' : 'audio/webm', durationMs: 5, createdAt, audio: Uint8Array.from([1, 2, 3]).buffer, meta: { answerId: 'a1', itemIndex: 0 } };
}

function named(name: string): Error {
  const e = new Error(name);
  e.name = name;
  return e;
}

/** Scripted stand-in: every transaction follows `script` (what fires, in which order, with which errors). */
type Script = 'tx-error-quota' | 'tx-error-other' | 'request-error-then-abort' | 'tx-throws' | 'success-then-abort-get';
function scripted(script: Script): IdbFactoryLike {
  const db = {
    createObjectStore: () => undefined,
    transaction: () => {
      if (script === 'tx-throws') throw named('InvalidStateError');
      const tx = { error: null as unknown, oncomplete: null as H, onerror: null as H, onabort: null as H, objectStore: () => store };
      const request = (): Req => {
        const r: Req = { result: undefined, error: null, onsuccess: null, onerror: null };
        queueMicrotask(() => {
          if (script === 'tx-error-quota' || script === 'tx-error-other') {
            r.error = named(script === 'tx-error-quota' ? 'QuotaExceededError' : 'UnknownError');
            r.onerror?.({});
            tx.error = r.error;
            tx.onerror?.({});
            tx.onabort?.({});
          } else if (script === 'request-error-then-abort') {
            r.error = named('ConstraintError');
            r.onerror?.({});
            tx.error = named('AbortError');
            tx.onabort?.({});
          } else {
            r.result = { ...rec('x', '2026-12-03T00:00:00Z') };
            r.onsuccess?.({});
            tx.onabort?.({});
          }
        });
        return r;
      };
      const store = { put: request, get: request, getAll: request, delete: request };
      return tx;
    },
  };
  return {
    open: () => {
      const r = { result: db, error: null, onsuccess: null as H, onerror: null as H, onupgradeneeded: null as H };
      queueMicrotask(() => r.onsuccess?.({}));
      return r;
    },
  };
}

describe('T-029 QA pending recordings', () => {
  it('(QA-78) (AC-T29-12) list sorts by createdAt then id regardless of insert order; remove then re-put works', async () => {
    const opened = await openPendingRecordingStore(createFakeIdb());
    if (!opened.ok) throw new Error('open failed');
    const s = opened.value;
    for (const r of [rec('c', '2026-12-03T02:00:00Z'), rec('b', '2026-12-03T01:00:00Z', 'evening'), rec('a', '2026-12-03T02:00:00Z'), rec('z', '2026-12-02T23:59:59Z')]) {
      expect((await s.put(r)).ok).toBe(true);
    }
    const listed = await s.list();
    expect(listed.ok && listed.value.map((r) => r.id)).toEqual(['z', 'b', 'a', 'c']);
    expect((await s.remove('a')).ok).toBe(true);
    const gone = await s.get('a');
    expect(gone.ok && gone.value).toBeNull();
    expect((await s.put(rec('a', '2026-12-03T00:00:00Z'))).ok).toBe(true);
    const back = await s.get('a');
    expect(back.ok && back.value?.createdAt).toBe('2026-12-03T00:00:00Z');
    const empty = await openPendingRecordingStore(createFakeIdb());
    const none = empty.ok ? await empty.value.list() : null;
    expect(none?.ok && none.value).toEqual([]);
  });

  it('(QA-79) (AC-T29-13) a transaction error carrying QuotaExceededError is quota; any other error is failed; settles once', async () => {
    for (const [script, reason] of [['tx-error-quota', 'quota'], ['tx-error-other', 'failed'], ['request-error-then-abort', 'failed']] as const) {
      const opened = await openPendingRecordingStore(scripted(script));
      if (!opened.ok) throw new Error('open failed');
      const r = await opened.value.put(rec('a', '2026-12-03T00:00:00Z'));
      expect(!r.ok && r.error.reason).toBe(reason);
    }
  });

  it('(QA-80) (AC-T29-13) a request success followed by abort is an error for get too, and a throwing transaction() is failed, not an exception', async () => {
    const aborted = await openPendingRecordingStore(scripted('success-then-abort-get'));
    if (!aborted.ok) throw new Error('open failed');
    const g = await aborted.value.get('x');
    expect(!g.ok && g.error.reason).toBe('failed');
    const throwing = await openPendingRecordingStore(scripted('tx-throws'));
    if (!throwing.ok) throw new Error('open failed');
    for (const r of [await throwing.value.put(rec('a', 't')), await throwing.value.get('a'), await throwing.value.list(), await throwing.value.remove('a')]) {
      expect(!r.ok && r.error.reason).toBe('failed');
    }
  });

  it('(QA-81) (AC-T29-13) open that throws synchronously is failed; the database name/version/keyPath follow decision 5', async () => {
    const r = await openPendingRecordingStore({ open: () => { throw named('SecurityError'); } });
    expect(!r.ok && r.error.reason).toBe('failed');
    const calls: unknown[] = [];
    const created: unknown[] = [];
    const factory: IdbFactoryLike = {
      open: (name, version) => {
        calls.push([name, version]);
        const db = { createObjectStore: (n: string, o: unknown) => void created.push([n, o]), transaction: () => { throw named('x'); } };
        const req = { result: db, error: null, onsuccess: null as H, onerror: null as H, onupgradeneeded: null as H };
        queueMicrotask(() => {
          req.onupgradeneeded?.({});
          req.onsuccess?.({});
        });
        return req;
      },
    };
    expect((await openPendingRecordingStore(factory)).ok).toBe(true);
    expect(calls).toEqual([['english-coach-recordings', 1]]);
    expect(created).toEqual([['pending', { keyPath: 'id' }]]);
  });
});
