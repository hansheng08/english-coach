// 跟唸計次的音量判斷（ARCHITECTURE §9.3；T-028a）。純函式：輸入每 20 ms 一個 dB 值的數列，不碰瀏覽器 API。
// 下面的數字都是起始值，尚未在 Android Chrome 量過；要調就改常數，不改簽名。

export const VAD_FRAME_MS = 20;
export const VAD_CALIBRATION_MS = 300;
export const VAD_VOICED_ABOVE_NOISE_DB = 10;
export const VAD_END_SILENCE_MS = 700;
export const VAD_MIN_VOICED_MAX_MS = 1000;
export const VAD_MIN_VOICED_RATIO = 0.4;

export type VadConfig = {
  readonly frameMs: 20;
  readonly calibrationMs: 300;
  readonly voicedAboveNoiseDb: 10;
  readonly minVoicedMs: number;
  readonly endSilenceMs: 700;
};

/** `minVoicedMs` 為 `min(1000, referenceMs × 0.4)`；`referenceMs` 不是正的有限數時用上限 1000。 */
export function vadConfigFor(referenceMs: number | null): VadConfig {
  const valid = referenceMs !== null && Number.isFinite(referenceMs) && referenceMs > 0;
  return {
    frameMs: VAD_FRAME_MS,
    calibrationMs: VAD_CALIBRATION_MS,
    voicedAboveNoiseDb: VAD_VOICED_ABOVE_NOISE_DB,
    minVoicedMs: valid ? Math.min(VAD_MIN_VOICED_MAX_MS, referenceMs * VAD_MIN_VOICED_RATIO) : VAD_MIN_VOICED_MAX_MS,
    endSilenceMs: VAD_END_SILENCE_MS,
  };
}

/** RMS（0～1）換成 dBFS，下限 -100。 */
export function rmsToDb(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return -100;
  return Math.max(-100, 20 * Math.log10(rms));
}

/** 回傳到目前為止數到幾遍。有聲音之後連續安靜 `endSilenceMs` 才算唸完一遍；數列截在中途的那一遍不算。 */
export function countUtterances(levelsDb: readonly number[], config: VadConfig): number {
  const calibrationFrames = Math.round(config.calibrationMs / config.frameMs);
  if (levelsDb.length < calibrationFrames || calibrationFrames <= 0) return 0;

  let sum = 0;
  for (let i = 0; i < calibrationFrames; i += 1) sum += levelsDb[i] ?? 0;
  const threshold = sum / calibrationFrames + config.voicedAboveNoiseDb;
  const endSilenceFrames = Math.ceil(config.endSilenceMs / config.frameMs);

  let count = 0;
  let voicedFrames = 0;
  let silentFrames = 0;
  for (let i = calibrationFrames; i < levelsDb.length; i += 1) {
    if ((levelsDb[i] ?? -100) >= threshold) {
      voicedFrames += 1;
      silentFrames = 0;
    } else if (voicedFrames > 0) {
      silentFrames += 1;
      if (silentFrames >= endSilenceFrames) {
        if (voicedFrames * config.frameMs >= config.minVoicedMs) count += 1;
        voicedFrames = 0;
        silentFrames = 0;
      }
    }
  }
  return count;
}
