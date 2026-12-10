import type { Brand } from './brand.ts';
import { err, ok } from './result.ts';
import type { Result } from './result.ts';
import type { ValidationError } from './validation.ts';

/**
 * 已確認是 RIFF/WAVE、整數 PCM 16-bit little-endian、16 kHz、單聲道的音訊；`bytes` 是正規化後的 RIFF／fmt／data
 * （ARCHITECTURE §4.18.1、§5.0.5）。只能由 parseWav16kMono 產生（本檔是唯一可以 `as Wav16kMono` 的地方）。
 */
export type Wav16kMono = Brand<{ readonly bytes: Uint8Array; readonly durationMs: number }, 'Wav16kMono'>;

/** STT 的輸入。晚上的回答是瀏覽器錄的 WebM/Opus；跟讀是 WAV。 */
export type AudioPayload =
  | { readonly format: 'wav-pcm16-16k-mono'; readonly wav: Wav16kMono }
  | { readonly format: 'webm-opus'; readonly bytes: Uint8Array }; // 大小上限由 endpoint 的 schema 檢查

/** 跟讀上傳的整份 multipart `audio` 檔（含檔頭）上限，1 MiB。 */
export const SHADOW_AUDIO_MAX_BYTES = 1_048_576;
export const SHADOW_AUDIO_MAX_DURATION_MS = 30_000;
export const SHADOW_AUDIO_MIN_DURATION_MS = 300;
/** 300 ms × 32_000 bytes/s */
export const SHADOW_AUDIO_MIN_DATA_BYTES = 9_600;
/** 30 s × 32_000 bytes/s */
export const SHADOW_AUDIO_MAX_DATA_BYTES = 960_000;

const DEFAULT_MAX_DURATION_MS = SHADOW_AUDIO_MAX_DURATION_MS;
const SAMPLE_RATE = 16_000;
const BYTES_PER_SAMPLE = 2;
const BYTE_RATE = SAMPLE_RATE * BYTES_PER_SAMPLE;
const BYTES_PER_MS = BYTE_RATE / 1000;
const HEADER_BYTES = 44;
const UNKNOWN_DATA_SIZE = 0xffff_ffff;

function invalid(message: string, path = 'audio'): Result<never, ValidationError> {
  return err({ kind: 'validation', issues: [{ path, message }], message });
}

function isValidMs(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

function checkParams(maxDurationMs: number, minDurationMs: number): ValidationError | null {
  const issues: { path: string; message: string }[] = [];
  const minOk = isValidMs(minDurationMs);
  const maxOk = isValidMs(maxDurationMs);
  if (!minOk) issues.push({ path: 'minDurationMs', message: 'minDurationMs must be a non-negative integer' });
  if (!maxOk) issues.push({ path: 'maxDurationMs', message: 'maxDurationMs must be a non-negative integer' });
  if (minOk && maxOk && minDurationMs > maxDurationMs) {
    issues.push({ path: 'minDurationMs', message: 'minDurationMs must not be greater than maxDurationMs' });
  }
  const first = issues[0];
  if (first === undefined) return null;
  return { kind: 'validation', issues, message: first.message };
}

function tag(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

/** 4 個位元組都是 0x20–0x7E，且第一個不是空白。 */
function isChunkId(bytes: Uint8Array, offset: number): boolean {
  for (let i = 0; i < 4; i++) {
    const b = bytes[offset + i] ?? 0;
    if (b < 0x20 || b > 0x7e) return false;
  }
  return (bytes[offset] ?? 0) !== 0x20;
}

function ascii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

function canonicalHeader(dataBytes: number): Uint8Array {
  const header = new Uint8Array(HEADER_BYTES);
  const v = new DataView(header.buffer);
  ascii(v, 0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  ascii(v, 8, 'WAVE');
  ascii(v, 12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, SAMPLE_RATE, true);
  v.setUint32(28, BYTE_RATE, true);
  v.setUint16(32, BYTES_PER_SAMPLE, true);
  v.setUint16(34, 16, true);
  ascii(v, 36, 'data');
  v.setUint32(40, dataBytes, true);
  return header;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

type Fmt = {
  readonly audioFormat: number;
  readonly channels: number;
  readonly sampleRate: number;
  readonly byteRate: number;
  readonly blockAlign: number;
  readonly bitsPerSample: number;
};

/**
 * 只收 16 kHz、單聲道、16-bit LE 整數 PCM。`bytes` 回傳正規化後的 RIFF／fmt／data：
 * 其他 chunk 與 `data` 宣告大小之外的位元組都不進輸出。參數先於 WAV 驗證；不丟例外。
 */
export function parseWav16kMono(
  bytes: Uint8Array,
  maxDurationMs: number = DEFAULT_MAX_DURATION_MS,
  minDurationMs = 0,
): Result<Wav16kMono, ValidationError> {
  const paramError = checkParams(maxDurationMs, minDurationMs);
  if (paramError !== null) return err(paramError);

  if (bytes.length < 12 || tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WAVE') {
    return invalid('not a RIFF/WAVE file');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let fmt: Fmt | null = null;
  let dataStart = 0;
  let dataBytes: number | null = null;
  let offset = 12;
  while (offset < bytes.length) {
    if (bytes.length - offset < 8) return invalid('truncated chunk header');
    if (!isChunkId(bytes, offset)) return invalid('invalid chunk id');
    const id = tag(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    const remaining = bytes.length - body;

    if (id === 'data') {
      if (fmt === null) return invalid('fmt chunk must come before data');
      if (dataBytes !== null) return invalid('duplicate data chunk');
      dataStart = body;
      if (size === UNKNOWN_DATA_SIZE) {
        dataBytes = remaining;
        if (dataBytes % BYTES_PER_SAMPLE !== 0) return invalid('data size is not a multiple of the block size');
        break;
      }
      if (size > remaining) return invalid('data chunk is larger than the file');
      if (size % BYTES_PER_SAMPLE !== 0) return invalid('data size is not a multiple of the block size');
      dataBytes = size;
      offset = body + size;
      continue;
    }

    if (size > remaining) return invalid('chunk is larger than the file');
    if (id === 'fmt ') {
      if (fmt !== null) return invalid('duplicate fmt chunk');
      if (size < 16) return invalid('truncated fmt chunk');
      fmt = {
        audioFormat: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        byteRate: view.getUint32(body + 8, true),
        blockAlign: view.getUint16(body + 12, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    }
    // 奇數大小：padding 1 位元組；只有最後一個 chunk 剛好在檔尾可以省略。
    const end = body + size;
    offset = size % 2 === 1 && end < bytes.length ? end + 1 : end;
  }

  if (fmt === null) return invalid('missing fmt chunk');
  if (fmt.audioFormat !== 1) return invalid('not PCM audio');
  if (fmt.bitsPerSample !== 16) return invalid('not 16-bit audio');
  if (fmt.sampleRate !== SAMPLE_RATE) return invalid('sample rate is not 16 kHz');
  if (fmt.channels !== 1) return invalid('audio is not mono');
  if (fmt.blockAlign !== BYTES_PER_SAMPLE) return invalid('blockAlign is not 2');
  if (fmt.byteRate !== BYTE_RATE) return invalid('byteRate is not 32000');
  if (dataBytes === null) return invalid('missing data chunk');

  if (dataBytes < minDurationMs * BYTES_PER_MS) return invalid('audio is shorter than the minimum duration');
  if (dataBytes > maxDurationMs * BYTES_PER_MS) return invalid('audio is longer than the maximum duration');

  const durationMs = Math.round((dataBytes / BYTE_RATE) * 1000);
  const header = canonicalHeader(dataBytes);
  const data = bytes.subarray(dataStart, dataStart + dataBytes);
  const alreadyNormal = bytes.length === HEADER_BYTES + dataBytes && sameBytes(bytes.subarray(0, HEADER_BYTES), header);
  if (alreadyNormal) return ok({ bytes, durationMs } as Wav16kMono);

  const normalized = new Uint8Array(HEADER_BYTES + dataBytes);
  normalized.set(header, 0);
  normalized.set(data, HEADER_BYTES);
  return ok({ bytes: normalized, durationMs } as Wav16kMono);
}
