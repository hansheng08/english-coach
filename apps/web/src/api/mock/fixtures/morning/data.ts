import { CheckinEventSchema, NewsCategorySchema, QuestionIdSchema } from '@english-coach/contracts';
import type { CheckinEvent, CheckinRecord, DailyPlan, NewsChunk, PlanDate } from '@english-coach/contracts';

// 早上閱讀頁與首頁打卡的假資料：句子全部是自己寫的，不是真新聞原文。
// 放在子資料夾：`mock.test.ts` 鎖住 `fixtures/*.ts` 只有兩個檔（AC-T18-4、AC-T62-12）。

const SENTENCES: readonly string[] = [
  'A small chip maker said / it will open a new test line / in the spring.',
  'The team wants to raise the yield rate / without adding new tools / to the floor.',
  'Engineers had to get to the bottom of / a rare fault / that stopped the handler.',
  'They now keep track of every change / in a shared log / so nothing is lost.',
  'Managers hope the new line will ramp up / faster than the last one / did last year.',
];

const CHUNKS: readonly NewsChunk[] = [
  { chunk: 'test line', meaning_zh: '測試產線', sentence_index: 0 },
  { chunk: 'yield rate', meaning_zh: '良率', sentence_index: 1 },
  { chunk: 'get to the bottom of', meaning_zh: '查清楚、追根究柢', sentence_index: 2 },
  { chunk: 'keep track of', meaning_zh: '持續記錄', sentence_index: 3 },
  { chunk: 'ramp up', meaning_zh: '加快、逐步增加', sentence_index: 4 },
];

/** 舊文章情境的發布時間（台北 11/24）。 */
export const MOCK_FALLBACK_PUBLISHED_AT = '2026-11-24T04:00:00+00:00';

type ReadyPlan = Extract<DailyPlan, { readonly status: 'ready' }>;

/** 把閱讀頁用的內容（五句、五個語塊、類別、今晚題目）放進計畫；`fallback` 是「改用舊文章」。 */
export function withMorningContent(plan: ReadyPlan, fallback: boolean): ReadyPlan {
  return {
    ...plan,
    plannedCategory: NewsCategorySchema.parse('ai'),
    actualCategory: NewsCategorySchema.parse('semiconductor'),
    categorySkipped: fallback ? [] : [NewsCategorySchema.parse('ai'), NewsCategorySchema.parse('software')],
    isFallbackArticle: fallback,
    shadowItems: SENTENCES.slice(0, 5).map((s) => ({ source: 'news' as const, text: s.replaceAll(' / ', ' '), tts_path: null })),
    article: {
      ...plan.article,
      title: 'Mock article',
      sourceName: 'Mock Source',
      originalUrl: 'https://example.com/mock',
      rewrittenText: SENTENCES.map((s) => s.replaceAll(' / ', ' ')).join(' '),
      sentences: [...SENTENCES],
      chunks: CHUNKS.map((c) => ({ ...c })),
    },
    tonightQuestion: {
      id: QuestionIdSchema.parse('00000000-0000-4000-a000-000000000001'),
      text: 'Tell me about a time you tracked down a hard fault.',
      category: 'behavioral',
      citedExperience: '設備控制軟體｜Wafer handler 專案',
    },
  };
}

export function recordOf(event: CheckinEvent, recordedAt: string): CheckinRecord {
  return { planDate: event.planDate, slot: event.slot, step: event.step, status: event.status, recordedAt };
}

/**
 * `?checkins=` 的值：用逗號分開的 `<時段>.<步驟>.<狀態>`；`opened` 可省略步驟（`morning.opened`）。
 * 例：`morning.opened,morning.reading.completed`。看不懂的項目略過；沒有參數＝沒有任何打卡。
 */
export function parseCheckinsParam(search: string, planDate: PlanDate, recordedAt: string): readonly CheckinRecord[] {
  const raw = new URLSearchParams(search).get('checkins');
  if (raw === null || raw === '') return [];
  const records: CheckinRecord[] = [];
  for (const token of raw.split(',')) {
    const [slot, second, third] = token.split('.');
    const event = CheckinEventSchema.safeParse(
      second === 'opened' && third === undefined
        ? { planDate, slot, step: 'slot', status: 'opened' }
        : { planDate, slot, step: second, status: third },
    );
    if (event.success) records.push(recordOf(event.data, recordedAt));
  }
  return records;
}
