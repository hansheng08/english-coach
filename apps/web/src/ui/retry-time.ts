// 重送時間文字（`errors.md` §3、ARCHITECTURE §5.9.3；T-043）。純函式：時間由參數注入。
import type { ApiErrorBody } from '@english-coach/contracts';

type ErrorBody = ApiErrorBody['error'];

const NO_FALLBACK = '不會自動改用其他或付費供應商。';

/** 「約 {n} 分鐘後」；不到 1 分鐘寫秒。 */
function afterText(sec: number): string {
  return sec < 60 ? `約 ${String(sec)} 秒後` : `約 ${String(Math.ceil(sec / 60))} 分鐘後`;
}

/** Gemini 每天太平洋時間 0 點重置＝台北 16:00（太平洋標準時間）或 15:00（夏令時間）。 */
function geminiResetText(now: Date): string {
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'short' })
    .formatToParts(now)
    .find((part) => part.type === 'timeZoneName')?.value;
  return `台北時間 ${zone === 'PDT' ? '15:00' : '16:00'} 後`;
}

function azureCapabilityLabel(capability: ErrorBody['capability']): string {
  return capability === 'tts' ? '朗讀' : '發音評分';
}

/**
 * 錯誤 → 什麼時候可以重送。
 * - 有 `retryAfterSec`：「約 N 分鐘後」（不到 1 分鐘寫秒）；Azure 則回整句（「…，約 N 分鐘後可重送。…」）。
 * - 沒有：Gemini →「台北時間 16:00 後」或「15:00 後」；Groq →「明天再試」；Azure → 整句「…下個月再試。…」，不寫日期。
 * - 其他（沒有供應商等）→ 空字串。
 */
export function retryTimeText(error: ErrorBody, now: Date): string {
  if (error.provider === 'azure-speech') {
    const when = error.retryAfterSec === undefined ? '下個月再試' : `${afterText(error.retryAfterSec)}可重送`;
    return `Azure 語音的免費額度用完了（${azureCapabilityLabel(error.capability)}），${when}。${NO_FALLBACK}`;
  }
  if (error.retryAfterSec !== undefined) return afterText(error.retryAfterSec);
  switch (error.provider) {
    case 'gemini':
      return geminiResetText(now);
    case 'groq':
      return '明天再試';
    default:
      return '';
  }
}
