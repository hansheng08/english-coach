// @vitest-environment jsdom
import { ArticleIdSchema, PlanDateSchema, UserIdSchema, ok } from '@english-coach/contracts';
import type { DailyPlan } from '@english-coach/contracts';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { CachedPlan } from '../../api/plan-cache';
import { rememberPlan } from '../../api/plan-cache';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { useNoonList } from './useNoonList';

const plan: CachedPlan = {
  status: 'ready',
  planDate: PlanDateSchema.parse('2026-12-26'),
  plannedCategory: 'ai',
  actualCategory: 'ai',
  categorySkipped: [],
  isFallbackArticle: false,
  article: {
    id: ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'),
    title: 't',
    sourceName: 's',
    originalUrl: 'https://e.example',
    rewrittenText: 'x',
    sentences: [],
    chunks: [],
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

function Probe() {
  const { state } = useNoonList();
  return <p>{`state:${state.kind}`}</p>;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-26T02:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('T-071 中午流程讀計畫快取', () => {
  it('(AC-T71-5) (TC-14) 首頁已 ready 後進中午：第一次 render 就是 frozen，背景只多呼叫一次 planToday', async () => {
    const getSession = () => Promise.resolve(ok({ userId: UserIdSchema.parse('11111111-1111-4111-8111-111111111111'), email: 'a@b.c' }));
    rememberPlan(makeTestApiRuntime({ client: { getSession } }).client, ok<DailyPlan>(plan));
    await act(async () => {
      await Promise.resolve();
    });
    const planToday = vi.fn(() => Promise.resolve(ok<DailyPlan>(plan)));
    const noonToday = vi.fn(() => new Promise<never>(() => undefined));
    render(
      <ApiProvider runtime={makeTestApiRuntime({ client: { getSession, planToday, noonToday } })}>
        <Probe />
      </ApiProvider>,
    );
    expect(screen.getByText('state:frozen')).toBeTruthy();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText('state:frozen')).toBeTruthy();
    expect(planToday).toHaveBeenCalledTimes(1);
    expect(noonToday).not.toHaveBeenCalled();
  });

  it('(AC-T71-5) (TC-14) 沒有快取時照舊：先 checking，呼叫 planToday', async () => {
    const planToday = vi.fn(() => new Promise<never>(() => undefined));
    render(
      <ApiProvider runtime={makeTestApiRuntime({ client: { planToday } })}>
        <Probe />
      </ApiProvider>,
    );
    expect(screen.getByText('state:checking')).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
    expect(planToday).toHaveBeenCalledTimes(1);
  });
});
