// @vitest-environment jsdom
import { ArticleIdSchema, NewsCategorySchema, NtdSchema, PlanDateSchema, SettingsSchema, SlotStartSchema, err, ok } from '@english-coach/contracts';
import type { CheckinEvent, DailyPlan } from '@english-coach/contracts';
import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { MorningPage } from './MorningPage';

// QA 探針 T-026（AC-T26-9、AC-T26-11）。
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const TODAY = PlanDateSchema.parse('2026-11-29');

const ready: DailyPlan = {
  status: 'ready',
  planDate: TODAY,
  plannedCategory: 'ai',
  actualCategory: NewsCategorySchema.parse('ai'),
  categorySkipped: [],
  isFallbackArticle: false,
  article: {
    id: ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'),
    title: 'Mock article',
    sourceName: 'Mock Source',
    originalUrl: 'https://example.com/original',
    rewrittenText: 'The chip line opened.',
    sentences: ['The chip line / opened.'],
    chunks: [{ chunk: 'chip line', meaning_zh: '晶片產線', sentence_index: 0 }],
  },
  shadowItems: [],
  noonItems: [],
  cardIds: [],
  tonightQuestion: null,
  seedRemaining: null,
  meta: null,
  fallbackReason: null,
  noonFallbackReason: null,
};

function mount(planToday: NonNullable<ApiClient['planToday']>, strict: boolean) {
  const checkin = vi.fn<(e: CheckinEvent) => ReturnType<NonNullable<ApiClient['checkin']>>>(() => Promise.resolve(ok(null)));
  const markArticleRead = vi.fn<ApiClient['markArticleRead']>(() => Promise.resolve(ok(null)));
  const client: Partial<ApiClient> = {
    planToday,
    getSettings: () => Promise.resolve(ok({ settings: SettingsSchema.parse({}), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(0) })),
    noonToday: () => Promise.resolve(err({ kind: 'internal', message: 'x' })),
    getArticlePublishedAt: () => Promise.resolve(ok('2026-11-24T04:00:00+00:00')),
    checkin,
    markArticleRead,
  };
  const page = (
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/morning']}>
        <MorningPage />
      </MemoryRouter>
    </ApiProvider>
  );
  render(strict ? <StrictMode>{page}</StrictMode> : page);
  return { checkin, markArticleRead };
}

describe('T-026 QA morning page probes', () => {
  it('(QA-T26-9) opened and read_at are sent once per mount even when React runs the effects twice (StrictMode)', async () => {
    const r = mount(() => Promise.resolve(ok(ready)), true);
    await screen.findByText('早上｜第 1 步，共 2 步');
    await act(async () => {
      await Promise.resolve();
    });
    expect(r.checkin).toHaveBeenCalledTimes(1);
    expect(r.markArticleRead).toHaveBeenCalledTimes(1);
  });

  it('(QA-T26-10) the preparation card on /morning rechecks every 5 seconds, not sooner', async () => {
    vi.useFakeTimers();
    const planToday = vi.fn<NonNullable<ApiClient['planToday']>>(() => Promise.resolve(ok<DailyPlan>({ status: 'pending', planDate: TODAY })));
    mount(planToday, false);
    const advance = async (ms: number): Promise<void> => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    await advance(0);
    expect(screen.getByText('今天的素材還在準備')).toBeTruthy();
    expect(planToday).toHaveBeenCalledTimes(1);
    await advance(4_900);
    expect(planToday).toHaveBeenCalledTimes(1);
    await advance(100);
    expect(planToday).toHaveBeenCalledTimes(2);
  });
});
