import { err, ok, TtsSettingsSchema, type AppError, type Ntd, type Result, type UserId } from '@english-coach/contracts';
import type { PlanStore } from '../_shared/db/plan-store.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import type { TtsStore } from '../_shared/db/tts-store.ts';
import type { FetchLike } from '../_shared/news/http.ts';
import { runPrepare, toPlanLlmFailure, type PlanDeps } from '../_shared/plan/prepare.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { parseProviderPick } from '../_shared/settings/provider-settings.ts';
import type { DailyPrepSession } from './handler.ts';

export type PrepareUserDeps = {
  readonly usage: (userId: UserId, now: Date) => Promise<Result<Ntd, AppError>>;
  readonly providers: Registry;
  readonly storeFor: (userId: UserId) => PlanStore;
  /**
   * 預先產生跟讀 TTS 用的 `tts` bucket（secret client；只在 `index.ts` 建立）。沒給＝沒有 bucket 可寫，整段預先產生跳過
   * （以字面值建 `PrepareUserDeps` 的既有測試不必補；`index.ts` 一定會給）。
   */
  readonly ttsStoreFor?: ((userId: UserId) => TtsStore) | undefined;
  /** 寫一筆 provider_call，帶該使用者的 id（§4.12.5）。 */
  readonly recordCall: (userId: UserId, r: ProviderCallRecord) => Promise<Result<null, AppError>>;
  readonly fetch: FetchLike;
  readonly now: () => Date;
  readonly log: (line: string) => void;
  /** 各步驟毫秒數的一行 log（G4 量 150 秒上限用）；`index.ts` 給，沒給就不記。 */
  readonly logTiming?: ((line: string) => void) | undefined;
};

const FALLBACK_VOICE = TtsSettingsSchema.parse({}).voice;

const unwired = (): Promise<Result<never, AppError>> => Promise.resolve(err({ kind: 'internal', message: 'tts store is not wired' }));
/** `ttsStoreFor` 沒給時用的佔位（`tts` 格已是錯誤，不會走到）。 */
const UNWIRED_TTS_STORE: TtsStore = {
  readVoice: unwired,
  find: unwired,
  download: unwired,
  upload: unwired,
  signedUrl: unwired,
  recordCall: unwired,
};

/**
 * 每位使用者：讀自己的設定、解析成一份 `pick`、算一次本月付費用量，再用同一份 `pick` 與用量 resolve `llm` 與 `tts`（§4.13.4）。
 * 任何一步失敗都不退回預設值或 0，而是把錯誤放進 `PlanDeps`，由 `runPrepare` 在認領成功後才處理；已備好的計畫不看它。
 */
export const makePrepareUser =
  (deps: PrepareUserDeps): DailyPrepSession['prepare'] =>
  async (userId, planDate) => {
    const store = deps.storeFor(userId);
    const read = await store.readProviderSettings();
    const pick = read.ok ? parseProviderPick(read.value) : err(read.error);
    const used = pick.ok ? await deps.usage(userId, deps.now()) : err(pick.error);

    let llm: PlanDeps['llm'];
    let tts: PlanDeps['tts'];
    let ttsVoice = FALLBACK_VOICE;
    if (pick.ok && used.ok) {
      const resolved = deps.providers.resolve('llm', pick.value, used.value);
      llm = resolved.ok ? ok({ llm: resolved.value, model: pick.value.llm.model }) : err(toPlanLlmFailure('resolve', resolved.error));
      tts = deps.providers.resolve('tts', pick.value, used.value);
      ttsVoice = pick.value.tts.voice;
    } else {
      // 讀設定失敗＝階段 settings；設定讀到、取用量失敗＝階段 usage（§4.14.6：兩個入口與重試路徑都用 toPlanLlmFailure 標階段）。
      const failure: AppError = !pick.ok ? pick.error : !used.ok ? used.error : { kind: 'internal', message: 'unreachable' };
      llm = err(toPlanLlmFailure(pick.ok ? 'usage' : 'settings', failure));
      tts = err(failure);
    }
    const ttsStore = deps.ttsStoreFor?.(userId);
    // 沒有 bucket 可寫就不預先產生（tts 格放錯誤，與其他錯誤一樣整段跳過）。
    if (ttsStore === undefined && tts.ok) tts = err({ kind: 'internal', message: 'tts store is not wired' });

    return runPrepare(
      {
        store,
        llm,
        tts,
        ttsVoice,
        ttsStore: ttsStore ?? UNWIRED_TTS_STORE,
        recordCall: (r) => deps.recordCall(userId, r),
        fetch: deps.fetch,
        now: deps.now,
        log: () => undefined,
        logLine: deps.log,
        logTiming: deps.logTiming,
      },
      userId,
      planDate,
      { noonBeforeFail: true },
    );
  };
