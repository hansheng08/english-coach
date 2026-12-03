// 錄音轉檔（ARCHITECTURE §4.18.1、T-029 決定 1、3）：純函式，不碰 DOM、不讀時鐘。
import { err, ok } from '@english-coach/contracts';
import type { Result } from '@english-coach/contracts';

const TARGET_RATE = 16_000;
const HEADER_BYTES = 44;

/** 30 秒 × 16 kHz。 */
export const SHADOW_MAX_SAMPLES = 480_000;

export type WavError = { readonly reason: 'bad_sample_rate'; readonly message: string };
export type ShadowWav = { readonly wav: Uint8Array; readonly durationMs: number; readonly truncated: boolean };

/**
 * 面積平均重採樣：每個輸出樣本是對應輸入區間（長度 = 輸入取樣率 ÷ 16,000）內各樣本依重疊比例加權的平均。
 * 輸出長度 = 輸入長度 × 16,000 ÷ 輸入取樣率，無條件捨去。只接受 ≥ 16,000 的有限取樣率。
 */
export function resampleToMono16k(input: Float32Array, inputRate: number): Result<Float32Array, WavError> {
  if (!Number.isFinite(inputRate) || inputRate < TARGET_RATE) {
    return err({ reason: 'bad_sample_rate', message: 'input sample rate must be a finite number of at least 16000' });
  }
  if (inputRate === TARGET_RATE) return ok(input.slice());
  const ratio = inputRate / TARGET_RATE;
  const length = Math.floor((input.length * TARGET_RATE) / inputRate);
  const output = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const start = i * ratio;
    const end = Math.min(start + ratio, input.length);
    let sum = 0;
    for (let j = Math.floor(start); j < end; j++) {
      const overlap = Math.min(j + 1, end) - Math.max(j, start);
      sum += (input[j] ?? 0) * overlap;
    }
    output[i] = sum / (end - start);
  }
  return ok(output);
}

function writeTag(view: DataView, offset: number, tag: string): void {
  for (let i = 0; i < tag.length; i++) view.setUint8(offset + i, tag.charCodeAt(i));
}

function toInt16(sample: number): number {
  if (Number.isNaN(sample)) return 0;
  const clamped = Math.max(-1, Math.min(1, sample));
  return Math.round(clamped < 0 ? clamped * 32_768 : clamped * 32_767);
}

/** 16 kHz 單聲道 16-bit PCM WAV（RIFF／WAVE，`fmt ` 在 `data` 之前）。 */
export function encodeWav16kMono(samples: Float32Array): Uint8Array {
  const dataBytes = samples.length * 2;
  const bytes = new Uint8Array(HEADER_BYTES + dataBytes);
  const view = new DataView(bytes.buffer);
  writeTag(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeTag(view, 8, 'WAVE');
  writeTag(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, TARGET_RATE, true);
  view.setUint32(28, TARGET_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeTag(view, 36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(HEADER_BYTES + i * 2, toInt16(samples[i] ?? 0), true);
  return bytes;
}

/** 串接片段 → 重採樣 → 截到 30 秒 → 編碼。 */
export function buildShadowWav(chunks: readonly Float32Array[], inputRate: number): Result<ShadowWav, WavError> {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const joined = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  const resampled = resampleToMono16k(joined, inputRate);
  if (!resampled.ok) return resampled;
  const truncated = resampled.value.length > SHADOW_MAX_SAMPLES;
  const samples = truncated ? resampled.value.subarray(0, SHADOW_MAX_SAMPLES) : resampled.value;
  return ok({ wav: encodeWav16kMono(samples), durationMs: Math.round((samples.length * 1000) / TARGET_RATE), truncated });
}
