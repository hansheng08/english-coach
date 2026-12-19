// 晚上頁的用字與原因句（`evening.md`、`errors.md` §2、§4）。只放規格寫出的句子；規格沒寫的列在 docs/reports/T-039.md「需要設計補的字」。
import { ApiErrorBodySchema, toApiErrorBody } from '@english-coach/contracts';
import type { ApiErrorBody, AppError, CardState } from '@english-coach/contracts';
import { planFailureMessage } from '../../ui/error-messages';

/** `errors.md` §4：晚上情境句（T-039 那一輪確認）。 */
export const MIC_HELP_NOTE = '晚上的回答要錄音，一定要開麥克風。';
export const MIC_NOT_FOUND = '找不到麥克風。';
/** 找不到以外的取得失敗（被別的 App 佔用、瀏覽器不支援等）；晚上沒有「手動 +1」，所以不寫替代做法。 */
export const MIC_UNAVAILABLE = '這次用不到麥克風。';

export const RECOMMENDED_LENGTH = '建議 2～3 分鐘，3 分鐘會自動停止';
export const CITED_NONE = '內建題庫的題目';
export const CITED_NONE_LINK = '上傳履歷，改練你自己的題目';

/** 回答前提示（`evening.md`「題目」rail）。 */
export const ANSWER_TIPS: readonly string[] = ['STAR', '停頓比 um 好', '錄音不分享'];

export const CARD_STATE_NAMES: Readonly<Record<CardState, string>> = {
  collected: 'Collected',
  learning: 'Learning',
  reviewing: 'Reviewing',
  mastered: 'Mastered',
};

export const AFTER_SUBMIT_STEPS: readonly string[] = ['逐字稿（30 秒內）', '診斷與 Senior 版（30 秒內）'];

export type ErrorView = {
  readonly title: string;
  readonly reason: string;
  readonly primary: { readonly label: string; readonly to: string };
  readonly secondary?: { readonly label: string; readonly to: string };
};

const UNEXPECTED = '發生未預期的錯誤。';
const LATER = { label: '稍後重送', to: '/' } as const;
const HOME = { label: '回今天', to: '/' } as const;
const EPOCH = '1970-01-01T00:00:00Z';

/** 送出流程的 `AppError` → 錯誤卡的標題、原因句與按鈕（`errors.md` §2 表）；「稍後重送」回首頁，重送流程屬 T-043。 */
export function eveningErrorView(error: AppError, capNtd: number | null = null, step: 'stt' | 'diagnose' = 'stt'): ErrorView {
  return eveningErrorViewOfBody(toApiErrorBody(error).error, capNtd, step);
}

/** 同 `eveningErrorView`，輸入是跨網路的錯誤本體（伺服器留下的 `failure.error`、`/retry` 的回應）。 */
export function eveningErrorViewOfBody(error: ApiErrorBody['error'], capNtd: number | null = null, step: 'stt' | 'diagnose' = 'stt'): ErrorView {
  const reason = planFailureMessage({ step: 'internal', error, timeout_sec: null, failed_at: EPOCH }, new Date(), capNtd);
  // `errors.md` §2：標題「依步驟換字」。
  const title = step === 'stt' ? '這次還沒轉成逐字稿' : '這次還沒產生診斷';
  switch (error.kind) {
    case 'quota_exhausted':
    case 'rate_limited':
    case 'unavailable':
    case 'timeout':
    case 'invalid_response':
      return { title, reason, primary: LATER, secondary: { label: '到設定改用其他供應商', to: '/settings#providers' } };
    case 'auth':
    case 'region_blocked':
    case 'not_configured':
      return { title, reason, primary: { label: '到設定改用其他供應商', to: '/settings#providers' } };
    case 'paid_not_allowed':
      return { title: '診斷沒有產生', reason, primary: { label: '到設定', to: '/settings#paid' }, secondary: HOME };
    case 'storage_failed':
      return { title: '錄音還沒上傳', reason: '錄音或檔案上傳失敗，已保留在手機上。', primary: LATER };
    case 'db_failed':
    case 'internal':
    case 'plan_not_ready':
    case 'news_unavailable':
    case 'validation':
    case 'unauthenticated':
    case 'not_found':
    case 'conflict':
      return { title: '沒有存到', reason: error.kind === 'db_failed' ? reason : UNEXPECTED, primary: LATER };
    default: {
      const unreachable: never = error.kind;
      return unreachable;
    }
  }
}

/** 伺服器留下的 `evening_answer.failure`（`{ step, error, … }`）→ 原因句；讀不出來就用未預期的錯誤。 */
export function eveningFailureReason(failure: Readonly<Record<string, unknown>> | null, capNtd: number | null = null): string {
  if (failure === null) return UNEXPECTED;
  const body = ApiErrorBodySchema.shape.error.safeParse(failure['error']);
  if (!body.success) return UNEXPECTED;
  return planFailureMessage({ step: 'internal', error: body.data, timeout_sec: null, failed_at: EPOCH }, new Date(), capNtd);
}

export const NEEDS_RETRY_TITLE = '這次還沒轉成逐字稿';
/** 錄音不合格（`audio` 欄位被拒）。規格沒有這句，列在報告「需要設計補的字」。 */
export const REJECTED_TITLE = '這次還沒轉成逐字稿';
export const REJECTED_REASON = '這段錄音沒辦法用，這次沒有送出。';
/** 錄音存不進這台裝置（IndexedDB 開不了或寫入失敗）：沒有保留錄音，只能重錄。 */
export const NOT_SAVED_TITLE = '沒有存到';
export const NOT_SAVED_REASON = UNEXPECTED;

/** 計時 m:ss。 */
export function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60))}:${String(total % 60).padStart(2, '0')}`;
}

/** 「錄音已保存在這台裝置」＋長度（`errors.md` §1「保留」列）。 */
export const keptLine = (durationMs: number): string => `錄音已保存在這台裝置（${clock(durationMs)}）`;
