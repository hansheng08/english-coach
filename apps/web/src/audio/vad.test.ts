import { describe, expect, it } from 'vitest';
import { VAD_FRAME_MS, countUtterances, rmsToDb, vadConfigFor } from './vad';

const seg = (db: number, ms: number): number[] => Array.from({ length: ms / VAD_FRAME_MS }, () => db);
const QUIET = -60;
const LOUD = -30;
const cfg = vadConfigFor(2000);

describe('vad', () => {
  it('(AC-T28-1) (TC-1) one utterance after calibration and 700 ms of silence counts once', () => {
    const levels = [...seg(QUIET, 300), ...seg(LOUD, 1200), ...seg(QUIET, 800)];
    expect(countUtterances(levels, cfg)).toBe(1);
  });

  it('(AC-T28-1) (TC-1) a series cut off in the middle of voice counts nothing extra', () => {
    expect(countUtterances([...seg(QUIET, 300), ...seg(LOUD, 600)], cfg)).toBe(0);
    expect(countUtterances([...seg(QUIET, 300), ...seg(LOUD, 1200), ...seg(QUIET, 400)], cfg)).toBe(0);
    expect(countUtterances([...seg(QUIET, 100)], cfg)).toBe(0);
  });

  it('(AC-T28-2) (TC-2) vadConfigFor derives minVoicedMs and keeps the other fields fixed', () => {
    expect(vadConfigFor(1000).minVoicedMs).toBe(400);
    expect(vadConfigFor(2000).minVoicedMs).toBe(800);
    expect(vadConfigFor(5000).minVoicedMs).toBe(1000);
    for (const ms of [1000, 2000, 5000]) {
      const c = vadConfigFor(ms);
      expect([c.frameMs, c.calibrationMs, c.voicedAboveNoiseDb, c.endSilenceMs]).toEqual([20, 300, 10, 700]);
    }
  });

  it('(AC-T28-3) (TC-3) a 500 ms pause does not split, a 900 ms pause does', () => {
    const base = (gap: number): number[] => [
      ...seg(QUIET, 300),
      ...seg(LOUD, 1000),
      ...seg(QUIET, gap),
      ...seg(LOUD, 1000),
      ...seg(QUIET, 800),
    ];
    expect(countUtterances(base(500), cfg)).toBe(1);
    expect(countUtterances(base(900), cfg)).toBe(2);
  });

  it('(AC-T28-3) (TC-4) a 200 ms cough and steady loud noise count nothing; silence alone counts nothing', () => {
    expect(countUtterances([...seg(QUIET, 300), ...seg(-20, 200), ...seg(QUIET, 1000)], cfg)).toBe(0);
    expect(countUtterances(seg(-20, 5000), cfg)).toBe(0);
    expect(countUtterances(seg(QUIET, 3000), cfg)).toBe(0);
  });

  it('(AC-T28-24) (TC-8) exactly +10 dB above background counts as voiced', () => {
    const levels = [...seg(-60, 300), ...seg(-50, 1200), ...seg(-60, 800)];
    expect(countUtterances(levels, cfg)).toBe(1);
  });

  it('(AC-T28-24) (TC-9) just under +10 dB does not count', () => {
    const levels = [...seg(-60, 300), ...seg(-50.001, 1200), ...seg(-60, 800)];
    expect(countUtterances(levels, cfg)).toBe(0);
  });

  it('(AC-T28-28) (TC-11) invalid reference length uses the 1000 ms ceiling', () => {
    const normal = vadConfigFor(2000);
    expect(normal.minVoicedMs).toBe(800);
    for (const bad of [0, Number.NaN, -100, Number.POSITIVE_INFINITY, null]) {
      const c = vadConfigFor(bad);
      expect(c.minVoicedMs).toBe(1000);
      expect({ ...c, minVoicedMs: 0 }).toEqual({ ...normal, minVoicedMs: 0 });
    }
  });

  it('(AC-T28-4) (TC-5) rmsToDb floors at -100', () => {
    expect(rmsToDb(0)).toBe(-100);
    expect(rmsToDb(1e-9)).toBe(-100);
    expect(rmsToDb(1)).toBe(0);
    expect(rmsToDb(0.1)).toBeCloseTo(-20, 5);
  });
});
