import { ArticleIdSchema, CardIdSchema } from '@english-coach/contracts';
import type { Card, CardSchedule, DailyPlan, NoonFallbackReason, NoonItem, PlanDate } from '@english-coach/contracts';
import { buildNoonItem } from '@english-coach/domain';

// 中午複習的假資料（全部自己寫的句子，沒有真新聞原文）。25 張＝到期舊卡 15＋新卡 10；18 張＝14＋4；0 張。

type Kind = 'B' | 'choice' | 'recall';
type Spec = {
  readonly chunk: string;
  readonly meaning: string | null;
  readonly example: string | null;
  readonly state: 'reviewing' | 'learning' | 'collected';
  readonly kind: Kind;
  /** choice 題：簡單說法與 3 個干擾選項；recall 題給 plain 就以簡單說法當題幹。 */
  readonly plain?: string;
  readonly distractors?: readonly [string, string, string];
  /** B 題：中文情境與用 `|` 分開的語塊（3～6 個）。 */
  readonly context?: string;
  readonly sentence?: string;
};

const OLD: readonly Spec[] = [
  { chunk: 'get to the bottom of', meaning: '查清楚、追根究柢', example: 'It took a week to get to the bottom of the outage.', state: 'reviewing', kind: 'B', context: '機台一直停，你花了兩天終於查出真正的原因。', sentence: 'After two days,|we got to the bottom of|the handler stalls.' },
  { chunk: 'circle back to', meaning: '之後再回頭談', example: 'Let us circle back to this item on Friday.', state: 'learning', kind: 'choice', plain: 'Let us talk about this item again on Friday.', distractors: ['look up to', 'turn down', 'hold off on'] },
  { chunk: 'wrap up', meaning: '結束、收尾', example: 'We should wrap up before noon.', state: 'learning', kind: 'recall' },
  { chunk: 'ramp up', meaning: '加快、逐步增加', example: 'We will ramp up testing next month.', state: 'reviewing', kind: 'B', context: '下個月要開始加強測試，你想說明這個計畫。', sentence: 'Next month,|we will ramp up|the testing.' },
  { chunk: 'bring up', meaning: '提出（話題）', example: 'Please bring up the budget at the meeting.', state: 'learning', kind: 'choice', plain: 'Please mention the budget at the meeting.', distractors: ['turn up', 'back off', 'set aside'] },
  { chunk: 'touch base', meaning: '簡短聯絡', example: 'Let us touch base next week.', state: 'learning', kind: 'recall', plain: 'Let us contact each other briefly next week.' },
  { chunk: 'push back on', meaning: '對…表示反對', example: 'I had to push back on the new deadline.', state: 'reviewing', kind: 'B', context: '新的期限不合理，你要婉轉地表達反對。', sentence: 'I had to|push back on|the new deadline|politely.' },
  { chunk: 'walk through', meaning: '逐步說明', example: 'I can walk you through the new flow.', state: 'learning', kind: 'choice', plain: 'I can explain the new flow step by step.', distractors: ['run into', 'look into', 'go over to'] },
  { chunk: 'sign off on', meaning: '正式批准', example: 'The manager will sign off on the plan.', state: 'learning', kind: 'recall' },
  { chunk: 'follow up with', meaning: '後續追蹤', example: 'I will follow up with the vendor today.', state: 'reviewing', kind: 'B', context: '你要告訴主管，今天會再去問廠商。', sentence: 'Today,|I will follow up with|the vendor.' },
  { chunk: 'figure out', meaning: '想出、弄清楚', example: 'We need to figure out the root cause.', state: 'learning', kind: 'choice', plain: 'We need to find the root cause.', distractors: ['carry out', 'point out', 'give out'] },
  { chunk: 'reach out to', meaning: '主動聯絡', example: 'Please reach out to the support team.', state: 'learning', kind: 'recall' },
  { chunk: 'on the same page', meaning: '看法一致', example: 'Let us make sure we are on the same page.', state: 'reviewing', kind: 'B', context: '開會前你想確認大家理解一致。', sentence: 'Before the meeting,|let us make sure|we are on the same page.' },
  { chunk: 'take ownership of', meaning: '負起責任', example: 'She took ownership of the migration.', state: 'reviewing', kind: 'B', context: '你想稱讚同事一開始就主動扛下搬遷工作。', sentence: 'She|took ownership of|the migration|from day one.' },
  { chunk: 'keep track of', meaning: '持續記錄', example: 'I keep track of every task in a list.', state: 'learning', kind: 'recall' },
];

const NEW: readonly Spec[] = [
  { chunk: 'in the loop', meaning: '知情、保持聯絡', example: 'Please keep me in the loop on the release.', state: 'collected', kind: 'choice', plain: 'Please keep me informed about the release.', distractors: ['on the fence', 'out of reach', 'over the top'] },
  { chunk: 'narrow down', meaning: '縮小範圍', example: 'Let us narrow down the options first.', state: 'collected', kind: 'recall' },
  { chunk: 'run into', meaning: '碰到', example: 'We might run into a problem with the upload.', state: 'collected', kind: 'choice', plain: 'We might meet a problem with the upload.', distractors: ['run out', 'run over', 'run for'] },
  { chunk: 'look into', meaning: '調查', example: 'I will look into the billing error.', state: 'collected', kind: 'recall' },
  { chunk: 'rule out', meaning: '排除', example: 'We can rule out a network issue now.', state: 'collected', kind: 'choice', plain: 'We can say it is not a network issue now.', distractors: ['rule over', 'rule in', 'pull out'] },
  { chunk: 'hold off on', meaning: '暫緩', example: 'Let us hold off on the release.', state: 'collected', kind: 'recall' },
  { chunk: 'back up', meaning: '備份', example: 'Please back up the files before the update.', state: 'collected', kind: 'choice', plain: 'Please save a copy of the files before the update.', distractors: ['back out', 'back off', 'back down'] },
  { chunk: 'line up', meaning: '安排好', example: 'Can you line up three candidates for Monday?', state: 'collected', kind: 'recall' },
  { chunk: 'roll out', meaning: '推出', example: 'We plan to roll out the feature in May.', state: 'collected', kind: 'recall' },
  { chunk: 'sort out', meaning: '解決、整理好', example: null, state: 'collected', kind: 'recall' },
];

function cardOf(spec: Spec, n: number, today: PlanDate): Card {
  const schedule: CardSchedule =
    spec.state === 'collected'
      ? { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null }
      : spec.state === 'learning'
        ? { state: 'learning', correctCount: 1, intervalStep: 0, dueDate: today }
        : { state: 'reviewing', correctCount: 2, intervalStep: 1, dueDate: today };
  return {
    id: CardIdSchema.parse(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`),
    chunk: spec.chunk,
    meaningZh: spec.meaning,
    exampleEn: spec.example,
    synonyms: [],
    sourceSentence: null,
    sourceType: 'seed',
    schedule,
    priorityNew: spec.state === 'collected',
    ttsPath: null,
    generatedBy: null,
    createdAt: '2026-11-01T00:00:00+08:00',
    masteredAt: null,
  };
}

function itemOf(spec: Spec, card: Card, today: PlanDate): NoonItem {
  const base = buildNoonItem({ cardId: card.id, chunk: spec.chunk, state: card.schedule.state, exampleEn: spec.example, meaningZh: spec.meaning }, undefined, today);
  switch (spec.kind) {
    case 'B': {
      const blocks = (spec.sentence ?? '').split('|');
      return { ...base, context_zh: spec.context ?? null, blocks, shuffled_order: blocks.map((_, i) => (i + 1) % blocks.length) };
    }
    case 'choice':
      return { ...base, plain_en: spec.plain ?? null, distractors: spec.distractors === undefined ? null : [...spec.distractors] };
    case 'recall':
      return { ...base, plain_en: spec.plain ?? null };
    default: {
      const unreachable: never = spec.kind;
      return unreachable;
    }
  }
}

export type NoonFixtureSize = 25 | 18 | 12 | 0;

/** 回傳計畫（`ready`）與它的卡；順序＝`card_ids` 的順序（舊卡在前、新卡在後）。`noonFallbackReason` 預設 `null`（沒走簡化版）。 */
export function noonFixture(
  size: NoonFixtureSize,
  today: PlanDate,
  noonFallbackReason: NoonFallbackReason | null = null,
): { readonly plan: DailyPlan; readonly cards: readonly Card[] } {
  const specs: readonly Spec[] =
    size === 25
      ? [...OLD, ...NEW]
      : size === 18
        ? [...OLD.slice(0, 14), ...NEW.slice(0, 4)]
        : size === 12
          ? [...OLD.slice(0, 9), ...NEW.slice(0, 3)]
          : [];
  const pairs = specs.map((spec, i) => {
    const card = cardOf(spec, i + 1, today);
    return { card, item: itemOf(spec, card, today) };
  });
  const cards = pairs.map((pair) => pair.card);
  const noonItems = pairs.map((pair) => pair.item);
  const plan: DailyPlan = {
    status: 'ready',
    planDate: today,
    plannedCategory: 'ai',
    actualCategory: 'ai',
    categorySkipped: [],
    isFallbackArticle: false,
    article: {
      id: ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'),
      title: 'Mock article',
      sourceName: 'Mock source',
      originalUrl: 'https://example.com/mock',
      rewrittenText: 'This is a mock article.',
      sentences: ['This is a mock article.'],
      chunks: [],
    },
    shadowItems: [],
    noonItems,
    cardIds: cards.map((card) => card.id),
    tonightQuestion: null,
    seedRemaining: size === 25 ? 512 : 0,
    meta: null,
    fallbackReason: null,
    noonFallbackReason,
  };
  return { plan, cards };
}
