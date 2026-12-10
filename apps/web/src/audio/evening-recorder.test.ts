import { describe, expect, it, vi } from 'vitest';
import { createEveningRecorder, EVENING_MAX_DURATION_MS, EVENING_MIME } from './evening-recorder';
import type { EveningChunk, EveningMediaRecorder, EveningRecorderDeps } from './evening-recorder';
import type { RecorderState, RecorderStream } from './recorder';

type Timer = { due: number; run: () => void; active: boolean };

/** 假時鐘：`advance` 依到期時間逐個觸發排程，`now()` 在觸發當下等於該排程的時間。 */
function fakeClock() {
  let time = 0;
  const timers: Timer[] = [];
  return {
    now: () => time,
    schedule: (ms: number, run: () => void) => {
      const t: Timer = { due: time + ms, run, active: true };
      timers.push(t);
      return () => {
        t.active = false;
      };
    },
    advance(ms: number) {
      const target = time + ms;
      for (;;) {
        const next = timers.filter((t) => t.active && t.due <= target).sort((a, b) => a.due - b.due)[0];
        if (next === undefined) break;
        next.active = false;
        time = Math.max(time, next.due);
        next.run();
      }
      time = target;
    },
    active: () => timers.filter((t) => t.active).length,
  };
}

const chunk = (bytes: readonly number[]): EveningChunk => ({
  size: bytes.length,
  arrayBuffer: () => Promise.resolve(new Uint8Array(bytes).buffer),
});

function fakeMediaRecorder() {
  const startArgs: number[] = [];
  let stopCalls = 0;
  const rec: EveningMediaRecorder = {
    start: (ms) => {
      startArgs.push(ms);
    },
    stop: () => {
      stopCalls += 1;
      rec.onstop?.({});
    },
    ondataavailable: null,
    onstop: null,
    onerror: null,
  };
  return {
    rec,
    startArgs,
    stopCalls: () => stopCalls,
    emit: (bytes: readonly number[]) => rec.ondataavailable?.({ data: chunk(bytes) }),
    error: () => rec.onerror?.({}),
  };
}

function fakeStream() {
  const stops = [vi.fn(), vi.fn()];
  const stream: RecorderStream = { getTracks: () => stops.map((stop) => ({ stop })) };
  return { stream, stopped: () => stops.every((s) => s.mock.calls.length === 1) };
}

function setup(overrides: Partial<EveningRecorderDeps> = {}, opts?: { maxDurationMs?: number }) {
  const clock = fakeClock();
  const media = fakeMediaRecorder();
  const media2 = fakeStream();
  const releases = { count: 0 };
  const holds = { count: 0 };
  const getUserMedia = vi.fn<(c: MediaStreamConstraints) => Promise<RecorderStream>>(() => Promise.resolve(media2.stream));
  const createMediaRecorder = vi.fn<EveningRecorderDeps['createMediaRecorder']>(() => media.rec);
  const deps: EveningRecorderDeps = {
    getUserMedia,
    createMediaRecorder,
    isTypeSupported: () => true,
    now: clock.now,
    schedule: clock.schedule,
    holdUpdate: () => {
      holds.count += 1;
      return () => {
        releases.count += 1;
      };
    },
    ...overrides,
  };
  const recorder = createEveningRecorder(deps, opts);
  return { recorder, clock, media, tracks: media2, releases, holds, getUserMedia, createMediaRecorder };
}

const domError = (name: string): Error => {
  const e = new Error(name);
  e.name = name;
  return e;
};

describe('evening recorder', () => {
  it('(AC-T37-21) (TC-1) opens the microphone only on start, with mono audio and webm/opus at 32 kbps, timeslice 1000', async () => {
    const t = setup();
    expect(t.getUserMedia).not.toHaveBeenCalled();
    expect(t.createMediaRecorder).not.toHaveBeenCalled();
    expect(EVENING_MAX_DURATION_MS).toBe(180_000);
    const r = await t.recorder.start();
    expect(r.ok).toBe(true);
    expect(t.getUserMedia).toHaveBeenCalledTimes(1);
    expect(t.getUserMedia).toHaveBeenCalledWith({ audio: { channelCount: 1 } });
    expect(t.createMediaRecorder).toHaveBeenCalledWith(t.tracks.stream, { mimeType: EVENING_MIME, audioBitsPerSecond: 32_000 });
    expect(t.media.startArgs).toEqual([1000]);
    t.recorder.cancel();
  });

  it('(AC-T37-22) (TC-2) microphone and device errors map to their reasons, release the hold once and return to idle', async () => {
    const cases: [unknown, string][] = [
      [domError('NotAllowedError'), 'permission_denied'],
      [domError('SecurityError'), 'permission_denied'],
      [domError('NotFoundError'), 'no_microphone'],
      [domError('OverconstrainedError'), 'no_microphone'],
      [new TypeError('mediaDevices is undefined'), 'unsupported'],
      [domError('AbortError'), 'failed'],
    ];
    for (const [thrown, reason] of cases) {
      const t = setup({ getUserMedia: () => Promise.reject(thrown instanceof Error ? thrown : new Error('x')) });
      const r = await t.recorder.start();
      expect(!r.ok && r.error.reason).toBe(reason);
      expect(t.holds.count).toBe(1);
      expect(t.releases.count).toBe(1);
      expect(t.recorder.getState()).toEqual({ kind: 'idle' });
      expect(t.clock.active()).toBe(0);
    }
  });

  it('(AC-T37-22) (TC-3) unsupported type, MediaRecorder constructor failure and an error event while recording', async () => {
    const unsupported = setup({ isTypeSupported: () => false });
    const a = await unsupported.recorder.start();
    expect(!a.ok && a.error.reason).toBe('unsupported');
    expect(unsupported.releases.count).toBe(1);
    expect(unsupported.recorder.getState()).toEqual({ kind: 'idle' });

    const broken = setup({
      createMediaRecorder: () => {
        throw new Error('no MediaRecorder');
      },
    });
    const b = await broken.recorder.start();
    expect(!b.ok && b.error.reason).toBe('unsupported');
    expect(broken.tracks.stopped()).toBe(true);
    expect(broken.releases.count).toBe(1);
    expect(broken.recorder.getState()).toEqual({ kind: 'idle' });

    const t = setup();
    expect((await t.recorder.start()).ok).toBe(true);
    t.media.error();
    expect(t.tracks.stopped()).toBe(true);
    expect(t.releases.count).toBe(1);
    expect(t.recorder.getState()).toEqual({ kind: 'idle' });
    expect(t.clock.active()).toBe(0);
    const r = await t.recorder.stop();
    expect(!r.ok && r.error.reason).toBe('failed');
    expect(t.releases.count).toBe(1);
  });

  it('(AC-T37-23) (TC-4) notifies recording at 0 then every 100 ms with the clock difference, and stops after unsubscribe', async () => {
    const t = setup();
    const seen: RecorderState[] = [];
    const unsubscribe = t.recorder.subscribe((s) => seen.push(s));
    await t.recorder.start();
    t.clock.advance(100);
    t.clock.advance(150);
    const recording = seen.filter((s) => s.kind === 'recording');
    expect(recording).toEqual([
      { kind: 'recording', capturedMs: 0 },
      { kind: 'recording', capturedMs: 100 },
      { kind: 'recording', capturedMs: 200 },
    ]);
    unsubscribe();
    const before = seen.length;
    t.clock.advance(500);
    expect(seen.length).toBe(before);
    t.recorder.cancel();
  });

  it('(AC-T37-24) (TC-5) one millisecond before the limit it is still recording and the MediaRecorder is not stopped', async () => {
    const t = setup();
    await t.recorder.start();
    t.clock.advance(179_999);
    expect(t.recorder.getState().kind).toBe('recording');
    expect(t.media.stopCalls()).toBe(0);
    expect(t.releases.count).toBe(0);
    t.recorder.cancel();
  });

  it('(AC-T37-24) (TC-6) at 180,000 ms it stops everything once, enters limit, and stop() returns the limited recording', async () => {
    const t = setup();
    await t.recorder.start();
    t.media.emit([1, 2]);
    t.clock.advance(180_000);
    expect(t.recorder.getState()).toEqual({ kind: 'limit', capturedMs: 180_000 });
    expect(t.media.stopCalls()).toBe(1);
    expect(t.tracks.stopped()).toBe(true);
    expect(t.releases.count).toBe(1);
    t.clock.advance(5000);
    expect(t.media.stopCalls()).toBe(1);
    const r = await t.recorder.stop();
    expect(r.ok && { limited: r.value.limited, durationMs: r.value.durationMs, mime: r.value.mime }).toEqual({
      limited: true,
      durationMs: 180_000,
      mime: 'audio/webm',
    });
    expect(t.media.stopCalls()).toBe(1);
    expect(t.releases.count).toBe(1);
    expect(t.recorder.getState()).toEqual({ kind: 'idle' });
    expect(t.clock.active()).toBe(0);
  });

  it('(AC-T37-24) (TC-7) maxDurationMs changes the limit', async () => {
    const t = setup({}, { maxDurationMs: 5_000 });
    await t.recorder.start();
    t.media.emit([9]);
    t.clock.advance(5_000);
    expect(t.recorder.getState()).toEqual({ kind: 'limit', capturedMs: 5_000 });
    const r = await t.recorder.stop();
    expect(r.ok && r.value.durationMs).toBe(5_000);
  });

  it('(AC-T37-25) (TC-8) stop joins the non-empty chunks in order and leaves no timers, tracks or hold behind', async () => {
    const t = setup();
    await t.recorder.start();
    t.media.emit([1, 2, 3]);
    t.media.emit([]);
    t.clock.advance(12_345);
    t.media.emit([4, 5]);
    const r = await t.recorder.stop();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([...new Uint8Array(r.value.audio)]).toEqual([1, 2, 3, 4, 5]);
    expect(r.value).toMatchObject({ mime: 'audio/webm', limited: false, durationMs: 12_345 });
    expect(Number.isInteger(r.value.durationMs)).toBe(true);
    expect(t.media.stopCalls()).toBe(1);
    expect(t.tracks.stopped()).toBe(true);
    expect(t.releases.count).toBe(1);
    expect(t.clock.active()).toBe(0);
    expect(t.recorder.getState()).toEqual({ kind: 'idle' });
  });

  it('(AC-T37-25) (TC-9) stop with no data, while idle, or while starting returns failed', async () => {
    const t = setup();
    const idle = await t.recorder.stop();
    expect(!idle.ok && idle.error.reason).toBe('failed');

    await t.recorder.start();
    const empty = await t.recorder.stop();
    expect(!empty.ok && empty.error.reason).toBe('failed');
    expect(t.releases.count).toBe(1);

    let resolveMedia: (s: RecorderStream) => void = () => undefined;
    const pending = new Promise<RecorderStream>((resolve) => {
      resolveMedia = resolve;
    });
    const s = setup({ getUserMedia: () => pending });
    const starting = s.recorder.start();
    expect(s.recorder.getState()).toEqual({ kind: 'starting' });
    const early = await s.recorder.stop();
    expect(!early.ok && early.error.reason).toBe('failed');
    resolveMedia(s.tracks.stream);
    expect((await starting).ok).toBe(true);
    expect(s.recorder.getState().kind).toBe('recording');
    s.recorder.cancel();
  });

  it('(AC-T37-26) (TC-10) cancel works in every state without releasing the hold twice; a cancelled start stops its own tracks', async () => {
    const idle = setup();
    idle.recorder.cancel();
    expect(idle.releases.count).toBe(0);

    const recording = setup();
    await recording.recorder.start();
    recording.recorder.cancel();
    recording.recorder.cancel();
    expect(recording.releases.count).toBe(1);
    expect(recording.tracks.stopped()).toBe(true);
    expect(recording.clock.active()).toBe(0);
    expect(recording.recorder.getState()).toEqual({ kind: 'idle' });

    const limit = setup();
    await limit.recorder.start();
    limit.clock.advance(180_000);
    limit.recorder.cancel();
    expect(limit.releases.count).toBe(1);
    expect(limit.recorder.getState()).toEqual({ kind: 'idle' });

    const old = fakeStream();
    const fresh = fakeStream();
    const resolvers: ((s: RecorderStream) => void)[] = [];
    const t = setup({
      getUserMedia: () =>
        new Promise<RecorderStream>((resolve) => {
          resolvers.push(resolve);
        }),
    });
    const first = t.recorder.start();
    t.recorder.cancel();
    expect(t.recorder.getState()).toEqual({ kind: 'idle' });
    const second = t.recorder.start();
    resolvers[0]?.(old.stream);
    const firstResult = await first;
    expect(!firstResult.ok && firstResult.error.reason).toBe('cancelled');
    expect(old.stopped()).toBe(true);
    resolvers[1]?.(fresh.stream);
    expect((await second).ok).toBe(true);
    expect(t.recorder.getState().kind).toBe('recording');
    expect(fresh.stopped()).toBe(false);
    expect(t.holds.count).toBe(2);
    expect(t.releases.count).toBe(1);
    const again = await t.recorder.start();
    expect(!again.ok && again.error.reason).toBe('failed');
    expect(t.recorder.getState().kind).toBe('recording');
    t.recorder.cancel();
    expect(t.releases.count).toBe(2);
  });
});
