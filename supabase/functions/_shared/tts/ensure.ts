// 「確保這句 TTS 物件存在並知道長度」：`POST /tts` 與 `POST /shadow/attempts` 共用（ARCHITECTURE §4.19、§4.18.1 順序 3）。
// 快取命中且大小、長度都合理 → 直接用；不存在 → 合成並 insert；損壞 → 改用修復副本 `<h>.r1.mp3`（§4.12.1，不覆寫主路徑）。
// 只有真的呼叫 synthesize 才寫 provider_call（成功與失敗各一筆）；快取命中不寫。
import {
  err,
  ok,
  type AppError,
  type ProviderId,
  type Result,
  type StoragePath,
  type TtsResult,
  type VoiceId,
} from '@english-coach/contracts';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import type { SettingsStore } from '../db/settings-store.ts';
import type { TtsStore } from '../db/tts-store.ts';
import type { ProviderSettings, Registry } from '../providers/registry.ts';
import { ttsRepairPath } from './cache.ts';
import { inspectTtsObject, stillDamagedAfterUpload } from './inspect.ts';

/** synthesize 的逾時（§6 第 6 點；/tts 目標 ≤ 3 s）。 */
export const TTS_TIMEOUT_MS = 8000;

export type EnsureTtsDeps = {
  readonly now: () => Date;
  readonly store: Pick<TtsStore, 'find' | 'download' | 'upload' | 'recordCall'>;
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
  /** 實際使用的路徑：主路徑，或主路徑損壞時的修復副本（§4.12.1）。主路徑與副本都損壞時仍回主路徑。 */
  readonly path: StoragePath;
};

type Synth = { readonly audio: TtsResult; readonly provider: ProviderId };

/**
 * `text` 必須已經過 `normalizeTtsText`，`path` 必須是 `ttsObjectPath` 算出來的主路徑。
 * 解析順序（§4.12.1）：主路徑正常 → 用它；不存在 → 合成並 insert 主路徑；
 * 損壞 → 找修復副本，副本不存在就合成並 insert 副本；副本也損壞 → 只用本次合成結果、不寫任何物件。
 * 一律 insert（`upsert: false`，「已存在」算成功）；`TtsStore.upload` 分不出「已存在」，所以上傳成功後重新 find 該路徑：損壞就往下一步走（最多再走一輪）。
 */
export async function ensureTtsAudio(
  deps: EnsureTtsDeps,
  input: { readonly path: StoragePath; readonly text: string; readonly voice: VoiceId },
): Promise<Result<EnsuredTts, AppError>> {
  const memo: { synth: Synth | null } = { synth: null };
  const getSynth = async (): Promise<Result<Synth, AppError>> => {
    if (memo.synth !== null) return ok(memo.synth);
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
    const made: Synth = { audio: audio.value, provider: provider.value.id };
    memo.synth = made;
    return ok(made);
  };

  const fromStored = (path: StoragePath, durationMs: number, cached: boolean, ttsProvider: ProviderId): EnsuredTts => ({
    durationMs,
    cached,
    ttsProvider,
    path,
  });
  const fromSynth = (path: StoragePath, s: Synth): EnsuredTts => ({
    durationMs: s.audio.durationMs,
    cached: false,
    ttsProvider: s.provider,
    path,
  });

  // 損壞判斷依格式（§4.12.6）：.mp3 只看大小，.wav 下載後用 parseTtsWav；Storage 錯誤一律往外回（502），不當成損壞。
  const main = await inspectTtsObject(deps.store, input.path);
  if (!main.ok) return err(main.error);
  if (main.value.state === 'ok') {
    return ok(fromStored(input.path, main.value.durationMs, true, deps.settings.tts.provider));
  }

  // 主路徑損壞時的流程（也是主路徑上傳後被別人寫成損壞物件時的出口，最多走一輪）。
  const repairFlow = async (): Promise<Result<EnsuredTts, AppError>> => {
    const repairPath = ttsRepairPath(input.path);
    const repair = await inspectTtsObject(deps.store, repairPath);
    if (!repair.ok) return err(repair.error);
    if (repair.value.state === 'ok') {
      return ok(fromStored(repairPath, repair.value.durationMs, memo.synth === null, deps.settings.tts.provider));
    }

    const s = await getSynth();
    if (!s.ok) return err(s.error);
    // 副本也損壞：只用本次合成結果，不寫任何物件，回主路徑。
    if (repair.value.state === 'damaged') return ok(fromSynth(input.path, s.value));
    const uploaded = await deps.store.upload(repairPath, s.value.audio.audio, s.value.audio.mime);
    if (!uploaded.ok) return err(uploaded.error);
    // 「已存在」也算上傳成功：重新 find，被別人寫成損壞就回主路徑（不再寫入）。
    const damagedAgain = await stillDamagedAfterUpload(deps.store, repairPath);
    if (!damagedAgain.ok) return err(damagedAgain.error);
    if (damagedAgain.value) return ok(fromSynth(input.path, s.value));
    return ok(fromSynth(repairPath, s.value));
  };

  if (main.value.state === 'missing') {
    const s = await getSynth();
    if (!s.ok) return err(s.error);
    const uploaded = await deps.store.upload(input.path, s.value.audio.audio, s.value.audio.mime);
    if (!uploaded.ok) return err(uploaded.error);
    const damagedAgain = await stillDamagedAfterUpload(deps.store, input.path);
    if (!damagedAgain.ok) return err(damagedAgain.error);
    if (damagedAgain.value) return repairFlow();
    return ok(fromSynth(input.path, s.value));
  }

  return repairFlow();
}
