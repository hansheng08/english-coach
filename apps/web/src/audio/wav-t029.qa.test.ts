// QA probes for T-029 wav.ts (AC-T29-1 ~ AC-T29-4): exact area-average values, header fields the server needs,
// and the 30-second boundary (exactly the limit is not truncated; one more output sample is).
import { parseWav16kMono } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { SHADOW_MAX_SAMPLES, buildShadowWav, encodeWav16kMono, resampleToMono16k } from './wav';

function must<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error('expected ok');
  return r.value;
}

const ramp = (n: number): Float32Array => Float32Array.from({ length: n }, (_, i) => i / n);

describe('T-029 QA wav', () => {
  it('(QA-64) (AC-T29-1) 48 kHz output is the mean of each group of 3 input samples', () => {
    const input = Float32Array.from([0.3, 0.6, 0.9, -0.3, 0, 0.3, 0.1, 0.1, 0.1]);
    const out = must(resampleToMono16k(input, 48_000));
    expect(out.length).toBe(3);
    expect(out[0]).toBeCloseTo(0.6, 6);
    expect(out[1]).toBeCloseTo(0, 6);
    expect(out[2]).toBeCloseTo(0.1, 6);
  });

  it('(QA-65) (AC-T29-1) 32 kHz weighs fractional overlap: 2 inputs per output, 24 kHz splits the middle sample', () => {
    const a = must(resampleToMono16k(Float32Array.from([1, 0, 0.5, 0.5]), 32_000));
    expect(Array.from(a)).toEqual([0.5, 0.5]);
    // ratio 1.5: output 0 = (x0*1 + x1*0.5)/1.5, output 1 = (x1*0.5 + x2*1)/1.5
    const b = must(resampleToMono16k(Float32Array.from([0.9, 0.6, 0.3]), 24_000));
    expect(b.length).toBe(2);
    expect(b[0]).toBeCloseTo((0.9 + 0.3) / 1.5, 6);
    expect(b[1]).toBeCloseTo((0.3 + 0.3) / 1.5, 6);
  });

  it('(QA-66) (AC-T29-1) (AC-T29-2) lengths round down for 44.1 kHz odd sizes; 16 kHz output is a copy; rate 16000.5 is accepted', () => {
    expect(must(resampleToMono16k(new Float32Array(3), 44_100)).length).toBe(1);
    expect(must(resampleToMono16k(new Float32Array(2), 44_100)).length).toBe(0);
    expect(must(resampleToMono16k(new Float32Array(44_101), 44_100)).length).toBe(16_000);
    const src = ramp(10);
    const same = must(resampleToMono16k(src, 16_000));
    expect(Array.from(same)).toEqual(Array.from(src));
    same[0] = 9;
    expect(src[0]).toBe(0);
    expect(resampleToMono16k(new Float32Array(10), 16_000.5).ok).toBe(true);
    for (const bad of [15_999.9, -Infinity, Number.NaN]) {
      const r = resampleToMono16k(new Float32Array(10), bad);
      expect(!r.ok && r.error.reason).toBe('bad_sample_rate');
    }
  });

  it('(QA-67) (AC-T29-3) header byte rate, block align and sizes; -0.5 → -16384, tiny values round to 0, ±Infinity clamp', () => {
    const wav = encodeWav16kMono(Float32Array.from([-0.5, 0.00001, -0.00001, Infinity, -Infinity]));
    const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(wav.byteLength).toBe(54);
    expect(v.getUint32(4, true)).toBe(46);
    expect(v.getUint32(24, true)).toBe(16_000);
    expect(v.getUint32(28, true)).toBe(32_000);
    expect(v.getUint16(32, true)).toBe(2);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(10);
    expect([0, 1, 2, 3, 4].map((i) => v.getInt16(44 + i * 2, true))).toEqual([-16_384, 0, 0, 32_767, -32_768]);
    const parsed = parseWav16kMono(wav);
    expect(parsed.ok).toBe(true);
  });

  it('(QA-68) (AC-T29-3) durationMs from the server parser rounds samples/16 to ms (8 samples → 1 ms, 24 → 2 ms)', () => {
    for (const [n, ms] of [[8, 1], [24, 2], [16_008, 1_001]] as const) {
      const parsed = parseWav16kMono(encodeWav16kMono(new Float32Array(n)));
      expect(parsed.ok && parsed.value.durationMs).toBe(ms);
    }
  });

  it('(QA-69) (AC-T29-4) exactly 30 s is not truncated; 30 s + one output sample is truncated to the limit', () => {
    const exact = must(buildShadowWav([new Float32Array(720_000), new Float32Array(720_000)], 48_000));
    expect(exact.truncated).toBe(false);
    expect(exact.durationMs).toBe(30_000);
    expect(exact.wav.byteLength).toBe(44 + SHADOW_MAX_SAMPLES * 2);
    const over = must(buildShadowWav([new Float32Array(1_440_000), new Float32Array(3)], 48_000));
    expect(over.truncated).toBe(true);
    expect(over.wav.byteLength).toBe(960_044);
    expect(over.durationMs).toBe(30_000);
  });

  it('(QA-70) (AC-T29-4) chunks are joined in order before resampling (group straddling a chunk boundary)', () => {
    const r = must(buildShadowWav([Float32Array.from([0.3, 0.6]), Float32Array.from([0.9, -0.9]), Float32Array.from([-0.9, -0.9])], 48_000));
    const v = new DataView(r.wav.buffer, r.wav.byteOffset, r.wav.byteLength);
    expect(r.wav.byteLength).toBe(48);
    expect(v.getInt16(44, true)).toBe(Math.round(0.6 * 32_767));
    expect(v.getInt16(46, true)).toBe(Math.round(-0.9 * 32_768));
    const bad = buildShadowWav([Float32Array.from([0.1])], 8_000);
    expect(!bad.ok && bad.error.reason).toBe('bad_sample_rate');
  });
});
