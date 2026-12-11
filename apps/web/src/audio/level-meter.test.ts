import { describe, expect, it } from 'vitest';
import { startLevelMeter } from './level-meter';
import type { LevelMeterDeps, MeterAnalyser } from './level-meter';

function makeFakes(amplitude: number) {
  const log = { timers: new Map<number, { fn: () => void; ms: number }>(), stopped: 0, closed: 0, nextId: 1 };
  const analyser: MeterAnalyser = {
    fftSize: 0,
    getFloatTimeDomainData(buf) {
      buf.fill(amplitude);
    },
  };
  const deps: LevelMeterDeps = {
    getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop: () => (log.stopped += 1) }] }),
    createContext: () => ({
      createMediaStreamSource: () => ({ connect: () => undefined, disconnect: () => undefined }),
      createAnalyser: () => analyser,
      close: () => {
        log.closed += 1;
        return Promise.resolve();
      },
    }),
    setInterval: (fn, ms) => {
      const id = log.nextId++;
      log.timers.set(id, { fn, ms });
      return id;
    },
    clearInterval: (h) => {
      log.timers.delete(h as number);
    },
  };
  return { deps, log };
}

describe('level-meter', () => {
  it('(AC-T28-4) (TC-5) emits one dB value per 20 ms tick and releases everything on stop', async () => {
    const { deps, log } = makeFakes(0.1);
    const levels: number[] = [];
    const r = await startLevelMeter(deps, (db) => levels.push(db));
    if (!r.ok) throw new Error('expected ok');
    expect([...log.timers.values()].map((t) => t.ms)).toEqual([20]);
    for (const t of log.timers.values()) {
      t.fn();
      t.fn();
    }
    expect(levels).toHaveLength(2);
    expect(levels[0]).toBeCloseTo(-20, 3);

    r.value.stop();
    r.value.stop();
    expect(log.timers.size).toBe(0);
    expect(log.stopped).toBe(1);
    expect(log.closed).toBe(1);
  });

  it('(AC-T28-4) (TC-5) silence is reported as -100 dB', async () => {
    const { deps, log } = makeFakes(0);
    const levels: number[] = [];
    await startLevelMeter(deps, (db) => levels.push(db));
    for (const t of log.timers.values()) t.fn();
    expect(levels).toEqual([-100]);
  });

  it('(AC-T28-4) (TC-5) a getUserMedia failure returns an error with the name, without throwing', async () => {
    for (const name of ['NotAllowedError', 'NotFoundError']) {
      const { deps, log } = makeFakes(0.1);
      const failing: LevelMeterDeps = { ...deps, getUserMedia: () => Promise.reject(Object.assign(new Error('x'), { name })) };
      const r = await startLevelMeter(failing, () => undefined);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.name).toBe(name);
      expect(log.timers.size).toBe(0);
    }
  });

  it('(AC-T28-4) (TC-5) a context failure after getting the stream releases the stream', async () => {
    const { deps, log } = makeFakes(0.1);
    const failing: LevelMeterDeps = {
      ...deps,
      createContext: () => {
        throw new Error('no audio');
      },
    };
    const r = await startLevelMeter(failing, () => undefined);
    expect(r.ok).toBe(false);
    expect(log.stopped).toBe(1);
  });

  it('(AC-T28-27) (TC-10) a source failure stops tracks and closes the context once, returning err', async () => {
    const { deps, log } = makeFakes(0.1);
    const failing: LevelMeterDeps = {
      ...deps,
      createContext: () => ({
        createMediaStreamSource: () => {
          throw new Error('boom');
        },
        createAnalyser: () => ({ fftSize: 0, getFloatTimeDomainData: () => undefined }),
        close: () => {
          log.closed += 1;
          return Promise.resolve();
        },
      }),
    };
    const r = await startLevelMeter(failing, () => undefined);
    expect(r.ok).toBe(false);
    expect(log.stopped).toBe(1);
    expect(log.closed).toBe(1);
  });

  it('(AC-T28-27) (TC-10) a disconnect failure on stop still stops tracks and closes the context', async () => {
    const { deps, log } = makeFakes(0.1);
    const failing: LevelMeterDeps = {
      ...deps,
      createContext: () => ({
        createMediaStreamSource: () => ({
          connect: () => undefined,
          disconnect: () => {
            throw new Error('boom');
          },
        }),
        createAnalyser: () => ({ fftSize: 0, getFloatTimeDomainData: () => undefined }),
        close: () => {
          log.closed += 1;
          return Promise.resolve();
        },
      }),
    };
    const r = await startLevelMeter(failing, () => undefined);
    if (!r.ok) throw new Error('expected ok');
    r.value.stop();
    expect(log.stopped).toBe(1);
    expect(log.closed).toBe(1);
  });
});
