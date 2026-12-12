// 跟唸列的兩種失敗狀態對應（`morning.md` 增補 §4、§5；`errors.md` §4）。不碰 React。
import type { ApiErrorBody } from '@english-coach/contracts';
import { planFailureMessage } from '../../ui/error-messages';

export type VoiceError = ApiErrorBody['error'];

/** 取得麥克風的結果：還沒要過、可用、被拒、找不到、其他失敗。 */
export type MicState = 'unknown' | 'ok' | 'denied' | 'not_found' | 'unavailable';

/** 取得麥克風失敗的瀏覽器錯誤名稱 → 狀態（`NotAllowedError`＝被拒；`NotFoundError`＝找不到；其餘都是用不到）。 */
export function micStateOf(name: string): MicState {
  if (name === 'NotAllowedError') return 'denied';
  if (name === 'NotFoundError') return 'not_found';
  return 'unavailable';
}

/** 麥克風不能用時，跟唸列的一句話；`unknown`、`ok` 沒有。 */
export function micNotice(mic: MicState): string | null {
  switch (mic) {
    case 'denied':
      return '麥克風沒開，改用「手動 +1」計次。';
    case 'not_found':
      return '找不到麥克風，改用「手動 +1」計次。';
    case 'unavailable':
      return '這次用不到麥克風，改用「手動 +1」計次。';
    case 'unknown':
    case 'ok':
      return null;
    default: {
      const unreachable: never = mic;
      return unreachable;
    }
  }
}

/** 只有「權限被關掉」才放「怎麼開麥克風」。 */
export const micHasHelp = (mic: MicState): boolean => mic === 'denied';

/** 額度用完這一類才放「到設定」。 */
export const voiceNeedsSettings = (error: VoiceError): boolean => error.kind === 'quota_exhausted';

/**
 * 播放取不到語音的完整原因句。斷線寫「需要連網才能播放。」；額度用完照 `planFailureMessage`（朗讀）；
 * 其他一律「發生未預期的錯誤。」。
 */
export function voiceFailureMessage(error: VoiceError, offline: boolean): string {
  if (offline) return '需要連網才能播放。';
  if (error.kind === 'quota_exhausted') {
    return planFailureMessage({ step: 'tts', error: { ...error, capability: 'tts' }, timeout_sec: null, failed_at: '1970-01-01T00:00:00Z' });
  }
  return '發生未預期的錯誤。';
}
