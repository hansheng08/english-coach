// TTS 快取鍵與長度換算（ARCHITECTURE §4.19、§4.12.1、§5.6.3）。`/tts` 與 daily-prep（T-025b）都只經過這裡算路徑。
import { StoragePathSchema, type StoragePath, type UserId, type VoiceId } from '@english-coach/contracts';

const encoder = new TextEncoder();

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export type TtsObjectFormat = 'mp3' | 'wav';

/**
 * `<user_id>/<sha256(voice + "\n" + ttsText) 小寫 hex>.<wav|mp3>`（§4.12.6：`gemini:` → `.wav`，其餘（`azure:`）→ `.mp3`）。
 * `ttsText` 必須已經過 `normalizeTtsText`。user_id 轉小寫：Storage policy 比對的是 `auth.uid()::text`（小寫）。
 */
export async function ttsObjectPath(userId: UserId, voice: VoiceId, ttsText: string): Promise<StoragePath> {
  const hash = await sha256Hex(`${voice}\n${ttsText}`);
  const ext = voice.startsWith('gemini:') ? 'wav' : 'mp3';
  return StoragePathSchema.parse(`${userId.toLowerCase()}/${hash}.${ext}`);
}

/** 修復副本路徑（§4.12.1、§4.12.6）：`.mp3` 換成 `.r1.mp3`、`.wav` 換成 `.r1.wav`，同一個 `<user_id>/` 資料夾。 */
export function ttsRepairPath(path: StoragePath): StoragePath {
  return StoragePathSchema.parse(path.replace(/\.(mp3|wav)$/, '.r1.$1'));
}

/** 依路徑結尾判斷格式（§4.12.6）；`ensureTtsAudio` 與 daily-prep 共用。 */
export function ttsObjectFormat(path: StoragePath): TtsObjectFormat {
  return path.endsWith('.wav') ? 'wav' : 'mp3';
}
/** 損壞判斷（§4.12.1）：0 位元組，或換算出的長度不是正整數（1、2 位元組也算）。 */
export function isTtsObjectDamaged(bytes: number): boolean {
  const durationMs = mp3DurationMs(bytes);
  return bytes <= 0 || !Number.isInteger(durationMs) || durationMs <= 0;
}

/** §5.6.3 的位元率換算（48 kbps mp3）：Azure adapter 與快取命中用同一個公式。 */
export function mp3DurationMs(bytes: number): number {
  return Math.round((bytes * 8) / 48);
}
