// 檢查一個 tts 物件（ARCHITECTURE §4.12.6）：`ensureTtsAudio` 與 daily-prep 預先產生共用同一套判斷。
//   .mp3：只看 `find` 回的大小（0 位元組，或 `mp3DurationMs(大小)` 不是正整數 → 損壞）。
//   .wav：`find` 之後下載整個物件（C2PA 讓大小不等於音訊大小）；0 位元組或 `parseTtsWav` 不合格 → 損壞。
// 任何 Storage 錯誤（含下載失敗）都原樣回 err，不當成損壞。
import { err, ok, type AppError, type Result, type StoragePath } from '@english-coach/contracts';
import type { TtsStore } from '../db/tts-store.ts';
import { isTtsObjectDamaged, mp3DurationMs, ttsObjectFormat } from './cache.ts';
import { parseTtsWav } from './wav.ts';

export type TtsObjectState =
  | { readonly state: 'missing' }
  | { readonly state: 'damaged' }
  | { readonly state: 'ok'; readonly durationMs: number };

export async function inspectTtsObject(
  store: Pick<TtsStore, 'find' | 'download'>,
  path: StoragePath,
): Promise<Result<TtsObjectState, AppError>> {
  const found = await store.find(path);
  if (!found.ok) return err(found.error);
  if (found.value === null) return ok({ state: 'missing' });
  if (ttsObjectFormat(path) === 'mp3') {
    const { bytes } = found.value;
    return ok(isTtsObjectDamaged(bytes) ? { state: 'damaged' } : { state: 'ok', durationMs: mp3DurationMs(bytes) });
  }
  if (found.value.bytes <= 0) return ok({ state: 'damaged' });
  const body = await store.download(path);
  if (!body.ok) return err(body.error);
  const info = body.value.length === 0 ? null : parseTtsWav(body.value);
  return ok(info === null ? { state: 'damaged' } : { state: 'ok', durationMs: info.durationMs });
}

/** 上傳後重新 `find` 只看是否為 0 位元組（WAV 內容已由 adapter 驗證，不再下載；§4.12.6）。mp3 維持原本的大小判斷。 */
export async function stillDamagedAfterUpload(store: Pick<TtsStore, 'find'>, path: StoragePath): Promise<Result<boolean, AppError>> {
  const found = await store.find(path);
  if (!found.ok) return err(found.error);
  if (found.value === null) return ok(false);
  return ok(ttsObjectFormat(path) === 'wav' ? found.value.bytes <= 0 : isTtsObjectDamaged(found.value.bytes));
}
