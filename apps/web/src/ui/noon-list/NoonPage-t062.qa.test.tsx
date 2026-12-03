// @vitest-environment jsdom
// QA 探針（T-062）：中午頁在名單各狀態的行為（AC-T62-5、6、8、10）。
import { err, ok, SettingsResponseSchema } from '@english-coach/contracts';
import type { AppError, CheckinEvent, DailyPlan, NoonFallbackReason, NoonToday, Result } from '@english-coach/contracts';
import { SrsSettingsSchema } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { NoonPage } from '../../features/noon/NoonPage';
import { failedPlan, makeCard, makeItem, makePlan, noonFailedList, noonReadyFrom } from '../../features/noon/test/builders';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type NoonFn = (retry: boolean, signal?: AbortSignal) => Promise<Result<NoonToday, AppError>>;

function client(over: {
  planToday: () => Promise<Result<DailyPlan, AppError>>;
  noonToday?: NoonFn;
  getSettings?: ApiClient['getSettings'];
  listCards?: ApiClient['listCards'];
  cardsN?: number;
}) {
  const n = over.cardsN ?? 0;
  const checkin = vi.fn<(e: CheckinEvent) => ReturnType<NonNullable<ApiClient['checkin']>>>(() => Promise.resolve(ok(null)));
  const noonToday = vi.fn<NoonFn>(over.noonToday ?? (() => Promise.resolve(err({ kind: 'internal', message: 'unused' }))));
  const getSettings = vi.fn<ApiClient['getSettings']>(over.getSettings ?? (() => Promise.resolve(err({ kind: 'internal', message: 'x' }))));
  const listCards = vi.fn<NonNullable<ApiClient['listCards']>>(
    over.listCards ?? (() => Promise.resolve(ok(Array.from({ length: n }, (_, i) => makeCard(i + 1))))),
  );
  const planToday = vi.fn(over.planToday);
  const c: Partial<ApiClient> = {
    planToday,
    noonToday,
    getSettings,
    listCards,
    listReviewedCardIds: () => Promise.resolve(ok([])),
    getSrsSettings: () => Promise.resolve(ok(SrsSettingsSchema.parse({}))),
    review: (req) => Promise.resolve(ok(makeCard(1, { id: req.cardId }))),
    checkin,
  };
  render(
    <ApiProvider runtime={makeTestApiRuntime({ client: c })}>
      <MemoryRouter initialEntries={['/noon']}>
        <NoonPage />
      </MemoryRouter>
    </ApiProvider>,
  );
  return { checkin, noonToday, getSettings, listCards, planToday };
}

const plan = (n: number, reason: NoonFallbackReason | null) =>
  makePlan(Array.from({ length: n }, (_, i) => makeItem(i + 1)), { noonFallbackReason: reason });
const okP = <T,>(v: T): Promise<Result<T, AppError>> => Promise.resolve(ok(v));
const SIMPLE = '今天題目是簡化版：語言模型沒有回應。';

const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe('T-062 QA: noon page', () => {
  it('(QA-T62-28) (AC-T62-5) (AC-T62-8) failed → 重試 → ready: no check-in until frozen, retry false then true, opened exactly once afterwards', async () => {
    const ready = plan(3, null);
    const s = client({
      planToday: () => okP<DailyPlan>(failedPlan()),
      noonToday: (retry) => okP(retry ? noonReadyFrom(ready) : noonFailedList()),
      cardsN: 3,
    });
    const button = await screen.findByRole('button', { name: '重試' });
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(s.checkin).not.toHaveBeenCalled();
    fireEvent.click(button);
    await screen.findByRole('progressbar');
    await waitFor(() => {
      expect(s.checkin).toHaveBeenCalledTimes(1);
    });
    expect(s.checkin.mock.calls[0]?.[0]).toMatchObject({ slot: 'noon', step: 'slot', status: 'opened' });
    expect(s.noonToday.mock.calls.map((c) => c[0])).toEqual([false, true]);
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
  });

  it('(QA-T62-29) (AC-T62-8) 12 simplified cards: simplified sentence (role=status) above 今天只有 12 張, no 重試, settings never read', async () => {
    const s = client({ planToday: () => okP<DailyPlan>(plan(12, 'llm_batch_failed')), cardsN: 12 });
    const note = await screen.findByText(SIMPLE);
    const notice = screen.getByRole('heading', { name: '今天只有 12 張' });
    expect(before(note, notice)).toBe(true);
    expect(note.getAttribute('role')).toBe('status');
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    expect(s.getSettings).not.toHaveBeenCalled();
  });

  it('(QA-T62-30) (AC-T62-8) 0 cards with a reason from /noon/today: simplified, then 今天只有 0 張, then completion; opened then completed; settings never read', async () => {
    const zero = plan(0, 'resolve_failed');
    const s = client({ planToday: () => okP<DailyPlan>(failedPlan()), noonToday: () => okP(noonReadyFrom(zero)) });
    const note = await screen.findByText('今天題目是簡化版：沒有可用的語言模型。');
    const notice = screen.getByRole('heading', { name: '今天只有 0 張' });
    const done = screen.getByText('中午這段算完成了');
    expect(before(note, notice)).toBe(true);
    expect(before(notice, done)).toBe(true);
    await waitFor(() => {
      expect(s.checkin.mock.calls.map(([e]) => e.status)).toEqual(['opened', 'completed']);
    });
    expect(s.getSettings).not.toHaveBeenCalled();
    expect(s.noonToday.mock.calls.map((c) => c[0])).toEqual([false]);
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
  });

  it('(QA-T62-31) (AC-T62-6) a frozen list whose cards fail: 重新載入 re-reads cards only (no plan, no noonToday), then the session starts', async () => {
    let calls = 0;
    const s = client({
      planToday: () => okP<DailyPlan>(plan(2, null)),
      listCards: () => {
        calls += 1;
        return calls === 1 ? Promise.resolve(err<AppError>({ kind: 'db_failed', message: 'x' })) : okP<readonly ReturnType<typeof makeCard>[]>([makeCard(1), makeCard(2)]);
      },
    });
    const reload = await screen.findByRole('button', { name: '重新載入' });
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    fireEvent.click(reload);
    await screen.findByRole('progressbar');
    expect(s.listCards).toHaveBeenCalledTimes(2);
    expect(s.planToday).toHaveBeenCalledTimes(1);
    expect(s.noonToday).not.toHaveBeenCalled();
  });

  it('(QA-T62-32) (AC-T62-2) a plan request error shows 重試 that re-enters the flow (planToday again) and never sends retry: true', async () => {
    let n = 0;
    const s = client({
      planToday: () => {
        n += 1;
        return n === 1 ? Promise.resolve(err<AppError>({ kind: 'db_failed', message: 'x' })) : okP<DailyPlan>(plan(1, null));
      },
      cardsN: 1,
    });
    fireEvent.click(await screen.findByRole('button', { name: '重試' }));
    await screen.findByRole('progressbar');
    expect(s.planToday).toHaveBeenCalledTimes(2);
    expect(s.noonToday).not.toHaveBeenCalled();
  });

  it('(QA-T62-33) (AC-T62-10) the eyebrow follows Taipei time and slotStart: defaults at 12:40 → 中午 · 12:30; custom noon 13:00 → 早上 · 07:30; failure shows no error', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T04:40:00Z'));
    const a = client({ planToday: () => okP<DailyPlan>(failedPlan()), noonToday: () => okP(noonFailedList()) });
    await screen.findByText('中午 · 12:30');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(a.getSettings).toHaveBeenCalledTimes(1);
    cleanup();
    const custom = SettingsResponseSchema.parse({
      settings: {},
      slotStart: { morning: '07:30', noon: '13:00', evening: '20:00' },
      paidUsageThisMonthNtd: 0,
    });
    client({ planToday: () => okP<DailyPlan>(failedPlan()), noonToday: () => okP(noonFailedList()), getSettings: () => okP(custom) });
    await screen.findByText('早上 · 07:30');
    cleanup();
    vi.setSystemTime(new Date('2026-12-03T12:10:00Z'));
    client({ planToday: () => okP<DailyPlan>(failedPlan()), noonToday: () => okP(noonFailedList()), getSettings: () => okP(custom) });
    await screen.findByText('今晚 · 20:00');
  });

  it('(QA-T62-34) (AC-T62-3) (AC-T62-5) on the page, a pending list waits with no button for 180 s, then shows the failed card with 重試', async () => {
    vi.useFakeTimers();
    const s = client({ planToday: () => okP<DailyPlan>(failedPlan()), noonToday: () => okP<NoonToday>({ status: 'pending', planDate: failedPlan().planDate }) });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const card = screen.getByRole('heading', { name: '中午的字卡還在準備' }).closest('section');
    expect(card?.querySelectorAll('button')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /重試/u })).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(177_000);
    });
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(screen.getByRole('heading', { name: '中午的字卡沒備好' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('中午的字卡名單還沒備好。');
    expect(screen.getByRole('button', { name: '重試' })).toBeTruthy();
    expect(s.checkin).not.toHaveBeenCalled();
    expect(s.noonToday.mock.calls.every((c) => !c[0])).toBe(true);
  });
});
