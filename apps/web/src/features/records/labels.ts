import type { CardState, Slot } from '@english-coach/contracts';

// 儀表板用字（`dashboard.md` §1～§5、DESIGN §8）。只放規格寫出的句子。

export const PAGE_TITLE = '學習紀錄';
export const NAV_LABEL = '紀錄';

/** T-045 之前的子頁切換（`dashboard.md` §5）。 */
export const SUBNAV = {
  dashboard: '儀表板',
  growth: '成長曲線',
  log: '練習紀錄',
  notOpen: '成長曲線和練習紀錄還沒開放。',
} as const;

export const SLOT_NAMES: Readonly<Record<Slot, string>> = { morning: '早上', noon: '中午', evening: '晚上' };

export const STEP_NAMES: Readonly<Record<Slot, readonly string[]>> = {
  morning: ['讀新聞並跟唸 5 句', '跟讀闖關 5 句'],
  noon: ['複習字卡'],
  evening: ['錄音回答今晚題目', '看診斷、勾選升級語塊', '跟讀改寫版，再無稿重答'],
};

export const MASTERED = { label: 'Mastered 語塊', unit: '個' } as const;
export const STREAK = {
  label: '連續',
  unit: '天',
  note: '三段都在時段內進入第一步，就算一天',
  missing: '—',
  missingSpoken: '沒有載入',
} as const;

export const STATE_NAMES: Readonly<Record<CardState, string>> = {
  collected: 'Collected',
  learning: 'Learning',
  reviewing: 'Reviewing',
  mastered: 'Mastered',
};
export const STATES_LABEL = '字卡狀態';
export const statesTotal = (total: number): string => `共 ${String(total)} 張`;

export const LOADING_HIDDEN = '正在載入學習紀錄。';

export const FAILED = {
  cardsTitle: 'Mastered 和字卡狀態沒有載入',
  statesNote: '和 Mastered 一起沒有載入',
  eventsTitle: '打卡日曆沒有載入',
  eventsNote: '連續天數和當天明細也要等它載入。',
  streakNote: '和打卡日曆一起沒有載入',
  detailNote: '和打卡日曆一起沒有載入。',
  monthTitle: '這個月的打卡日曆沒有載入',
} as const;

export const CALENDAR = {
  weekdays: ['一', '二', '三', '四', '五', '六', '日'],
  prev: '上個月',
  next: '下個月',
  legend: [
    { kind: 'done', text: '這段全部完成' },
    { kind: 'entered', text: '有進入，沒全部完成（含跳過）' },
    { kind: 'none', text: '沒有進入' },
    { kind: 'today', text: '今天' },
  ],
} as const;

export const monthTitle = (year: number, month: number): string => `${String(year)} 年 ${String(month)} 月`;
export const monthButtonLabel = (kind: 'prev' | 'next', year: number, month: number): string =>
  `${kind === 'prev' ? CALENDAR.prev : CALENDAR.next}（${monthTitle(year, month)}）`;

/** 日曆格的讀屏文字：「11/24：早上完成；中午完成；晚上有進入，有跳過」。 */
export function slotSpoken(slot: Slot, status: 'done' | 'entered' | 'none', skipped: boolean, noonZero: boolean): string {
  const name = SLOT_NAMES[slot];
  if (status === 'done') return slot === 'noon' && noonZero ? `${name}完成（今天只有 0 張）` : `${name}完成`;
  if (status === 'none') return `${name}沒有進入`;
  if (slot === 'noon') return `${name}有進入，沒答完`;
  return skipped ? `${name}有進入，有跳過` : `${name}有進入，沒全部完成`;
}

export const mdLabel = (date: string): string => `${String(Number(date.slice(5, 7)))}/${String(Number(date.slice(8, 10)))}`;

/** 當天明細。 */
export const DETAIL = {
  title: '當天明細',
  today: '今天',
  latest: '最近一次沒全部完成',
  labels: { done: '完成', skipped: '有跳過', entered: '有進入，沒全部完成', enteredNoon: '有進入，沒答完', none: '沒有進入' },
  viewLog: '看這天的練習紀錄',
  cards: (done: number, total: number): string => `字卡複習 ${String(done)}／${String(total)} 張答完`,
  cardsUnknown: '字卡複習答完',
  zeroCards: '今天只有 0 張',
  cardsEntered: '字卡複習有進入，沒答完',
  eveningNotStarted: (start: string): string => `${start} 開始，23:59 前打開第一步就不中斷`,
  skippedSteps: (names: string): string => `跳過：${names}`,
  doneSteps: (names: string): string => `完成：${names}`,
} as const;
