// Gemini TTS 的 WAV 檢查與時長（ARCHITECTURE §4.12.6）：純函式，輸入整個物件的位元組。
// 24,000 Hz × 單聲道 × 16-bit ＝ 每毫秒 48 B；`data` 之後的區塊（實測有 C2PA）一律忽略。

export type TtsWavInfo = { readonly dataBytes: number; readonly durationMs: number };

const BYTES_PER_MS = 48;
const UNKNOWN_SIZE = 0xffffffff;

const tag = (b: Uint8Array, at: number): string => String.fromCharCode(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0);

/** 合格 → `{ dataBytes, durationMs }`；不合格 → `null`。 */
export function parseTtsWav(bytes: Uint8Array): TtsWavInfo | null {
  if (bytes.length < 12 || tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WAVE') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fmtOk = false;
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const id = tag(bytes, pos);
    const declared = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'data') {
      const dataBytes = Math.min(declared, bytes.length - body);
      if (!fmtOk || dataBytes < BYTES_PER_MS) return null;
      const durationMs = Math.round(dataBytes / BYTES_PER_MS);
      return Number.isInteger(durationMs) && durationMs > 0 ? { dataBytes, durationMs } : null;
    }
    if (declared === UNKNOWN_SIZE || body + declared > bytes.length) return null;
    if (id === 'fmt ') {
      if (declared < 16) return null;
      const format = view.getUint16(body, true);
      const channels = view.getUint16(body + 2, true);
      const rate = view.getUint32(body + 4, true);
      const bits = view.getUint16(body + 14, true);
      if (format !== 1 || channels !== 1 || rate !== 24000 || bits !== 16) return null;
      fmtOk = true;
    }
    pos = body + declared + (declared % 2);
  }
  return null;
}
