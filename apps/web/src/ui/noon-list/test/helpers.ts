// 中午名單測試用的小工具（ui 不能 import features，所以這裡自備）。
import { ArticleIdSchema, CardIdSchema, PlanDateSchema, ok } from '@english-coach/contracts';
import type { AppError, DailyPlan, NoonFallbackReason, NoonToday, PlanFailure, Result } from '@english-coach/contracts';

export const TODAY = PlanDateSchema.parse('2026-11-29');

export const cardId = (n: number) => CardIdSchema.parse(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);

export function failure(over: Partial<PlanFailure> = {}): PlanFailure {
  return {
    step: 'noon',
    error: { kind: 'plan_not_ready', message: 'x', retryable: true },
    timeout_sec: null,
    failed_at: '2026-11-29T04:30:00+08:00',
    ...over,
  };
}

export const noonReady = (reason: NoonFallbackReason | null = null, count = 2): Extract<NoonToday, { status: 'ready' }> => ({
  status: 'ready',
  planDate: TODAY,
  cardIds: Array.from({ length: count }, (_, i) => cardId(i + 1)),
  noonItems: [],
  seedRemaining: 7,
  noonFallbackReason: reason,
});

export const noonFailed = (over: Partial<PlanFailure> = {}): Extract<NoonToday, { status: 'failed' }> => ({
  status: 'failed',
  planDate: TODAY,
  failure: failure(over),
});

export const noonPending: NoonToday = { status: 'pending', planDate: TODAY };

export const planReady = (reason: NoonFallbackReason | null = null, count = 2): DailyPlan => {
  const noon = noonReady(reason, count);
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
    noonItems: noon.noonItems,
    cardIds: noon.cardIds,
    tonightQuestion: null,
    seedRemaining: noon.seedRemaining,
    meta: null,
    fallbackReason: null,
    noonFallbackReason: reason,
  };
};

export const okResult = <T>(value: T): Promise<Result<T, AppError>> => Promise.resolve(ok(value));
