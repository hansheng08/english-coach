// QA probes for T-029 recorder.ts (AC-T29-6 ~ AC-T29-11): error names from decision 4, cleanup when cancelled at each await,
// exact limit boundary, disconnects on stop, and a restart while an old cancelled start is still pending.
import { describe, expect, it } from 'vitest';
import { createRecorder } from './recorder';
import type { RecorderContext, RecorderDeps, RecorderNode, RecorderState, RecorderStream } from './recorder';

type Gate = { promise: Promise<void>; open: () => void };
function gate(): Gate {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((r) => {
    open = r;
  });
  return { promise, open };
}

function named(name: string): Error {
  const e = new Error(name);
  e.name = name;
  return e;
}

type Probe = {
  deps: RecorderDeps;
  counts: { holds: number; releases: number; trackStops: number; closes: number; contexts: number; nodeDisconnects: number; sourceDisconnects: number; destinationConnects: number };
  nodes: RecorderNode[];
  send(data: unknown): void;
};

function probe(opts: { gum?: () => Promise<RecorderStream>; addModule?: () => Promise<void>; rate?: number } = {}): Probe {
  const counts = { holds: 0, releases: 0, trackStops: 0, closes: 0, contexts: 0, nodeDisconnects: 0, sourceDisconnects: 0, destinationConnects: 0 };
  const inc =
    (k: keyof typeof counts) =>
    (): void => {
      counts[k]++;
    };
  const nodes: RecorderNode[] = [];
  const stream = (): RecorderStream => ({ getTracks: () => [{ stop: inc('trackStops') }, { stop: inc('trackStops') }] });
  const destination = { kind: 'speaker' };
  const deps: RecorderDeps = {
    getUserMedia: opts.gum ?? (() => Promise.resolve(stream())),
    createContext: (): RecorderContext & { destination: unknown } => {
      counts.contexts++;
      return {
        sampleRate: opts.rate ?? 48_000,
        destination,
        audioWorklet: { addModule: () => opts.addModule?.() ?? Promise.resolve() },
        createMediaStreamSource: () => ({
          connect: (d: unknown) => {
            if (d === destination) counts.destinationConnects++;
          },
          disconnect: inc('sourceDisconnects'),
        }),
        close: () => {
          counts.closes++;
          return Promise.resolve();
        },
      };
    },
    createNode: () => {
      const node: RecorderNode & { connect: (d: unknown) => void } = {
        port: { onmessage: null },
        disconnect: inc('nodeDisconnects'),
        connect: (d: unknown) => {
          if (d === destination) counts.destinationConnects++;
        },
      };
      nodes.push(node);
      return node;
    },
    workletUrl: '/w.js',
    holdUpdate: () => {
      counts.holds++;
      return inc('releases');
    },
  };
  return { deps, counts, nodes, send: (data) => nodes[nodes.length - 1]?.port.onmessage?.({ data }) };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('T-029 QA recorder', () => {
  it('(QA-71) (AC-T29-7) SecurityError → permission_denied, OverconstrainedError → no_microphone, a plain Error → failed; each releases the hold once', async () => {
    const cases: [Error, string][] = [
      [named('SecurityError'), 'permission_denied'],
      [named('OverconstrainedError'), 'no_microphone'],
      [new Error('boom'), 'failed'],
      [named('AbortError'), 'failed'],
    ];
    for (const [thrown, reason] of cases) {
      const p = probe({ gum: () => Promise.reject(thrown) });
      const rec = createRecorder(p.deps);
      const r = await rec.start();
      expect(!r.ok && r.error.reason).toBe(reason);
      expect(p.counts).toMatchObject({ holds: 1, releases: 1, contexts: 0 });
      expect(rec.getState().kind).toBe('idle');
    }
  });

  it('(QA-72) (AC-T29-11) (AC-T29-10) cancel while the worklet module is loading: start → cancelled, tracks stopped, context closed once, hold released once, no node', async () => {
    const g = gate();
    const p = probe({ addModule: () => g.promise });
    const rec = createRecorder(p.deps);
    const started = rec.start();
    await flush();
    expect(rec.getState().kind).toBe('starting');
    rec.cancel();
    expect(rec.getState().kind).toBe('idle');
    g.open();
    const r = await started;
    expect(!r.ok && r.error.reason).toBe('cancelled');
    expect(p.counts).toMatchObject({ holds: 1, releases: 1, trackStops: 2, closes: 1 });
    expect(p.nodes.length).toBe(0);
    expect(rec.getState().kind).toBe('idle');
  });

  it('(QA-73) (AC-T29-11) a new start right after cancelling a pending start is not disturbed when the old start settles', async () => {
    const first = gate();
    let call = 0;
    const p = probe({
      gum: () => {
        call++;
        const s: RecorderStream = { getTracks: () => [{ stop: () => { p.counts.trackStops++; } }] };
        return call === 1 ? first.promise.then(() => s) : Promise.resolve(s);
      },
    });
    const rec = createRecorder(p.deps);
    const old = rec.start();
    await flush();
    rec.cancel();
    const fresh = await rec.start();
    expect(fresh.ok).toBe(true);
    expect(rec.getState().kind).toBe('recording');
    first.open();
    const r = await old;
    expect(!r.ok && r.error.reason).toBe('cancelled');
    expect(rec.getState().kind).toBe('recording');
    p.send(new Float32Array(4_800).fill(0.1));
    const stopped = await rec.stop();
    expect(stopped.ok && stopped.value.durationMs).toBe(100);
    expect(p.counts.holds).toBe(2);
    expect(p.counts.releases).toBe(2);
  });

  it('(QA-74) (AC-T29-8) stop disconnects source and node, stops every track, closes the context, never connects to the speaker', async () => {
    const p = probe();
    const rec = createRecorder(p.deps);
    expect((await rec.start()).ok).toBe(true);
    p.send(new Float32Array(480).fill(0.2));
    p.send(new Float64Array(480));
    p.send([0.1, 0.2]);
    const r = await rec.stop();
    expect(r.ok && r.value.durationMs).toBe(10);
    expect(p.counts).toMatchObject({ trackStops: 2, closes: 1, nodeDisconnects: 1, sourceDisconnects: 1, destinationConnects: 0, releases: 1 });
    p.send(new Float32Array(480));
    expect(rec.getState().kind).toBe('idle');
  });

  it('(QA-75) (AC-T29-9) one sample short of the limit keeps recording; reaching it exactly gives limit with the real capturedMs', async () => {
    const p = probe();
    const rec = createRecorder(p.deps, { maxDurationMs: 100 });
    const seen: RecorderState[] = [];
    rec.subscribe((s) => seen.push(s));
    await rec.start();
    p.send(new Float32Array(4_799).fill(0.1));
    expect(rec.getState().kind).toBe('recording');
    expect(p.counts.releases).toBe(0);
    p.send(new Float32Array(1).fill(0.1));
    expect(rec.getState()).toEqual({ kind: 'limit', capturedMs: 100 });
    expect(p.counts).toMatchObject({ releases: 1, trackStops: 2, closes: 1 });
    expect(seen.filter((s) => s.kind === 'limit').length).toBe(1);
    const again = await rec.start();
    expect(!again.ok && again.error.reason).toBe('failed');
    expect(rec.getState().kind).toBe('limit');
    const r = await rec.stop();
    expect(r.ok && r.value.truncated).toBe(false);
    expect(r.ok && r.value.durationMs).toBe(100);
    expect(p.counts.releases).toBe(1);
    expect(p.counts.closes).toBe(1);
  });

  it('(QA-76) (AC-T29-9) a single big chunk past the default 30 s limit gives limit and a truncated 30 s WAV', async () => {
    const p = probe({ rate: 44_100 });
    const rec = createRecorder(p.deps);
    await rec.start();
    p.send(new Float32Array(44_100 * 31).fill(0.1));
    expect(rec.getState()).toEqual({ kind: 'limit', capturedMs: 31_000 });
    const r = await rec.stop();
    expect(r.ok && r.value.truncated).toBe(true);
    expect(r.ok && r.value.wav.byteLength).toBe(960_044);
  });

  it('(QA-77) (AC-T29-11) (AC-T29-10) cancel after limit releases nothing twice; stop afterwards fails; cancel in idle notifies nobody', async () => {
    const p = probe();
    const rec = createRecorder(p.deps, { maxDurationMs: 50 });
    await rec.start();
    p.send(new Float32Array(2_400));
    expect(rec.getState().kind).toBe('limit');
    const seen: RecorderState[] = [];
    rec.subscribe((s) => seen.push(s));
    rec.cancel();
    expect(rec.getState().kind).toBe('idle');
    expect(p.counts).toMatchObject({ releases: 1, closes: 1, trackStops: 2 });
    const r = await rec.stop();
    expect(!r.ok && r.error.reason).toBe('failed');
    seen.length = 0;
    rec.cancel();
    expect(seen).toEqual([]);
  });

  it('(QA-85) (AC-T29-11) (AC-T29-10) stop while starting fails without touching the pending start: it still records, keeps its hold, and stops normally', async () => {
    const g = gate();
    const p = probe({ addModule: () => g.promise });
    const rec = createRecorder(p.deps);
    const started = rec.start();
    await flush();
    const early = await rec.stop();
    expect(!early.ok && early.error.reason).toBe('failed');
    expect(p.counts).toMatchObject({ releases: 0, trackStops: 0, closes: 0 });
    expect(rec.getState().kind).toBe('starting');
    g.open();
    expect((await started).ok).toBe(true);
    expect(rec.getState().kind).toBe('recording');
    p.send(new Float32Array(9_600).fill(0.1));
    const r = await rec.stop();
    expect(r.ok && r.value.durationMs).toBe(200);
    expect(p.counts).toMatchObject({ holds: 1, releases: 1, trackStops: 2, closes: 1 });
  });
});
