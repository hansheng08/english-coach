import type { AppError, NewsCategory, Slot } from '@english-coach/contracts';
import { planFailureMessage } from '../../ui/error-messages';

// 首頁用字（`home.md` §2、§4）。只放規格寫出的句子。

export const STEP_NAMES: Readonly<Record<Slot, readonly string[]>> = {
  morning: ['讀新聞並跟唸 5 句', '跟讀闖關 5 句'],
  noon: ['複習字卡'],
  evening: ['錄音回答今晚題目', '看診斷、勾選升級語塊', '跟讀改寫版，再無稿重答'],
};

export const SLOT_TITLES: Readonly<Record<Slot, string>> = { morning: '早上', noon: '中午', evening: '晚上' };

export const GREETINGS: Readonly<Record<Slot, string>> = { morning: '早安', noon: '午安', evening: '晚安' };

export const SLOT_MINUTES: Readonly<Record<Slot, number>> = { morning: 30, noon: 20, evening: 30 };

export const CATEGORY_NAMES: Readonly<Record<NewsCategory, string>> = {
  ai: 'AI',
  software: '軟體工程',
  semiconductor: '半導體產業',
};

/** 過渡期入口的說明句（`home.md` §4）：還沒上線的目的頁。 */
export const NOT_OPEN = {
  shadowing: '跟讀闖關還沒開放。',
  record: '晚上作答還沒開放。',
  diagnosis: '診斷頁還沒開放。',
  retell: '跟讀改寫還沒開放。',
} as const;

/** 各時段每一步的「還沒開放」說明；`null`＝已經有頁面。 */
export const STEP_NOT_OPEN: Readonly<Record<Slot, readonly (string | null)[]>> = {
  morning: [null, NOT_OPEN.shadowing],
  noon: [null],
  evening: [NOT_OPEN.record, NOT_OPEN.diagnosis, NOT_OPEN.retell],
};

/** 已跳過列的說明句（`home.md` 第 7 行）：前半是既有的 meta，後半說明 streak。 */
export const SKIPPED_META = '已跳過，不算完成';
export const SKIPPED_STREAK_NOTE = '；三段都在時段內進入過第一步，streak 就不中斷';

/** 「跳過」鈕與失敗文案（`home.md` §5）。 */
export const SKIP_LABEL = '跳過';
export const SKIP_BUSY_LABEL = '跳過中';
export const SKIP_FAILED_OFFLINE = '沒有連上網路，這步還沒跳過。';
export const SKIP_FAILED_OTHER = '這步還沒跳過，請再按一次「跳過」。';

/** 跳過失敗時本列要顯示的一行；`unauthenticated` 不顯示（沿用既有未登入處理）。 */
export function skipFailureLine(error: AppError, online: boolean): string | null {
  if (error.kind === 'unauthenticated') return null;
  return online ? SKIP_FAILED_OTHER : SKIP_FAILED_OFFLINE;
}

/** 設定讀不到時的一行：只用已核准的原因句（`db_failed`），其他都是「發生未預期的錯誤。」。 */
export function settingsErrorLine(error: AppError): string {
  return planFailureMessage({
    step: 'internal',
    error: { kind: error.kind === 'db_failed' ? 'db_failed' : 'internal', message: error.message, retryable: true },
    timeout_sec: null,
    failed_at: '1970-01-01T00:00:00Z',
  });
}
