import { parseWav16kMono } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { createRecorder } from './recorder';
import type { RecorderContext, RecorderDeps, RecorderNode, RecorderSource, RecorderState, RecorderStream } from './recorder';

type Harness = {
  readonly deps: RecorderDeps;
  readonly log: string[];
  readonly holds: { acquired: number; released: number };
  readonly trackStops: { count: number };
  readonly contextCloses: { count: number };
  readonly connects: unknown[];
  send(data: unknown): void;
  nodeCount(): number;
};

type Options = {
  readonly sampleRate?: number;
  readonly getUserMedia?: (c: MediaStreamConstraints) => Promise<RecorderStream>;
  readonly addModule?: () => Promise<void>;
  readonly noWorklet?: boolean;
};

function harness(options: Options = {}): Harness {
  const log: string[] = [];
  const holds = { acquired: 0, released: 0 };
  const trackStops = { count: 0 };
  const contextCloses = { count: 0 };
  const connects: unknown[] = [];
  const nodes: RecorderNode[] = [];
  const makeStream = (): RecorderStream => ({
    getTracks: () => [
      {
        stop: () => {
          trackStops.count++;
        },
      },
    ],
  });
  const deps: RecorderDeps = {
    getUserMedia:
      options.getUserMedia ??
      ((c) => {
        log.push(`getUserMedia:${JSON.stringify(c)}`);
        return Promise.resolve(makeStream());
      }),
    createContext: (): RecorderContext => {
      log.push('createContext');
      const source: RecorderSource = {
        connect: (destination) => {
          log.push('connect');
          connects.push(destination);
        },
        disconnect: () => {
          log.push('source.disconnect');
        },
      };
      return {
        sampleRate: options.sampleRate ?? 48_000,
        audioWorklet: options.noWorklet === true ? undefined : {
          addModule: (url) => {
            log.push(`addModule:${url}`);
            return options.addModule?.() ?? Promise.resolve();
          },
        },
        createMediaStreamSource: () => source,
        close: () => {
          contextCloses.count++;
          return Promise.resolve();
        },
      };
    },
    createNode: () => {
      log.push('createNode');
      const node: RecorderNode = { port: { onmessage: null }, disconnect: () => undefined };
      nodes.push(node);
      return node;
    },
    workletUrl: '/worklet.js',
    holdUpdate: () => {
      log.push('hold');
      holds.acquired++;
      return () => {
        holds.released++;
      };
    },
  };
  return {
    deps,
    log,
    holds,
    trackStops,
    contextCloses,
    connects,
    send: (data) => {
      const node = nodes[nodes.length - 1];
      node?.port.onmessage?.({ data });
    },
    nodeCount: () => nodes.length,
  };
}

function states(recorder: ReturnType<typeof createRecorder>): RecorderState[] {
  const seen: RecorderState[] = [];
  recorder.subscribe((s) => seen.push(s));
  return seen;
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve: (v: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function named(name: string): Error {
  const e = new Error(name);
  e.name = name;
  return e;
}

const chunk = (n: number, v = 0.25): Float32Array => new Float32Array(n).fill(v);

describe('createRecorder', () => {
  it('(AC-T29-6) (TC-14) start acquires the hold first, wires the node, and never connects to the output', async () => {
    const h = harness();
    const recorder = createRecorder(h.deps);
    const seen = states(recorder);
    const result = await recorder.start();
    expect(result).toEqual({ ok: true, value: null });
    expect(h.log).toEqual(['hold', 'getUserMedia:{"audio":{"channelCount":1}}', 'createContext', 'addModule:/worklet.js', 'createNode', 'connect']);
    expect(h.connects).toHaveLength(1);
    expect(h.log.filter((l) => l === 'connect')).toHaveLength(1); // 只接到節點；節點本身沒有 connect
    expect(seen.map((s) => s.kind)).toEqual(['starting', 'recording']);
    expect(recorder.getState()).toEqual({ kind: 'recording', capturedMs: 0 });
  });

  it('(AC-T29-7) (TC-15) maps errors to reasons', async () => {
    const cases: readonly [string, RecordReason][] = [
      ['NotAllowedError', 'permission_denied'],
      ['SecurityError', 'permission_denied'],
      ['NotFoundError', 'no_microphone'],
      ['OverconstrainedError', 'no_microphone'],
      ['NotReadableError', 'failed'],
    ];
    for (const [name, reason] of cases) {
      const h = harness({ getUserMedia: () => Promise.reject(named(name)) });
      const r = await createRecorder(h.deps).start();
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.reason, name).toBe(reason);
      expect(h.holds).toEqual({ acquired: 1, released: 1 });
    }
    const h = harness({ noWorklet: true });
    const r = await createRecorder(h.deps).start();
    expect(!r.ok && r.error.reason).toBe('unsupported');
    expect(h.trackStops.count).toBe(1);
    expect(h.contextCloses.count).toBe(1);
    expect(h.holds).toEqual({ acquired: 1, released: 1 });
  });

  it('(AC-T29-7) (TC-16) failure cleans up everything and the next start works', async () => {
    let calls = 0;
    const h = harness({
      addModule: () => {
        calls++;
        return calls === 1 ? Promise.reject(named('AbortError')) : Promise.resolve();
      },
    });
    const recorder = createRecorder(h.deps);
    const first = await recorder.start();
    expect(!first.ok && first.error.reason).toBe('failed');
    expect(h.holds).toEqual({ acquired: 1, released: 1 });
    expect(h.trackStops.count).toBe(1);
    expect(h.contextCloses.count).toBe(1);
    expect(recorder.getState()).toEqual({ kind: 'idle' });
    const second = await recorder.start();
    expect(second.ok).toBe(true);
    expect(h.holds.acquired).toBe(2);
    expect(recorder.getState().kind).toBe('recording');
  });

  it('(AC-T29-8) (TC-17) stop returns the joined chunks and releases everything; junk messages are dropped', async () => {
    const h = harness();
    const recorder = createRecorder(h.deps);
    await recorder.start();
    h.send(chunk(4_800));
    h.send(new Float32Array(0));
    h.send('hello');
    h.send(chunk(4_800));
    h.send(chunk(4_800));
    const r = await recorder.stop();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.durationMs).toBe(300);
    expect(r.value.truncated).toBe(false);
    expect(parseWav16kMono(r.value.wav).ok).toBe(true);
    expect(recorder.getState()).toEqual({ kind: 'idle' });
    expect(h.trackStops.count).toBe(1);
    expect(h.contextCloses.count).toBe(1);
    expect(h.holds).toEqual({ acquired: 1, released: 1 });
    expect(h.log).toContain('source.disconnect');
  });

  it('(AC-T29-9) (TC-18) reaching the limit stops capture and releases resources; stop still returns the result', async () => {
    const h = harness({ sampleRate: 48_000 });
    const recorder = createRecorder(h.deps, { maxDurationMs: 100 });
    await recorder.start();
    h.send(chunk(4_000));
    expect(recorder.getState().kind).toBe('recording');
    h.send(chunk(800));
    expect(recorder.getState()).toEqual({ kind: 'limit', capturedMs: 100 });
    expect(h.trackStops.count).toBe(1);
    expect(h.contextCloses.count).toBe(1);
    expect(h.holds).toEqual({ acquired: 1, released: 1 });
    h.send(chunk(4_800));
    const r = await recorder.stop();
    expect(r.ok && r.value.durationMs).toBe(100);
    expect(r.ok && r.value.truncated).toBe(false);
    expect(h.trackStops.count).toBe(1);
    expect(h.holds.released).toBe(1);
    expect(recorder.getState()).toEqual({ kind: 'idle' });
  });

  it('(AC-T29-9) (TC-18) the default 30 s limit truncates the output', async () => {
    const h = harness({ sampleRate: 48_000 });
    const recorder = createRecorder(h.deps);
    await recorder.start();
    for (let i = 0; i < 12; i++) h.send(chunk(120_000));
    expect(recorder.getState()).toEqual({ kind: 'limit', capturedMs: 30_000 });
    const r = await recorder.stop();
    expect(r.ok && r.value.durationMs).toBe(30_000);
  });

  it('(AC-T29-9) (TC-19) recording notifications come every 100 ms, not every chunk', async () => {
    const h = harness({ sampleRate: 48_000 });
    const recorder = createRecorder(h.deps);
    const seen = states(recorder);
    await recorder.start();
    for (let i = 0; i < 375; i++) h.send(chunk(128));
    const recording = seen.filter((s) => s.kind === 'recording');
    expect(recording.length).toBe(11);
    expect(recording[recording.length - 1]).toEqual({ kind: 'recording', capturedMs: 1_000 });
  });

  it('(AC-T29-10) (TC-20) every path releases the hold exactly once', async () => {
    const stopRun = harness();
    const a = createRecorder(stopRun.deps);
    await a.start();
    await a.stop();
    expect(stopRun.holds).toEqual({ acquired: 1, released: 1 });

    const failRun = harness({ getUserMedia: () => Promise.reject(named('NotAllowedError')) });
    await createRecorder(failRun.deps).start();
    expect(failRun.holds).toEqual({ acquired: 1, released: 1 });

    const limitRun = harness();
    const b = createRecorder(limitRun.deps, { maxDurationMs: 100 });
    await b.start();
    limitRun.send(chunk(4_800));
    await b.stop();
    expect(limitRun.holds).toEqual({ acquired: 1, released: 1 });

    const cancelRun = harness();
    const c = createRecorder(cancelRun.deps);
    await c.start();
    c.cancel();
    c.cancel();
    expect(cancelRun.holds).toEqual({ acquired: 1, released: 1 });

    let first = true;
    const retry = harness({ getUserMedia: () => (first ? ((first = false), Promise.reject(named('NotAllowedError'))) : Promise.resolve({ getTracks: () => [] })) });
    const d = createRecorder(retry.deps);
    await d.start();
    await d.start();
    expect(retry.holds).toEqual({ acquired: 2, released: 1 });
    await d.stop();
    expect(retry.holds).toEqual({ acquired: 2, released: 2 });
  });

  it('(AC-T29-11) (TC-21) cancelling while starting ends start with cancelled and frees the late stream', async () => {
    const gate = deferred<RecorderStream>();
    const h = harness({ getUserMedia: () => gate.promise });
    const recorder = createRecorder(h.deps);
    const pending = recorder.start();
    expect(recorder.getState()).toEqual({ kind: 'starting' });
    recorder.cancel();
    expect(recorder.getState()).toEqual({ kind: 'idle' });
    expect(h.holds).toEqual({ acquired: 1, released: 1 });
    let stopped = 0;
    gate.resolve({ getTracks: () => [{ stop: () => { stopped++; } }] });
    const r = await pending;
    expect(!r.ok && r.error.reason).toBe('cancelled');
    expect(stopped).toBe(1);
    expect(h.nodeCount()).toBe(0);
    expect(recorder.getState()).toEqual({ kind: 'idle' });
    expect(h.holds.released).toBe(1);
  });

  it('(AC-T29-11) (TC-22) misuse of start, stop and cancel by state', async () => {
    const h = harness();
    const recorder = createRecorder(h.deps);
    const idleStop = await recorder.stop();
    expect(!idleStop.ok && idleStop.error.reason).toBe('failed');
    recorder.cancel();
    expect(recorder.getState()).toEqual({ kind: 'idle' });
    await recorder.start();
    const again = await recorder.start();
    expect(!again.ok && again.error.reason).toBe('failed');
    expect(recorder.getState().kind).toBe('recording');
    expect(h.holds.acquired).toBe(1);
    h.send(chunk(4_800));
    const r = await recorder.stop();
    expect(r.ok).toBe(true);
  });

  it('(AC-T29-11) (TC-22) stop while starting fails and does not disturb the start', async () => {
    const gate = deferred<RecorderStream>();
    const h = harness({ getUserMedia: () => gate.promise });
    const recorder = createRecorder(h.deps);
    const pending = recorder.start();
    const early = await recorder.stop();
    expect(!early.ok && early.error.reason).toBe('failed');
    gate.resolve({ getTracks: () => [] });
    expect((await pending).ok).toBe(true);
  });

  it('(AC-T29-11) (TC-21) cancel while recording discards data and frees resources', async () => {
    const h = harness();
    const recorder = createRecorder(h.deps);
    await recorder.start();
    h.send(chunk(4_800));
    recorder.cancel();
    expect(recorder.getState()).toEqual({ kind: 'idle' });
    expect(h.trackStops.count).toBe(1);
    expect(h.contextCloses.count).toBe(1);
    expect(h.holds).toEqual({ acquired: 1, released: 1 });
    h.send(chunk(4_800));
    const r = await recorder.stop();
    expect(r.ok).toBe(false);
  });
});

type RecordReason = 'permission_denied' | 'no_microphone' | 'unsupported' | 'cancelled' | 'failed';
