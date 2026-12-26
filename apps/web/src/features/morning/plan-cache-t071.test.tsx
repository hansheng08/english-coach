// @vitest-environment jsdom
import { ArticleIdSchema, NtdSchema, PlanDateSchema, SettingsSchema, SlotStartSchema, StoragePathSchema, UserIdSchema, err, ok } from '@english-coach/contracts';
import type { DailyPlan, Result, AppError } from '@english-coach/contracts';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { rememberPlan } from '../../api/plan-cache';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { MorningPage } from './MorningPage';
import type { ReadyPlan } from './planFlow';

const UID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-26T02:00:00Z');
const TODAY = '2026-12-26';

const plan = (over: Partial<ReadyPlan> = {}): ReadyPlan => ({
  status: 'ready',
  planDate: PlanDateSchema.parse(TODAY),
  plannedCategory: 'ai',
  actualCategory: 'ai',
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
  ...over,
});

const settings = () => Promise.resolve(ok({ settings: SettingsSchema.parse({}), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(0) }));
const session = () => Promise.resolve(ok({ userId: UserIdSchema.parse(UID), email: 'a@b.c' }));
const never = (): Promise<Result<DailyPlan, AppError>> => new Promise(() => undefined);

function mount(client: Partial<ApiClient>) {
  const runtime = makeTestApiRuntime({
    client: { getSettings: settings, getSession: session, noonToday: () => Promise.resolve(err({ kind: 'internal', message: 'x' })), ...client },
  });
  return render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter>
        <MorningPage />
      </MemoryRouter>
    </ApiProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('T-071 閱讀頁計畫快取與讀取中', () => {
  it('(AC-T71-7) (TC-7) planToday 還沒回來：顯示「讀取中」，沒有「今天的素材還在準備」', () => {
    mount({ planToday: never });
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
    expect(screen.getByText('讀取中')).toBeTruthy();
    expect(screen.queryByText('今天的素材還在準備')).toBeNull();
  });

  it('(AC-T71-7) (TC-8) 伺服器回 pending：照舊顯示「今天的素材還在準備」', async () => {
    mount({ planToday: () => Promise.resolve(ok<DailyPlan>({ status: 'pending', planDate: PlanDateSchema.parse(TODAY) })) });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('今天的素材還在準備')).toBeTruthy();
    expect(screen.queryByText('讀取中')).toBeNull();
  });

  it('(AC-T71-5) (TC-4) 快取有今天的 ready 計畫：第一次 render 就是 ready，背景只多呼叫一次 planToday', async () => {
    const planToday = vi.fn(() => Promise.resolve(ok<DailyPlan>(plan())));
    rememberPlan(makeTestApiRuntime({ client: { getSession: session } }).client, ok<DailyPlan>(plan()));
    await act(async () => {
      await Promise.resolve();
    });
    mount({ planToday });
    expect(screen.getByRole('link', { name: '原文：Mock Source' })).toBeTruthy();
    expect(screen.queryByText('讀取中')).toBeNull();
    await act(async () => {
      await Promise.resolve();
    });
    expect(planToday).toHaveBeenCalledTimes(1);
  });

  it('(AC-T71-5) (TC-5) 背景更新失敗：畫面仍是已顯示的 ready 計畫', async () => {
    rememberPlan(makeTestApiRuntime({ client: { getSession: session } }).client, ok<DailyPlan>(plan()));
    await act(async () => {
      await Promise.resolve();
    });
    mount({ planToday: () => Promise.resolve(err({ kind: 'internal', message: 'down' })) });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByRole('link', { name: '原文：Mock Source' })).toBeTruthy();
    expect(screen.queryByText('今天的素材沒備好')).toBeNull();
  });

  it('(AC-T71-4) (TC-11) 計畫 ready 後背景預載語塊句子的語音（stripBreaks 後）', async () => {
    const tts = vi.fn(() =>
      Promise.resolve(
        ok({
          audioUrl: 'https://signed.example/1',
          path: StoragePathSchema.parse(`${UID}/tts/1.wav`),
          durationMs: 1000,
          cached: false,
          meta: { ttsProvider: 'azure-speech' as const, voice: 'azure:en-US-AvaNeural' as const },
        }),
      ),
    );
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    mount({ planToday: () => Promise.resolve(ok<DailyPlan>(plan())), tts });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(tts).toHaveBeenCalledWith('The chip line opened.');
    vi.unstubAllGlobals();
  });
});
