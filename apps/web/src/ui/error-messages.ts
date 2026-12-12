// 計畫／名單失敗的畫面一句話（ARCHITECTURE §5.9.2、§5.9.3；`errors.md` §3、`prep.md`、`noon.md` §0b）。
// 文字由 PM／Designer 寫、前端擁有；`failure.step` 不顯示給使用者。
import type { Capability, PlanFailure } from '@english-coach/contracts';
import { PROVIDER_LABELS } from './provider-labels';

const UNEXPECTED = '發生未預期的錯誤。';
const NO_FALLBACK = '不會自動改用其他或付費供應商。';

const CAPABILITY_LABELS: Readonly<Record<Capability, string>> = {
  llm: '語言模型',
  stt: '語音轉文字',
  pronunciation: '發音評分',
  tts: '朗讀',
};

/** 「約 {n} 分鐘後可重送」；不到 1 分鐘寫秒。 */
function retryAfterText(sec: number): string {
  return sec < 60 ? `約 ${String(sec)} 秒後可重送` : `約 ${String(Math.ceil(sec / 60))} 分鐘後可重送`;
}

/** Gemini 每天太平洋時間 0 點重置＝台北 16:00（太平洋標準時間）或 15:00（夏令時間）。 */
function geminiResetText(now: Date): string {
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'short' })
    .formatToParts(now)
    .find((part) => part.type === 'timeZoneName')?.value;
  return `台北時間 ${zone === 'PDT' ? '15:00' : '16:00'} 後可重送`;
}

function providerName(error: PlanFailure['error']): string {
  return error.provider === undefined ? '服務' : PROVIDER_LABELS[error.provider];
}

function quotaMessage(error: PlanFailure['error'], now: Date): string {
  const provider = error.provider;
  if (provider === undefined) return UNEXPECTED;
  const label = PROVIDER_LABELS[provider];
  const capability = CAPABILITY_LABELS[error.capability ?? 'llm'];
  let when: string;
  if (error.retryAfterSec !== undefined) {
    when = retryAfterText(error.retryAfterSec);
  } else if (provider === 'gemini') {
    when = geminiResetText(now);
  } else if (provider === 'groq') {
    when = '明天再試';
  } else if (provider === 'azure-speech') {
    when = '下個月再試';
  } else {
    return UNEXPECTED; // 付費供應商不會出現 quota_exhausted，而是 paid_not_allowed。
  }
  return `${label}的免費額度用完了（${capability}），${when}。${NO_FALLBACK}`;
}

/**
 * `PlanFailure` → 一句原因。`now` 只用在 Gemini 沒有 `retryAfterSec` 時算太平洋時間的夏令／冬令。
 * `monthlyCapNtd`（選填，T-026）：只有呼叫端傳入金額時，`monthly_cap_reached` 才寫「本月付費上限 NT$… 已用完。」；
 * 不傳或 `null` 時回不帶金額的「本月付費上限已用完。」（T-034-fix1）。
 */
export function planFailureMessage(failure: PlanFailure, now: Date = new Date(), monthlyCapNtd?: number | null): string {
  const { error } = failure;
  if (error.kind === 'paid_not_allowed' && error.reason === 'monthly_cap_reached' && monthlyCapNtd !== undefined && monthlyCapNtd !== null) {
    return `本月付費上限 NT$${String(monthlyCapNtd)} 已用完。`;
  }
  switch (error.kind) {
    case 'plan_not_ready':
      return failure.step === 'noon' ? '中午的字卡名單還沒備好。' : '今天的素材沒備好。';
    case 'db_failed':
      return '伺服器暫時存不了資料。';
    case 'internal':
      return UNEXPECTED;
    case 'timeout': {
      const label = error.provider === undefined ? '服務' : PROVIDER_LABELS[error.provider];
      return failure.timeout_sec === null ? `${label}沒有回應。` : `${label}超過 ${String(failure.timeout_sec)} 秒沒有回應。`;
    }
    case 'news_unavailable':
      return 'AI、軟體工程、半導體產業三類都沒有新文章，也沒有還沒讀過的舊文章。';
    case 'quota_exhausted':
      return quotaMessage(error, now);
    case 'rate_limited': {
      const retry = error.retryAfterSec === undefined ? '' : `，${retryAfterText(error.retryAfterSec)}`;
      return `${providerName(error)}暫時太忙（每分鐘次數上限）${retry}。${NO_FALLBACK}`;
    }
    case 'unavailable':
      return `${providerName(error)}暫時無法使用。${NO_FALLBACK}`;
    case 'invalid_response':
      return `AI 回傳的內容格式不對（已重試 1 次）。${NO_FALLBACK}`;
    case 'auth':
      return `${providerName(error)}的金鑰無效或沒有權限，請 Hansheng 檢查 Supabase secrets。${NO_FALLBACK}`;
    case 'not_configured':
      return `${providerName(error)}還沒設定金鑰。${NO_FALLBACK}`;
    case 'paid_not_allowed':
      return error.reason === 'monthly_cap_reached'
        ? `本月付費上限已用完。${NO_FALLBACK}`
        : `付費供應商要先在設定頁同意並設定每月上限。${NO_FALLBACK}`;
    case 'region_blocked':
    case 'storage_failed':
    case 'validation':
    case 'unauthenticated':
    case 'not_found':
    case 'conflict':
      return UNEXPECTED;
    default: {
      const unreachable: never = error.kind;
      return unreachable;
    }
  }
}
