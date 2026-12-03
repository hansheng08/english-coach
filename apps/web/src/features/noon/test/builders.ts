import { CardIdSchema, PlanDateSchema, ArticleIdSchema } from '@english-coach/contracts';
import type { Card, CardId, CardSchedule, DailyPlan, NoonItem, NoonToday, PlanFailure } from '@english-coach/contracts';
import type { ReadyPlan } from '../session';

export const TODAY = PlanDateSchema.parse('2026-11-29');

export function cardId(n: number): CardId {
  return CardIdSchema.parse(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
}

export const collected = (): CardSchedule => ({ state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null });
export const learning = (): CardSchedule => ({ state: 'learning', correctCount: 1, intervalStep: 0, dueDate: TODAY });
export const reviewing = (step: 1 | 2 | 3 | 4 = 1): CardSchedule => ({ state: 'reviewing', correctCount: 2, intervalStep: step, dueDate: TODAY });

export function makeCard(n: number, over: Partial<Card> = {}): Card {
  return {
    id: cardId(n),
    chunk: `chunk number ${String(n)}`,
    meaningZh: `意思 ${String(n)}`,
    exampleEn: `We use chunk number ${String(n)} in a sentence.`,
    synonyms: [],
    sourceSentence: null,
    sourceType: 'seed',
    schedule: learning(),
    priorityNew: false,
    ttsPath: null,
    generatedBy: null,
    createdAt: '2026-11-01T00:00:00+08:00',
    masteredAt: null,
    ...over,
  };
}

export function makeItem(n: number, over: Partial<NoonItem> = {}): NoonItem {
  return { card_id: cardId(n), plain_en: null, cloze_en: null, distractors: null, context_zh: null, blocks: null, shuffled_order: null, ...over };
}

export function makePlan(items: readonly NoonItem[], over: Partial<ReadyPlan> = {}): ReadyPlan {
  return {
    status: 'ready',
    planDate: TODAY,
    plannedCategory: 'ai',
    actualCategory: 'ai',
    categorySkipped: [],
    isFallbackArticle: false,
    article: {
      id: ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'),
      title: 'Mock article',
      sourceName: 'Mock source',
      originalUrl: 'https://example.com/mock',
      rewrittenText: 'Mock.',
      sentences: ['Mock.'],
      chunks: [],
    },
    shadowItems: [],
    noonItems: [...items],
    cardIds: items.map((item) => item.card_id),
    tonightQuestion: null,
    seedRemaining: null,
    ...over,
    meta: over.meta ?? null,
    fallbackReason: over.fallbackReason ?? null,
    noonFallbackReason: over.noonFallbackReason ?? null,
  };
}

export function makeFailure(over: Partial<PlanFailure> = {}): PlanFailure {
  return {
    step: 'noon',
    error: { kind: 'plan_not_ready', message: 'x', retryable: true },
    timeout_sec: null,
    failed_at: '2026-11-29T04:30:00+08:00',
    ...over,
  };
}

/** 計畫沒備好（`failed`）；名單端點另外回答。 */
export function failedPlan(): Extract<DailyPlan, { readonly status: 'failed' }> {
  return { status: 'failed', planDate: TODAY, failure: makeFailure() };
}

/** `POST /noon/today` 回 `failed`。 */
export function noonFailedList(over: Partial<PlanFailure> = {}): Extract<NoonToday, { readonly status: 'failed' }> {
  return { status: 'failed', planDate: TODAY, failure: makeFailure(over) };
}

/** 把已備好的計畫變成 `POST /noon/today` 的 `ready` 回應。 */
export function noonReadyFrom(plan: ReadyPlan): NoonToday {
  return {
    status: 'ready',
    planDate: plan.planDate,
    cardIds: plan.cardIds,
    noonItems: plan.noonItems,
    seedRemaining: plan.seedRemaining,
    noonFallbackReason: plan.noonFallbackReason,
  };
}

/** 三種題型各一張：1＝模式 B（Reviewing）、2＝選項題、3＝自行回想（克漏字）。 */
export function threeKinds(): { readonly cards: readonly Card[]; readonly items: readonly NoonItem[] } {
  const cards = [
    makeCard(1, { chunk: 'push back', schedule: reviewing(), exampleEn: 'I push back on the plan.' }),
    makeCard(2, { chunk: 'wrap up', schedule: learning(), exampleEn: 'We wrap up at noon.' }),
    makeCard(3, { chunk: 'touch base', schedule: collected(), exampleEn: 'Let us touch base soon.', meaningZh: '聯絡一下' }),
  ];
  const items = [
    makeItem(1, { context_zh: '你要排出句子。', blocks: ['I', 'push back', 'on the plan.'], shuffled_order: [2, 0, 1] }),
    makeItem(2, { plain_en: 'We finish at noon.', cloze_en: 'We ____ at noon.', distractors: ['give up', 'show off', 'step in'] }),
    makeItem(3, { cloze_en: 'Let us ____ soon.' }),
  ];
  return { cards, items };
}
