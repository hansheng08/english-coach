// @vitest-environment jsdom
import { ok } from '@english-coach/contracts';
import type { DailyPlan, Result, AppError } from '@english-coach/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { checkin, completed, makeFailure, makePlan, noonFailed, opened, pendingPlan, TODAY } from './test/builders';
import { renderHome } from './test/render';

// QA 探針 T-026（AC-T26-2、AC-T26-5、AC-T26-6、AC-T26-15）：只靠任務單與 PRD 的預期；時間固定在台北時區。
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = (hhmm: string): void => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`2026-11-29T${hhmm}:00+08:00`));
};

const panel = (title: string): HTMLElement => {
  const section = screen.getByRole('heading', { name: title }).closest('section');
  if (section === null) throw new Error(`no section for ${title}`);
  return section;
};

const failedNews: Result<DailyPlan, AppError> = ok<DailyPlan>({
  status: 'failed',
  planDate: TODAY,
  failure: makeFailure({ step: 'news', error: { kind: 'news_unavailable', message: 'x', retryable: true }, timeout_sec: null }),
});

describe('T-026 QA home probes', () => {
  it('(QA-T26-3) the panel progress counts only completed steps: reading done and shadowing skipped is 1／2', async () => {
    at('08:00');
    await renderHome({ events: [opened('morning'), completed('morning', 'reading'), checkin('morning', 'shadowing', 'skipped')] });
    const morning = await screen.findByRole('heading', { name: '早上 07:30 開始' });
    expect(within(morning.closest('section') ?? document.body).getByText('1／2 完成')).toBeTruthy();
    expect(screen.getByText('0／1 完成')).toBeTruthy();
    expect(screen.getByText('還沒開始')).toBeTruthy();
  });

  it('(QA-T26-4) waiting rows stay wait dots with progress words; no not-open sentences remain after T-042a (home.md §4)', async () => {
    at('08:00');
    await renderHome({ plans: [pendingPlan], noonToday: () => Promise.resolve(ok(noonFailed())) });
    await screen.findByText('今天的素材還在準備');
    const morning = panel('早上 07:30 開始');
    const evening = panel('晚上 21:00 開始');
    // T-031 上線後 /shadow 已開放：NOT_OPEN.shadowing 句子刪除（home.md §4 拆除規則），準備中仍是等待列、不是連結。
    expect(within(morning).queryByText('跟讀闖關還沒開放。')).toBeNull();
    expect(within(morning).getByText('跟讀闖關 5 句')).toBeTruthy();
    expect(within(morning).queryAllByRole('link')).toHaveLength(0);
    expect(within(morning).getByText('0／2 完成')).toBeTruthy();
    // T-039、T-042a 上線後晚上三步全開：NOT_OPEN 句子全部刪除（home.md §4 拆除規則、AC-T39-6、AC-T42-4），準備中仍是等待列、不是連結。
    expect(within(evening).queryByText('晚上作答還沒開放。')).toBeNull();
    expect(within(evening).queryByText('診斷頁還沒開放。')).toBeNull();
    expect(within(evening).queryByText('跟讀改寫還沒開放。')).toBeNull();
    expect(within(evening).getByText('錄音回答今晚題目')).toBeTruthy();
    expect(within(evening).getByText('看診斷、勾選升級語塊')).toBeTruthy();
    expect(within(evening).getByText('跟讀改寫版，再無稿重答')).toBeTruthy();
    expect(within(evening).queryAllByRole('link')).toHaveLength(0);
    expect(within(evening).getByText('還沒開始')).toBeTruthy();
  });

  it('(QA-T26-5) while the retry request is still out (重試中) the morning and evening rows are still wait dots with no links', async () => {
    at('08:00');
    let calls = 0;
    const gate = new Promise<Result<DailyPlan, AppError>>(() => undefined);
    await renderHome({
      planToday: () => {
        calls += 1;
        return calls <= 2 ? Promise.resolve(failedNews) : gate;
      },
      noonToday: () => Promise.resolve(ok(noonFailed())),
    });
    fireEvent.click(await screen.findByRole('button', { name: '重試' }));
    await screen.findByRole('button', { name: '重試中…' });
    const morning = panel('早上 07:30 開始');
    const evening = panel('晚上 21:00 開始');
    expect(within(morning).queryAllByRole('link')).toHaveLength(0);
    expect(morning.querySelectorAll('[data-state="wait"]')).toHaveLength(2);
    expect(within(evening).queryAllByRole('link')).toHaveLength(0);
    expect(evening.querySelectorAll('[data-state="wait"]')).toHaveLength(3);
  });

  it('(QA-T26-6) evening steps done and morning done, but the noon cards not done: 晚上完成了, not 今天三段都完成了', async () => {
    at('21:30');
    await renderHome({
      plans: [makePlan(12)],
      events: [opened('morning'), completed('morning', 'reading'), completed('morning', 'shadowing'), opened('evening'), completed('evening', 'first_answer'), completed('evening', 'rewrite_shadow'), completed('evening', 'no_script')],
    });
    expect(await screen.findByText('晚上完成了')).toBeTruthy();
    expect(screen.queryByText('今天三段都完成了')).toBeNull();
  });

  it('(QA-T26-7) a plan that stays pending gives up at 180 seconds after the first pending, not later', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T21:30:00+08:00'));
    await renderHome({ plans: [pendingPlan], noonToday: () => Promise.resolve(ok(noonFailed())) });
    const advance = async (ms: number): Promise<void> => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    await advance(0);
    expect(screen.getByText('今天的素材還在準備')).toBeTruthy();
    await advance(179_000);
    expect(screen.getByText('今天的素材還在準備')).toBeTruthy();
    await advance(1_000);
    expect(screen.getByText('今天的素材沒備好')).toBeTruthy();
  });

  it('(QA-T26-8) after 重試 fails again the card stays on 沒備好: planToday is called 3 times in all, with no second automatic retry', async () => {
    at('08:00');
    const r = await renderHome({ planToday: () => Promise.resolve(failedNews), noonToday: () => Promise.resolve(ok(noonFailed())) });
    fireEvent.click(await screen.findByRole('button', { name: '重試' }));
    await waitFor(() => {
      expect(r.planToday.mock.calls.length).toBeGreaterThanOrEqual(3);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(r.planToday).toHaveBeenCalledTimes(3);
    expect(screen.getByText('今天的素材沒備好')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重試' })).toBeTruthy();
  });
});
