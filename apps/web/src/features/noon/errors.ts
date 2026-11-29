import type { AppError } from '@english-coach/contracts';

/** §5.0.4 的錯誤種類 → 畫面上的一句話（原因＋能做什麼）。`message` 只給開發者看，不顯示。 */
export function errorText(e: AppError): string {
  switch (e.kind) {
    case 'unauthenticated':
      return '登入已過期，請重新登入。';
    case 'quota_exhausted':
    case 'rate_limited':
      return '服務額度用完或請求太頻繁，稍後再試。';
    case 'unavailable':
    case 'timeout':
    case 'invalid_response':
    case 'storage_failed':
    case 'db_failed':
    case 'plan_not_ready':
    case 'news_unavailable':
    case 'internal':
      return '暫時連不上服務，稍後再試一次。';
    case 'auth':
    case 'region_blocked':
    case 'not_configured':
      return '服務設定有問題，這次無法完成。';
    case 'paid_not_allowed':
      return '付費供應商要先在設定頁同意並設定每月上限。';
    case 'validation':
      return '送出的資料不正確，這次無法完成。';
    case 'not_found':
      return '找不到這張字卡。';
    case 'conflict':
      return '今天已經評過這張卡。';
    default: {
      const unreachable: never = e;
      return unreachable;
    }
  }
}
