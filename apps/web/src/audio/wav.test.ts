import { parseWav16kMono } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { buildShadowWav, encodeWav16kMono, resampleToMono16k, SHADOW_MAX_SAMPLES } from './wav';

function sine(freq: number, rate: number, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < out.length; i++) out[i] = Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

function constant(value: number, length: number): Float32Array {
  return new Float32Array(length).fill(value);
}

function resampled(input: Float32Array, rate: number): Float32Array {
  const r = resampleToMono16k(input, rate);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function crossings(samples: Float32Array): number {
  let n = 0;
  for (let i = 1; i < samples.length; i++) if ((samples[i - 1] ?? 0) < 0 !== (samples[i] ?? 0) < 0) n++;
  return n;
}

function peak(samples: Float32Array): number {
  let max = 0;
  for (const s of samples.subarray(8, samples.length - 8)) max = Math.max(max, Math.abs(s));
  return max;
}

describe('resampleToMono16k', () => {
  it('(AC-T29-1) (TC-1) output length follows rate ratio, rounded down', () => {
    expect(resampled(new Float32Array(48_000), 48_000).length).toBe(16_000);
    expect(resampled(new Float32Array(22_050), 44_100).length).toBe(8_000);
    expect(resampled(new Float32Array(44_100), 44_100).length).toBe(16_000);
    expect(resampled(new Float32Array(100), 44_100).length).toBe(36);
  });

  it('(AC-T29-1) (TC-2) DC stays constant and 16 kHz input is unchanged', () => {
    for (const v of resampled(constant(0.5, 4_800), 48_000)) expect(v).toBeCloseTo(0.5, 5);
    for (const v of resampled(constant(0.5, 4_410), 44_100)) expect(v).toBeCloseTo(0.5, 5);
    const same = Float32Array.from([0.1, -0.2, 0.3, 0.9, -1]);
    const out = resampled(same, 16_000);
    expect([...out]).toEqual([...same]);
    expect(out).not.toBe(same);
  });

  it('(AC-T29-1) (TC-3) keeps 1 kHz and suppresses 20 kHz', () => {
    for (const rate of [48_000, 44_100]) {
      const low = resampled(sine(1_000, rate, 1), rate);
      expect(Math.abs(crossings(low) - 2_000)).toBeLessThanOrEqual(1);
      expect(peak(low)).toBeGreaterThanOrEqual(0.9);
      const high = resampled(sine(20_000, rate, 1), rate);
      expect(peak(high)).toBeLessThan(0.5);
    }
  });

  it('(AC-T29-2) (TC-4) bad sample rates are errors, not exceptions', () => {
    for (const rate of [Number.NaN, 0, -1, 8_000, Number.POSITIVE_INFINITY]) {
      const r = resampleToMono16k(new Float32Array(10), rate);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.reason).toBe('bad_sample_rate');
    }
  });

  it('(AC-T29-2) (TC-5) empty input is ok with length 0', () => {
    expect(resampled(new Float32Array(0), 48_000).length).toBe(0);
  });
});

describe('encodeWav16kMono', () => {
  it('(AC-T29-3) (TC-6) writes the 44-byte header', () => {
    const wav = encodeWav16kMono(new Float32Array(100));
    expect(wav.length).toBe(244);
    const view = new DataView(wav.buffer);
    const tag = (o: number): string => String.fromCharCode(...wav.subarray(o, o + 4));
    expect(tag(0)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 200);
    expect(tag(8)).toBe('WAVE');
    expect(tag(12)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(tag(36)).toBe('data');
    expect(view.getUint32(40, true)).toBe(200);
  });

  it('(AC-T29-3) (TC-7) converts samples with clamping and rounding', () => {
    const wav = encodeWav16kMono(Float32Array.from([1, -1, 2, -2, 0.5, Number.NaN]));
    const view = new DataView(wav.buffer);
    const values = [0, 1, 2, 3, 4, 5].map((i) => view.getInt16(44 + i * 2, true));
    expect(values).toEqual([32_767, -32_768, 32_767, -32_768, 16_384, 0]);
  });

  it('(AC-T29-3) (TC-8) the server parser accepts the output', () => {
    const wav = encodeWav16kMono(sine(440, 16_000, 1));
    const parsed = parseWav16kMono(wav);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.durationMs).toBe(1_000);
  });
});

describe('buildShadowWav', () => {
  it('(AC-T29-4) (TC-9) joins chunks in order without truncating', () => {
    const all = sine(300, 48_000, 2);
    const chunks = [all.subarray(0, 30_000), all.subarray(30_000, 70_000), all.subarray(70_000)];
    const r = buildShadowWav(chunks, 48_000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.truncated).toBe(false);
    expect(Math.abs(r.value.durationMs - 2_000)).toBeLessThanOrEqual(1);
    expect(parseWav16kMono(r.value.wav).ok).toBe(true);
    const whole = buildShadowWav([all], 48_000);
    expect(whole.ok && whole.value.wav).toEqual(r.value.wav);
  });

  it('(AC-T29-4) (TC-10) over 30 s is truncated to the limit', () => {
    const r = buildShadowWav([new Float32Array(48_000 * 30.5)], 48_000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.truncated).toBe(true);
    expect((r.value.wav.length - 44) / 2).toBe(SHADOW_MAX_SAMPLES);
    expect(r.value.wav.length).toBeLessThanOrEqual(1_048_576);
    expect(r.value.durationMs).toBe(30_000);
    expect(parseWav16kMono(r.value.wav).ok).toBe(true);
  });

  it('(AC-T29-4) (TC-11) no chunks is ok with 0 ms, a bad rate is an error', () => {
    const empty = buildShadowWav([], 48_000);
    expect(empty.ok && empty.value.durationMs).toBe(0);
    expect(empty.ok && empty.value.truncated).toBe(false);
    expect(buildShadowWav([new Float32Array(10)], 0).ok).toBe(false);
    expect(buildShadowWav([], 0).ok).toBe(false);
  });
});
