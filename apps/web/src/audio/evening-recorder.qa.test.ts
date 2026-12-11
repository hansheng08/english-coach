import { describe, expect, it, vi } from 'vitest';
import { createEveningRecorder, EVENING_MAX_DURATION_MS, EVENING_MIME } from './evening-recorder';
import type { EveningMediaRecorder, EveningRecorderDeps } from './evening-recorder';
import type { RecorderState, RecorderStream } from './recorder';

// QA probes for T-037b (ARCHITECTURE §9, TechLead 決定 2、4、5). Expected values come from the ticket only.

type Timer = { due: number; run: () => void; active: boolean };

/** 手動推進的假時鐘；`start` 可以不是 0（真的 performance.now 不從 0 起算）。 */
function fakeClock(start: number) {
  let time = start;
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
    /** 依到期時間觸發排程。 */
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
    /** 只讓時間前進、不觸發任何排程（模擬背景分頁的計時器被延後）。 */
    jump(ms: number) {
      time += ms;
    },
  };
}

function setup(opts: { clockStart?: number; maxDurationMs?: number; getUserMedia?: EveningRecorderDeps['getUserMedia'] } = {}) {
  const clock = fakeClock(opts.clockStart ?? 0);
  let stopCalls = 0;
  const rec: EveningMediaRecorder = {
    start: () => undefined,
    stop: () => {
      stopCalls += 1;
      rec.onstop?.({});
    },
    ondataavailable: null,
    onstop: null,
    onerror: null,
  };
  const trackStops = [vi.fn(), vi.fn()];
  const stream: RecorderStream = { getTracks: () => trackStops.map((stop) => ({ stop })) };
  const holds = { taken: 0, released: 0 };
  const isTypeSupported = vi.fn<(mime: string) => boolean>(() => true);
  const createMediaRecorder = vi.fn<EveningRecorderDeps['createMediaRecorder']>(() => rec);
  const deps: EveningRecorderDeps = {
    getUserMedia: opts.getUserMedia ?? (() => Promise.resolve(stream)),
    createMediaRecorder,
    isTypeSupported,
    now: clock.now,
    schedule: clock.schedule,
    holdUpdate: () => {
      holds.taken += 1;
      return () => {
        holds.released += 1;
      };
    },
  };
  const recorder = createEveningRecorder(deps, opts.maxDurationMs === undefined ? undefined : { maxDurationMs: opts.maxDurationMs });
  const emit = (bytes: readonly number[]) =>
    rec.ondataavailable?.({ data: { size: bytes.length, arrayBuffer: () => Promise.resolve(new Uint8Array(bytes).buffer) } });
  return { recorder, clock, holds, isTypeSupported, createMediaRecorder, emit, stopCalls: () => stopCalls, tracksStopped: () => trackStops.every((s) => s.mock.calls.length === 1), stream };
}

describe('T-037b QA evening recorder', () => {
  it('(QA-T37B-1) (AC-T37-21) EVENING_MIME is exactly audio/webm;codecs=opus and is what isTypeSupported and MediaRecorder receive', async () => {
    expect(EVENING_MIME).toBe('audio/webm;codecs=opus');
    expect(EVENING_MAX_DURATION_MS).toBe(180_000);
    const t = setup();
    expect((await t.recorder.start()).ok).toBe(true);
    expect(t.isTypeSupported).toHaveBeenCalledWith('audio/webm;codecs=opus');
    expect(t.createMediaRecorder).toHaveBeenCalledWith(t.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32_000 });
    t.recorder.cancel();
  });

  it('(QA-T37B-2) (AC-T37-23) (AC-T37-25) with a clock that does not start at 0, capturedMs and durationMs are differences from the start', async () => {
    const t = setup({ clockStart: 1_000_000 });
    const seen: RecorderState[] = [];
    t.recorder.subscribe((s) => seen.push(s));
    expect((await t.recorder.start()).ok).toBe(true);
    t.clock.advance(100);
    expect(seen.filter((s) => s.kind === 'recording')).toEqual([
      { kind: 'recording', capturedMs: 0 },
      { kind: 'recording', capturedMs: 100 },
    ]);
    t.emit([7, 8]);
    t.clock.advance(12_245);
    const r = await t.recorder.stop();
    expect(r.ok && r.value).toMatchObject({ durationMs: 12_345, limited: false });
  });

  it('(QA-T37B-3) (AC-T37-24) a maxDurationMs that is not a multiple of 100 stops exactly at the limit', async () => {
    const t = setup({ maxDurationMs: 5_050 });
    expect((await t.recorder.start()).ok).toBe(true);
    t.emit([1]);
    t.clock.advance(5_049);
    expect(t.recorder.getState().kind).toBe('recording');
    expect(t.stopCalls()).toBe(0);
    t.clock.advance(1);
    expect(t.recorder.getState()).toEqual({ kind: 'limit', capturedMs: 5_050 });
    expect(t.stopCalls()).toBe(1);
    expect(t.tracksStopped()).toBe(true);
    expect(t.holds.released).toBe(1);
    const r = await t.recorder.stop();
    expect(r.ok && r.value).toMatchObject({ durationMs: 5_050, limited: true });
  });

  it('(QA-T37B-4) (AC-T37-24) durationMs never exceeds the limit even when timers fire late', async () => {
    const t = setup();
    expect((await t.recorder.start()).ok).toBe(true);
    t.emit([1, 2, 3]);
    t.clock.jump(200_000);
    const r = await t.recorder.stop();
    expect(r.ok).toBe(true);
    const d = r.ok ? r.value.durationMs : -1;
    expect(Number.isInteger(d)).toBe(true);
    expect(d).toBeLessThanOrEqual(180_000);
  });

  it('(QA-T37B-5) (AC-T37-26) start() while starting or in limit returns failed and leaves the running session alone', async () => {
    let grant: (s: RecorderStream) => void = () => undefined;
    const trackStop = vi.fn();
    const stream: RecorderStream = { getTracks: () => [{ stop: trackStop }] };
    const t = setup({
      maxDurationMs: 1_000,
      getUserMedia: () =>
        new Promise<RecorderStream>((resolve) => {
          grant = resolve;
        }),
    });
    const first = t.recorder.start();
    expect(t.recorder.getState().kind).toBe('starting');
    const again = await t.recorder.start();
    expect(!again.ok && again.error.reason).toBe('failed');
    expect(t.recorder.getState().kind).toBe('starting');
    grant(stream);
    expect((await first).ok).toBe(true);
    expect(t.holds.taken).toBe(1);
    t.emit([9]);
    t.clock.advance(1_000);
    expect(t.recorder.getState()).toEqual({ kind: 'limit', capturedMs: 1_000 });
    const inLimit = await t.recorder.start();
    expect(!inLimit.ok && inLimit.error.reason).toBe('failed');
    expect(t.recorder.getState()).toEqual({ kind: 'limit', capturedMs: 1_000 });
    expect(t.holds.taken).toBe(1);
    const r = await t.recorder.stop();
    expect(r.ok && r.value).toMatchObject({ durationMs: 1_000, limited: true });
    expect(t.holds.released).toBe(1);
  });
});
