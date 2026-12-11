// 「確保這句 TTS 物件存在並知道長度」：`POST /tts` 與 `POST /shadow/attempts` 共用（ARCHITECTURE §4.19、§4.18.1 順序 3）。
// 快取命中且大小、長度都合理 → 直接用；不存在、0 位元組或算不出正長度 → 視為未命中，重新合成並上傳。
// 只有真的呼叫 synthesize 才寫 provider_call（成功與失敗各一筆）；快取命中不寫。
import { err, ok, type AppError, type ProviderId, type Result, type StoragePath, type VoiceId } from '@english-coach/contracts';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import type { SettingsStore } from '../db/settings-store.ts';
import type { TtsStore } from '../db/tts-store.ts';
import type { ProviderSettings, Registry } from '../providers/registry.ts';
import { mp3DurationMs } from './cache.ts';

/** synthesize 的逾時（§6 第 6 點；/tts 目標 ≤ 3 s）。 */
export const TTS_TIMEOUT_MS = 8000;

export type EnsureTtsDeps = {
  readonly now: () => Date;
  readonly store: Pick<TtsStore, 'find' | 'upload' | 'recordCall'>;
  readonly settingsStore: Pick<SettingsStore, 'paidUsageThisMonthNtd'>;
  readonly providers: Registry;
  /** 使用者的供應商設定快照；`providers.resolve('tts', …)` 用。 */
  readonly settings: ProviderSettings;
  /** 記帳失敗只留一行 log（§4.19）：`tts recordCall kind=<AppErrorKind>`。 */
  readonly log: (line: string) => void;
};

export type EnsuredTts = {
  readonly durationMs: number;
  /** true＝沿用既有物件，沒有呼叫供應商。 */
  readonly cached: boolean;
  readonly ttsProvider: ProviderId;
};

/** `text` 必須已經過 `normalizeTtsText`，`path` 必須是 `ttsObjectPath` 算出來的。 */
export async function ensureTtsAudio(
  deps: EnsureTtsDeps,
  input: { readonly path: StoragePath; readonly text: string; readonly voice: VoiceId },
): Promise<Result<EnsuredTts, AppError>> {
  const found = await deps.store.find(input.path);
  if (!found.ok) return err(found.error);
  if (found.value !== null && found.value.bytes > 0) {
    const durationMs = mp3DurationMs(found.value.bytes);
    if (Number.isInteger(durationMs) && durationMs > 0) {
      return ok({ durationMs, cached: true, ttsProvider: deps.settings.tts.provider });
    }
  }

  // 用量接線（ARCHITECTURE §4.15.6、ADR-019 決定 4）：全專案 TTS 的唯一 resolve 呼叫點。
  const startedAt = deps.now().getTime();
  const used = await deps.settingsStore.paidUsageThisMonthNtd(new Date(startedAt));
  if (!used.ok) return err(used.error);
  const provider = deps.providers.resolve('tts', deps.settings, used.value);
  if (!provider.ok) return err(provider.error);

  const audio = await provider.value.synthesize(input.text, input.voice, { timeoutMs: TTS_TIMEOUT_MS });
  const record: ProviderCallRecord = {
    capability: 'tts',
    provider: provider.value.id,
    model: null,
    tier: provider.value.tier,
    errorKind: audio.ok ? null : audio.error.kind,
    latencyMs: deps.now().getTime() - startedAt,
  };
  const recorded = await deps.store.recordCall(record);
  if (!recorded.ok) deps.log(`tts recordCall kind=${recorded.error.kind}`);
  if (!audio.ok) return err(audio.error);

  const uploaded = await deps.store.upload(input.path, audio.value.audio, audio.value.mime);
  if (!uploaded.ok) return err(uploaded.error);
  return ok({ durationMs: audio.value.durationMs, cached: false, ttsProvider: provider.value.id });
}
