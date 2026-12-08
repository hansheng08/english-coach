import { ArticleIdSchema, CardIdSchema, PlanDateSchema, QuestionIdSchema, SettingsSchema, SlotStartSchema, ok } from '@english-coach/contracts';
import type {
  AppError,
  Card,
  CardId,
  CheckinRecord,
  DailyPlan,
  NoonToday,
  PlanFailure,
  Result,
  SettingsResponse,
  Slot,
  SlotStart,
} from '@english-coach/contracts';
import { NtdSchema } from '@english-coach/contracts';

export const TODAY = PlanDateSchema.parse('2026-11-29');

export type ReadyPlan = Extract<DailyPlan, { readonly status: 'ready' }>;

export const cardId = (n: number): CardId => CardIdSchema.parse(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);

export function makeCard(n: number, state: 'collected' | 'learning' = 'learning'): Card {
  return {
    id: cardId(n),
    chunk: `chunk ${String(n)}`,
    meaningZh: `意思 ${String(n)}`,
    exampleEn: null,
    synonyms: [],
    sourceSentence: null,
    sourceType: 'seed',
    schedule:
      state === 'collected'
        ? { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null }
        : { state: 'learning', correctCount: 1, intervalStep: 0, dueDate: TODAY },
    priorityNew: state === 'collected',
    ttsPath: null,
    generatedBy: null,
    createdAt: '2026-11-01T00:00:00+08:00',
    masteredAt: null,
  };
}

export function makePlan(count = 25, over: Partial<ReadyPlan> = {}): ReadyPlan {
  const ids = Array.from({ length: count }, (_, i) => cardId(i + 1));
  return {
    status: 'ready',
    planDate: TODAY,
    plannedCategory: 'ai',
    actualCategory: 'semiconductor',
    categorySkipped: [],
    isFallbackArticle: false,
    article: {
      id: ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'),
      title: 'Mock article',
      sourceName: 'Mock Source',
      originalUrl: 'https://example.com/mock',
      rewrittenText: 'The yield rate rose.',
      sentences: ['The yield rate / rose.'],
      chunks: [{ chunk: 'yield rate', meaning_zh: '良率', sentence_index: 0 }],
    },
    shadowItems: [],
    noonItems: [],
    cardIds: ids,
    tonightQuestion: {
      id: QuestionIdSchema.parse('00000000-0000-4000-a000-000000000001'),
      text: 'Tell me about a hard fault.',
      category: 'behavioral',
      citedExperience: '設備控制軟體｜Wafer handler 專案',
    },
    seedRemaining: null,
    meta: null,
    fallbackReason: null,
    noonFallbackReason: null,
    ...over,
  };
}

export function makeFailure(over: Partial<PlanFailure> = {}): PlanFailure {
  return {
    step: 'news',
    error: { kind: 'internal', message: 'x', retryable: true },
    timeout_sec: null,
    failed_at: '2026-11-29T04:30:00+08:00',
    ...over,
  };
}

export const failedPlan = (over: Partial<PlanFailure> = {}): DailyPlan => ({ status: 'failed', planDate: TODAY, failure: makeFailure(over) });
export const pendingPlan: DailyPlan = { status: 'pending', planDate: TODAY };

export const noonReadyFrom = (plan: ReadyPlan): NoonToday => ({
  status: 'ready',
  planDate: plan.planDate,
  cardIds: plan.cardIds,
  noonItems: plan.noonItems,
  seedRemaining: plan.seedRemaining,
  noonFallbackReason: plan.noonFallbackReason,
});

export const noonFailed = (over: Partial<PlanFailure> = {}): NoonToday => ({
  status: 'failed',
  planDate: TODAY,
  failure: makeFailure({ step: 'noon', error: { kind: 'plan_not_ready', message: 'x', retryable: true }, ...over }),
});

export const noonPending: NoonToday = { status: 'pending', planDate: TODAY };

export function settingsOk(slotStart: Partial<SlotStart> = {}, cap: number | null = null): Result<SettingsResponse, AppError> {
  const base = SettingsSchema.parse({});
  return ok({
    settings: { ...base, monthly_paid_cap_ntd: cap === null ? null : NtdSchema.parse(cap) },
    slotStart: { ...SlotStartSchema.parse({}), ...slotStart },
    paidUsageThisMonthNtd: NtdSchema.parse(0),
  });
}

export function checkin(slot: Slot, step: string, status: CheckinRecord['status']): CheckinRecord {
  return { planDate: TODAY, slot, step, status, recordedAt: '2026-11-29T01:00:00+00:00' };
}
export const opened = (slot: Slot): CheckinRecord => checkin(slot, 'slot', 'opened');
export const completed = (slot: Slot, step: string): CheckinRecord => checkin(slot, step, 'completed');
