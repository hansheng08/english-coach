import type { AppError } from '@english-coach/contracts';
import { TEXT } from './text';

export type ErrorCard = { readonly title: string; readonly reason: string };

/** §5.0.4 的錯誤 → 錯誤卡的標題與原因（`errors.md` §2）。`message` 只給開發者看，不顯示。 */
export function resumeErrorCard(e: AppError): ErrorCard {
  switch (e.kind) {
    case 'storage_failed':
      return { title: TEXT.uploadFailedTitle, reason: '檔案上傳失敗，可以再試一次。' };
    case 'quota_exhausted':
    case 'rate_limited':
      return { title: TEXT.generateFailedTitle, reason: '服務額度用完或請求太頻繁，稍後再試。不會自動改用其他或付費供應商。' };
    case 'timeout':
      return { title: TEXT.generateFailedTitle, reason: '產生題目等太久了，可以重新上傳再試。' };
    case 'unavailable':
    case 'invalid_response':
    case 'db_failed':
    case 'plan_not_ready':
    case 'news_unavailable':
    case 'internal':
      return { title: TEXT.generateFailedTitle, reason: '暫時連不上服務，稍後再試一次。' };
    case 'auth':
    case 'region_blocked':
    case 'not_configured':
      return { title: TEXT.generateFailedTitle, reason: '服務設定有問題，這次無法完成。' };
    case 'paid_not_allowed':
      return { title: TEXT.generateFailedTitle, reason: '付費供應商要先在設定頁同意並設定每月上限。' };
    case 'validation':
    case 'not_found':
    case 'conflict':
      return { title: TEXT.generateFailedTitle, reason: '送出的資料不正確，這次無法完成。' };
    case 'unauthenticated':
      return { title: TEXT.generateFailedTitle, reason: '登入已過期，請重新登入。' };
    default: {
      const unreachable: never = e;
      return unreachable;
    }
  }
}
