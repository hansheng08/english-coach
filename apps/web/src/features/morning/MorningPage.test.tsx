// @vitest-environment jsdom
import { ArticleIdSchema, NewsCategorySchema, PlanDateSchema, err, ok, SettingsSchema, SlotStartSchema, NtdSchema } from '@english-coach/contracts';
import type { AppError, CheckinEvent, DailyPlan, Result } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { MorningPage } from './MorningPage';
import type { ReadyPlan } from './planFlow';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const TODAY = PlanDateSchema.parse('2026-11-29');
const SKIPPED = [NewsCategorySchema.parse('ai'), NewsCategorySchema.parse('software')];

function makePlan(over: Partial<ReadyPlan> = {}): ReadyPlan {
  return {
    status: 'ready',
    planDate: TODAY,
    plannedCategory: 'ai',
    actualCategory: 'semiconductor',
    categorySkipped: SKIPPED,
    isFallbackArticle: false,
    article: {
      id: ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'),
      title: 'Mock article',
      sourceName: 'Mock Source',
      originalUrl: 'https://example.com/original',
      rewrittenText: 'The chip line opened. Engineers raise the yield rate. We ramp up now. Keep track of it. The test line is new.',
      sentences: [
        'The chip line / opened.',
        'Engineers raise the yield rate / each week.',
        'We ramp up / now.',
        'Keep track of / it.',
        'The test line / is new.',
      ],
      chunks: [
        { chunk: 'chip line', meaning_zh: '晶片產線', sentence_index: 0 },
        { chunk: 'yield rate', meaning_zh: '良率', sentence_index: 1 },
        { chunk: 'ramp up', meaning_zh: '加快', sentence_index: 2 },
        { chunk: 'keep track of', meaning_zh: '持續記錄', sentence_index: 3 },
        { chunk: 'test line', meaning_zh: '測試產線', sentence_index: 4 },
      ],
    },
    shadowItems: [],
    noonItems: [],
    cardIds: [],
    tonightQuestion: null,
    seedRemaining: null,
    meta: null,
    fallbackReason: null,
    noonFallbackReason: null,
    ...over,
  };
}

type Setup = {
  readonly plan?: DailyPlan;
  readonly publishedAt?: Result<string, AppError>;
  readonly checkin?: ApiClient['checkin'];
  readonly markArticleRead?: ApiClient['markArticleRead'];
};

function renderMorning(s: Setup = {}) {
  const checkin = vi.fn<(e: CheckinEvent) => ReturnType<NonNullable<ApiClient['checkin']>>>(s.checkin ?? (() => Promise.resolve(ok(null))));
  const markArticleRead = vi.fn<ApiClient['markArticleRead']>(s.markArticleRead ?? (() => Promise.resolve(ok(null))));
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const client: Partial<ApiClient> = {
    planToday: () => Promise.resolve(ok(s.plan ?? makePlan())),
    getSettings: () =>
      Promise.resolve(ok({ settings: SettingsSchema.parse({}), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(0) })),
    noonToday: () => Promise.resolve(err({ kind: 'internal', message: 'x' })),
    getArticlePublishedAt: () => Promise.resolve(s.publishedAt ?? ok('2026-11-24T04:00:00+00:00')),
    checkin,
    markArticleRead,
  };
  const view = render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/morning']}>
        <MorningPage />
      </MemoryRouter>
    </ApiProvider>,
  );
  return { ...view, checkin, markArticleRead, fetchSpy };
}

describe('MorningPage reading view', () => {
  it('(AC-T26-9) (TC-16) header, category chip, skip explanation, original link, chunk sheet without a network call', async () => {
    const r = renderMorning();
    expect(await screen.findByText('早上｜第 1 步，共 2 步')).toBeTruthy();
    expect(screen.getByRole('link', { name: '返回今天' }).getAttribute('href')).toBe('/');
    expect(screen.getByText('半導體產業')).toBeTruthy();
    expect(screen.getByText('今天輪到 AI，AI 和軟體工程都沒有新文章，改用半導體產業')).toBeTruthy();
    const source = screen.getByRole('link', { name: '原文：Mock Source' });
    expect(source.getAttribute('href')).toBe('https://example.com/original');
    const before = r.fetchSpy.mock.calls.length;
    fireEvent.click(screen.getAllByRole('button', { name: 'ramp up' })[0] ?? document.body);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'ramp up' })).toBeTruthy();
    expect(within(dialog).getByText('加快')).toBeTruthy();
    expect(within(dialog).getByText('We ramp up now.')).toBeTruthy();
    expect(within(dialog).queryByText(/用法/u)).toBeNull();
    expect(r.fetchSpy.mock.calls.length).toBe(before);
  });

  it('(AC-T26-9) (TC-16) five chunks are underlined in the text and listed below the article', async () => {
    renderMorning();
    await screen.findByText('早上｜第 1 步，共 2 步');
    const list = within(screen.getByRole('complementary', { name: '語塊' }));
    expect(list.getAllByRole('button')).toHaveLength(5);
    // 句首的語塊在文中大寫（"Keep track of"），仍然要找得到、點得開。
    expect(screen.getAllByRole('button', { name: /^keep track of/iu }).length).toBe(2);
  });

  it('(AC-T26-9) (TC-16) the explanation says 都 only for two or more skipped categories', async () => {
    renderMorning({ plan: makePlan({ plannedCategory: 'software', actualCategory: 'ai', categorySkipped: [NewsCategorySchema.parse('software')] }) });
    expect(await screen.findByText('今天輪到軟體工程，軟體工程沒有新文章，改用 AI')).toBeTruthy();
  });

  it('(AC-T26-10) (TC-17) a fallback article shows the soft note with the Taipei date and no skip explanation', async () => {
    renderMorning({ plan: makePlan({ isFallbackArticle: true }) });
    expect(await screen.findByText('今天沒有新文章，這是 11/24 的文章')).toBeTruthy();
    expect(screen.getByText('AI、軟體工程、半導體產業三類今天都沒有新文章，改用最近一篇還沒讀過的文章。')).toBeTruthy();
    expect(screen.queryByText(/今天輪到/u)).toBeNull();
  });

  it('(AC-T26-10) (TC-17) when published_at cannot be read the title is just 今天沒有新文章', async () => {
    renderMorning({ plan: makePlan({ isFallbackArticle: true }), publishedAt: err({ kind: 'db_failed', message: 'x' }) });
    expect(await screen.findByText('今天沒有新文章')).toBeTruthy();
  });
});

describe('MorningPage side effects', () => {
  it('(AC-T26-11) (TC-18) opened and read_at are sent once, even after a re-render', async () => {
    const r = renderMorning();
    await screen.findByText('早上｜第 1 步，共 2 步');
    // 開關 sheet 讓文章頁在同一次掛載裡重繪：不會重送。
    fireEvent.click(screen.getAllByRole('button', { name: 'ramp up' })[0] ?? document.body);
    fireEvent.click(screen.getByRole('button', { name: '關閉' }));
    expect(r.checkin).toHaveBeenCalledTimes(1);
    expect(r.checkin).toHaveBeenCalledWith({ planDate: TODAY, slot: 'morning', step: 'slot', status: 'opened' });
    expect(r.markArticleRead).toHaveBeenCalledTimes(1);
  });

  it('(AC-T26-11) (TC-18) both failing neither blocks the article nor shows an error', async () => {
    renderMorning({
      checkin: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })),
      markArticleRead: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })),
    });
    expect(await screen.findByText('早上｜第 1 步，共 2 步')).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.body.textContent).not.toContain('伺服器暫時存不了資料');
  });

  it('(AC-T26-11) (TC-18) a plan that is not ready sends neither, and shows the preparation card', async () => {
    const r = renderMorning({ plan: { status: 'pending', planDate: TODAY } });
    expect(await screen.findByText('今天的素材還在準備')).toBeTruthy();
    expect(r.checkin).not.toHaveBeenCalled();
    expect(r.markArticleRead).not.toHaveBeenCalled();
  });
});
