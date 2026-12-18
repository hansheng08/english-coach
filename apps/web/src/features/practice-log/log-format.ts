// 練習紀錄的文字（growth.md §2）：日期標題、每列的標籤、摘要與右側數字。純函式。
import type { PlanDate } from '@english-coach/contracts';
import type { PracticeLogRow } from '../../api/client';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;

/** 「11/26（四）」。 */
export function dayTitle(date: PlanDate): string {
  const [, month = '', day = ''] = date.split('-');
  const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? '';
  return `${String(Number(month))}/${String(Number(day))}（${weekday}）`;
}

/** 單次頁頂端的「11/26（四）晚上・首答」。 */
export const ANSWER_KIND_LABEL = { first: '首答', no_script: '無稿重答' } as const;

const CATEGORY_LABELS = { ai: 'AI', software: '軟體', semiconductor: '半導體' } as const;

/** 每個無稿重答目標語塊講出的加分（同結果頁）。 */
export const POINTS_PER_CHUNK = 10;

export const SKIPPED_TEXT = '已跳過，不算完成';
export const TEXT_ONLY_TAG = '只剩文字';

/** 「時段・步驟」。 */
export function rowLabel(row: PracticeLogRow): string {
  switch (row.step) {
    case 'reading':
      return '早上・讀新聞';
    case 'shadowing':
      return '早上・跟讀闖關';
    case 'cards':
      return '中午・字卡複習';
    case 'first_answer':
      return '晚上・首答';
    case 'no_script':
      return '晚上・無稿重答';
    default: {
      const unreachable: never = row;
      return unreachable;
    }
  }
}

const percent = (ratio: number): string => `${String(Math.round(ratio * 100))}%`;

/** 一行摘要；缺資料的欄位不顯示（不猜），整行都沒有可寫的就回 `null`。 */
export function rowSummary(row: PracticeLogRow): string | null {
  switch (row.step) {
    case 'reading':
      return row.summary.category === null ? null : `類別：${CATEGORY_LABELS[row.summary.category]}`;
    case 'shadowing': {
      const parts = [
        row.summary.accuracy === null ? null : `平均正確率 ${percent(row.summary.accuracy)}`,
        row.summary.speedRatio === null ? null : `語速 ${percent(row.summary.speedRatio)}`,
      ].filter((p): p is string => p !== null);
      return parts.length === 0 ? null : parts.join('・');
    }
    case 'cards':
      return row.summary.cardCount === null ? null : `複習 ${String(row.summary.cardCount)} 張字卡`;
    case 'first_answer':
      return row.summary.question;
    case 'no_script':
      return row.summary.spoken === null || row.summary.targets === null ? null : `講出 ${String(row.summary.spoken)}／${String(row.summary.targets)} 個目標語塊`;
    default: {
      const unreachable: never = row;
      return unreachable;
    }
  }
}

/** 右側的一個數字；沒有就 `null`。 */
export function rowNumber(row: PracticeLogRow): string | null {
  switch (row.step) {
    case 'reading':
    case 'shadowing':
      return null;
    case 'cards':
      return row.summary.minutes === null ? null : `${String(row.summary.minutes)} 分鐘`;
    case 'first_answer':
      return row.summary.pauseFillerCount === null ? null : `停頓＋贅詞 ${String(row.summary.pauseFillerCount)}`;
    case 'no_script':
      return row.summary.spoken === null ? null : `+${String(row.summary.spoken * POINTS_PER_CHUNK)}`;
    default: {
      const unreachable: never = row;
      return unreachable;
    }
  }
}

/** 晚上兩種列才能點開（中午、早上都不能）；沒有作答列也不能。 */
export function rowAnswerId(row: PracticeLogRow): string | null {
  return row.step === 'first_answer' || row.step === 'no_script' ? row.summary.answerId : null;
}

export function rowTextOnly(row: PracticeLogRow): boolean {
  return (row.step === 'first_answer' || row.step === 'no_script') && row.summary.textOnly;
}
