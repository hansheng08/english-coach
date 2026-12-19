// 跟讀頁與無稿重答頁的用字（T-042a）。規格（`evening.md`、`errors.md` §2、§4）寫出的句子照用；沒寫的列在 docs/reports/T-042a.md「需要設計補的字」。
import { planFailureMessage } from '../../ui/error-messages';
import type { RetellMic, RetellPhase, RetellVoiceError } from './EveningRetellShadow';

export const COMPLETE_LINE = '3 遍完成，可以切換到無稿提示模式';
export const SWITCH_LABEL = '切換到無稿提示模式';
export const MANUAL_LABEL = '手動 +1';

/** 以下規格沒寫，等設計補字。 */
export const RETELL_TITLE = '跟讀 Senior 版';
export const CUE_TITLE_FALLBACK = '今晚的題目';
export const MARKED_LEGEND = '粗底線是你勾選的升級語塊。';
export const MIC_HELP_NOTE = '跟讀計次要用麥克風；沒開也可以用「手動 +1」。';
export const RETELL_TIPS: readonly string[] = ['先聽整份 Senior 版', '播完換你唸一遍', '沒數到就按「手動 +1」'];
export const CUE_TIPS: readonly string[] = ['看提示，不看稿', '用自己的話答同一題', '停頓比 um 好'];
export const CHUNKING_LINE = '正在算語塊命中（30 秒內）';
export const CUE_CHUNKS_HEADING = '試著用上這些語塊';
export const RETRY_LABEL = '重試';

export function phaseLine(phase: RetellPhase, played: boolean): string | null {
  switch (phase) {
    case 'idle':
      return played ? null : '按「播放」先聽 Senior 版，播完換你唸。';
    case 'loading':
      return '載入語音…';
    case 'playing':
      return '播放中';
    case 'listening':
      return '輪到你了：把 Senior 版唸一遍';
    case 'missed':
      return '這一遍沒聽到，可以再唸一次，或按「手動 +1」。';
    case 'failed':
      return null;
    default: {
      const unreachable: never = phase;
      return unreachable;
    }
  }
}

/** 麥克風不能用時的一句話；`unknown`、`ok` 沒有。 */
export function micLine(mic: RetellMic): string | null {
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

/** 播放取不到語音的原因句：斷線「需要連網才能播放。」；額度用完照 `planFailureMessage`；其他「發生未預期的錯誤。」。 */
export function voiceLine(error: RetellVoiceError, offline: boolean): string {
  if (offline) return '需要連網才能播放。';
  if (error.kind === 'quota_exhausted') {
    return planFailureMessage({ step: 'tts', error: { ...error, capability: 'tts' }, timeout_sec: null, failed_at: '1970-01-01T00:00:00Z' });
  }
  return '發生未預期的錯誤。';
}
