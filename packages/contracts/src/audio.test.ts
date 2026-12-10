import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../test/index.ts';
import { parseWav16kMono } from './audio.ts';

function ascii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

/** 在記憶體中組出 WAV（44 byte 標頭＋靜音）。 */
function makeWav(opts: { sampleRate?: number; channels?: number; bits?: number; seconds?: number; riff?: string }): Uint8Array {
  const sampleRate = opts.sampleRate ?? 16_000;
  const channels = opts.channels ?? 1;
  const bits = opts.bits ?? 16;
  const seconds = opts.seconds ?? 1;
  const dataSize = Math.round(sampleRate * seconds) * channels * (bits / 8);
  const bytes = new Uint8Array(44 + dataSize);
  const v = new DataView(bytes.buffer);
  ascii(v, 0, opts.riff ?? 'RIFF');
  v.setUint32(4, 36 + dataSize, true);
  ascii(v, 8, 'WAVE');
  ascii(v, 12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, (sampleRate * channels * bits) / 8, true);
  v.setUint16(32, (channels * bits) / 8, true);
  v.setUint16(34, bits, true);
  ascii(v, 36, 'data');
  v.setUint32(40, dataSize, true);
  return bytes;
}

describe('parseWav16kMono (§5.0.5)', () => {
  it('accepts 16 kHz mono 16-bit 1 s and reports durationMs', () => {
    const bytes = makeWav({});
    const wav = expectOk(parseWav16kMono(bytes));
    expect(wav.durationMs).toBe(1000);
    expect(wav.bytes).toBe(bytes);
  });

  it('UNDECIDED: accepts exactly 30 s (the default maximum is treated as inclusive)', () => {
    expect(expectOk(parseWav16kMono(makeWav({ seconds: 30 }))).durationMs).toBe(30_000);
  });

  it('UNDECIDED: a data chunk larger than the file is clamped to the bytes that exist', () => {
    const bytes = makeWav({ seconds: 1 });
    const truncated = bytes.slice(0, 44 + 16_000); // 只剩 0.5 s 的資料，但標頭仍寫 1 s
    expect(expectErr(parseWav16kMono(truncated)).kind).toBe('validation');
  });

  it('UNDECIDED: WAVE_FORMAT_EXTENSIBLE (format tag 0xFFFE) is rejected as non-PCM', () => {
    const bytes = makeWav({});
    new DataView(bytes.buffer).setUint16(20, 0xfffe, true);
    expect(expectErr(parseWav16kMono(bytes)).kind).toBe('validation');
  });

  it('rejects 8 kHz with a validation error', () => {
    expect(expectErr(parseWav16kMono(makeWav({ sampleRate: 8000 }))).kind).toBe('validation');
  });

  it('rejects stereo with a validation error', () => {
    expect(expectErr(parseWav16kMono(makeWav({ channels: 2 }))).kind).toBe('validation');
  });

  it('rejects audio longer than 30 s with a validation error', () => {
    expect(expectErr(parseWav16kMono(makeWav({ seconds: 31 }))).kind).toBe('validation');
  });

  it('rejects a non-RIFF file with a validation error', () => {
    expect(expectErr(parseWav16kMono(makeWav({ riff: 'RIFX' }))).kind).toBe('validation');
    expect(expectErr(parseWav16kMono(new Uint8Array([1, 2, 3]))).kind).toBe('validation');
  });

  it('rejects 8-bit audio with a validation error', () => {
    expect(expectErr(parseWav16kMono(makeWav({ bits: 8 }))).kind).toBe('validation');
  });

  it('maxDurationMs parameter takes effect', () => {
    const bytes = makeWav({ seconds: 2 });
    expect(expectErr(parseWav16kMono(bytes, 1500)).kind).toBe('validation');
    expect(expectOk(parseWav16kMono(bytes, 2000)).durationMs).toBe(2000);
  });

  it('error carries message and one issue', () => {
    const e = expectErr(parseWav16kMono(makeWav({ channels: 2 })));
    expect(e.issues).toHaveLength(1);
    expect(e.message.length).toBeGreaterThan(0);
  });
});

// ---- T-030：§4.18.1 chunk 規則、門檻、正規化、參數（AC-T30-12～15） ----

function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

function text(s: string): Uint8Array {
  return Uint8Array.from(Array.from(s, (c) => c.charCodeAt(0)));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function chunk(id: string, payload: Uint8Array, declared?: number): Uint8Array {
  return concat(text(id), u32(declared ?? payload.length), payload);
}

const FMT = makeWav({ seconds: 0 }).slice(12, 36); // 'fmt ' chunk（含標頭）
const SECOND = new Uint8Array(32_000); // 1 s 靜音

function riff(...chunks: Uint8Array[]): Uint8Array {
  const body = concat(text('WAVE'), ...chunks);
  return concat(text('RIFF'), u32(body.length), body);
}

describe('parseWav16kMono chunk 與門檻（T-030）', () => {
  it('(AC-T30-12) (TC-22) ignores valid chunks before fmt, between fmt and data, and after data', () => {
    const wav = expectOk(
      parseWav16kMono(
        riff(chunk('LIST', new Uint8Array(10)), FMT, chunk('JUNK', new Uint8Array(4)), chunk('data', SECOND), chunk('LIST', new Uint8Array(6))),
      ),
    );
    expect(wav.durationMs).toBe(1000);
    expect(wav.bytes.length).toBe(44 + 32_000);
    expect(String.fromCharCode(...wav.bytes.subarray(36, 40))).toBe('data');
  });

  it('(AC-T30-12) (TC-23) rejects invalid chunk ids, understated data size followed by a tail, and bad sizes', () => {
    const understated = (tail: Uint8Array): Uint8Array => riff(FMT, chunk('data', SECOND), tail);
    expect(expectErr(parseWav16kMono(understated(new Uint8Array(960_000)))).kind).toBe('validation');
    expect(expectErr(parseWav16kMono(understated(new Uint8Array(960_000).fill(0x7f)))).kind).toBe('validation');
    expect(expectErr(parseWav16kMono(understated(chunk('    ', new Uint8Array(2))))).kind).toBe('validation');
    expect(expectErr(parseWav16kMono(riff(FMT, chunk('data', SECOND, 64_000)))).kind).toBe('validation');
    expect(expectErr(parseWav16kMono(riff(FMT, chunk('data', new Uint8Array(32_001))))).kind).toBe('validation');
  });

  it('(AC-T30-12) (TC-24) allows an odd last chunk without padding only at the end of the file', () => {
    const odd = chunk('LIST', new Uint8Array(5));
    expect(expectOk(parseWav16kMono(riff(FMT, chunk('data', SECOND), odd))).durationMs).toBe(1000);
    // 1 個位元組就是合法 padding；padding 之後再多出的位元組構不成 chunk → 400
    expect(expectOk(parseWav16kMono(riff(FMT, chunk('data', SECOND), odd, new Uint8Array(1)))).durationMs).toBe(1000);
    expect(expectErr(parseWav16kMono(riff(FMT, chunk('data', SECOND), odd, new Uint8Array(2)))).kind).toBe('validation');
    expect(expectErr(parseWav16kMono(riff(FMT, chunk('data', SECOND), new Uint8Array(6)))).kind).toBe('validation');
  });

  it('(AC-T30-13) (TC-25) compares dataBytes, not rounded milliseconds', () => {
    const at = (n: number): Uint8Array => riff(FMT, chunk('data', new Uint8Array(n)));
    expect(expectOk(parseWav16kMono(at(9_600), 30_000, 300)).durationMs).toBe(300);
    expect(expectErr(parseWav16kMono(at(9_584), 30_000, 300)).kind).toBe('validation');
    expect(expectOk(parseWav16kMono(at(960_000), 30_000, 300)).durationMs).toBe(30_000);
    expect(expectErr(parseWav16kMono(at(960_002), 30_000, 300)).kind).toBe('validation');
    expect(expectErr(parseWav16kMono(at(0), 30_000, 300)).kind).toBe('validation');
    expect(expectErr(parseWav16kMono(at(960_002))).kind).toBe('validation');
    expect(expectOk(parseWav16kMono(at(320))).durationMs).toBe(10);
  });

  it('(AC-T30-12) (TC-27) 0xFFFFFFFF means data runs to the end of the file', () => {
    const open = (rest: Uint8Array): Uint8Array => riff(FMT, concat(text('data'), u32(0xffff_ffff), rest));
    expect(expectOk(parseWav16kMono(open(SECOND))).durationMs).toBe(1000);
    expect(expectErr(parseWav16kMono(open(new Uint8Array(32_001)))).kind).toBe('validation');
    const list = chunk('LIST', new Uint8Array(8));
    const wav = expectOk(parseWav16kMono(open(concat(SECOND, list))));
    expect(wav.bytes.length).toBe(44 + 32_000 + list.length);
  });

  it('(AC-T30-14) (TC-28) normalizes: only RIFF/fmt/data with correct size fields', () => {
    const wav = expectOk(
      parseWav16kMono(riff(chunk('LIST', new Uint8Array(4)), FMT, chunk('data', SECOND), chunk('JUNK', new Uint8Array(320_000)))),
    );
    expect(wav.durationMs).toBe(1000);
    expect(wav.bytes.length).toBe(44 + 32_000);
    const v = new DataView(wav.bytes.buffer, wav.bytes.byteOffset, wav.bytes.byteLength);
    expect(v.getUint32(4, true)).toBe(wav.bytes.length - 8);
    expect(v.getUint32(40, true)).toBe(32_000);
  });

  it('(AC-T30-13) (TC-29) (AC-T30-15) bad parameters return err with the parameter path and never throw', () => {
    const bytes = makeWav({});
    const paths = (max?: number, min?: number): string[] =>
      expectErr(parseWav16kMono(bytes, max, min)).issues.map((i) => i.path);
    expect(paths(undefined, 299.5)).toEqual(['minDurationMs']);
    expect(paths(Number.NaN)).toEqual(['maxDurationMs']);
    expect(paths(undefined, -1)).toEqual(['minDurationMs']);
    expect(paths(300, 500)).toEqual(['minDurationMs']);
    expect(paths(Number.POSITIVE_INFINITY)).toEqual(['maxDurationMs']);
  });

  it('(AC-T30-15) (TC-30) parameters are checked before the WAV bytes', () => {
    const junk = new Uint8Array([1, 2, 3]);
    const paths = (max: number, min: number): string[] => expectErr(parseWav16kMono(junk, max, min)).issues.map((i) => i.path);
    expect(paths(-1, 299.5)).toEqual(['minDurationMs', 'maxDurationMs']);
    expect(paths(300, 500)).toEqual(['minDurationMs']);
    expect(paths(30_000, -1)).toEqual(['minDurationMs']);
  });
});

// ---- T-030-fix1：補殺 QA-54 未殺死的突變（AC-T30-16） ----

describe('parseWav16kMono 補測（T-030-fix1）', () => {
  it('(AC-T30-16) (TC-32) (AC-T30-14) (TC-28) normalization keeps the non-zero samples of data after ignored chunks', () => {
    const samples = Uint8Array.from({ length: 640 }, (_, i) => (i * 7 + 1) % 251);
    const wav = expectOk(parseWav16kMono(riff(chunk('LIST', new Uint8Array(10)), FMT, chunk('data', samples), chunk('JUNK', new Uint8Array(4)))));
    expect(wav.bytes.length).toBe(44 + samples.length);
    expect(Array.from(wav.bytes.subarray(44))).toEqual(Array.from(samples));
  });

  it('(AC-T30-16) (TC-33) (AC-T30-12) (TC-23) a non-data chunk declaring more than the remaining bytes is rejected without throwing', () => {
    const bytes = riff(FMT, chunk('data', SECOND), chunk('JUNK', new Uint8Array(4), 100));
    expect(expectErr(parseWav16kMono(bytes)).kind).toBe('validation');
    const list = riff(FMT, chunk('data', SECOND), chunk('LIST', new Uint8Array(8), 1_000));
    expect(expectErr(parseWav16kMono(list)).kind).toBe('validation');
  });

  it('(AC-T30-16) (TC-34) (AC-T30-12) (TC-24) a printable tail shorter than 8 bytes is rejected without throwing', () => {
    for (const tail of ['LIST', 'LISTa', 'LISTab', 'LISTabc']) {
      const bytes = concat(riff(FMT, chunk('data', SECOND)), text(tail));
      expect(expectErr(parseWav16kMono(bytes)).kind).toBe('validation');
    }
  });

  it('(AC-T30-16) (TC-35) (AC-T30-14) (TC-28) a wrong RIFF size field is rewritten to 36 + data bytes', () => {
    const bytes = makeWav({});
    new DataView(bytes.buffer).setUint32(4, 12_345, true);
    expect(bytes.length).toBe(44 + 32_000);
    const wav = expectOk(parseWav16kMono(bytes));
    const v = new DataView(wav.bytes.buffer, wav.bytes.byteOffset, wav.bytes.byteLength);
    expect(v.getUint32(4, true)).toBe(36 + 32_000);
  });

  it('(AC-T30-16) (TC-36) (AC-T30-11) (TC-18) rejects a wrong byteRate, sampleRate, channel count or bit depth, one at a time', () => {
    const patched = (apply: (v: DataView) => void): Uint8Array => {
      const bytes = makeWav({});
      apply(new DataView(bytes.buffer));
      return bytes;
    };
    const cases = [
      patched((v) => {
        v.setUint32(28, 16_000, true);
      }),
      patched((v) => {
        v.setUint32(24, 8_000, true);
      }),
      patched((v) => {
        v.setUint16(22, 2, true);
      }),
      patched((v) => {
        v.setUint16(34, 8, true);
      }),
    ];
    for (const bytes of cases) expect(expectErr(parseWav16kMono(bytes)).kind).toBe('validation');
  });

  it('(AC-T30-16) (TC-37) (AC-T30-11) (TC-18) rejects a file without a data chunk and one whose form type is not WAVE', () => {
    expect(expectErr(parseWav16kMono(riff(FMT))).kind).toBe('validation');
    const notWave = makeWav({});
    notWave.set(text('WAVX'), 8);
    expect(expectErr(parseWav16kMono(notWave)).kind).toBe('validation');
  });

  it('(AC-T30-16) (TC-38) (AC-T30-13) (TC-29) accepts equal minDurationMs and maxDurationMs when the duration fits', () => {
    expect(expectOk(parseWav16kMono(makeWav({}), 1000, 1000)).durationMs).toBe(1000);
  });
});
