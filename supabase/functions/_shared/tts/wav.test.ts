import { describe, expect, it } from 'vitest';
import { makeWav } from './test/wav-fixture.ts';
import { parseTtsWav } from './wav.ts';

describe('parseTtsWav (AC-T67-5)', () => {
  it('(AC-T67-5) (TC-6) a WAV with a C2PA trailer counts only the data chunk: 4800 B is 100 ms', () => {
    expect(parseTtsWav(makeWav())).toEqual({ dataBytes: 4800, durationMs: 100 });
  });

  it('(AC-T67-5) (TC-6) duration is Math.round(dataBytes / 48); an odd chunk before fmt is skipped with its pad byte', () => {
    expect(parseTtsWav(makeWav({ dataBytes: 100, trailer: 0 }))).toEqual({ dataBytes: 100, durationMs: 2 });
    expect(parseTtsWav(makeWav({ oddChunkBefore: true }))?.durationMs).toBe(100);
  });

  it('(AC-T67-5) (TC-6) a 0xFFFFFFFF data size means data runs to the end of the file; a too-large size is clamped', () => {
    expect(parseTtsWav(makeWav({ declaredData: 0xffffffff, trailer: 0 }))?.dataBytes).toBe(4800);
    expect(parseTtsWav(makeWav({ declaredData: 10_000_000, trailer: 0 }))?.dataBytes).toBe(4800);
  });

  it('(AC-T67-5) (TC-6) a truncated file is clamped to what is there, and a file cut inside fmt is rejected', () => {
    const full = makeWav({ trailer: 0 });
    expect(parseTtsWav(full.slice(0, full.length - 2400))?.dataBytes).toBe(2400);
    expect(parseTtsWav(full.slice(0, 30))).toBeNull();
  });

  it('(AC-T67-5) (TC-6) wrong header, wrong fmt, missing chunks and tiny data are not valid', () => {
    const bad = (b: Uint8Array): void => {
      expect(parseTtsWav(b)).toBeNull();
    };
    bad(new Uint8Array(0));
    bad(new Uint8Array(11));
    bad(Uint8Array.from([...new TextEncoder().encode('RIFX'), 0, 0, 0, 0, ...new TextEncoder().encode('WAVE')]));
    bad(makeWav({ format: 3 }));
    bad(makeWav({ channels: 2 }));
    bad(makeWav({ rate: 16000 }));
    bad(makeWav({ bits: 8 }));
    bad(makeWav({ fmtSize: 14 }));
    bad(makeWav({ omitData: true }));
    bad(makeWav({ omitFmt: true }));
    bad(makeWav({ dataBytes: 47 }));
    bad(makeWav({ dataBytes: 0 }));
  });
});
