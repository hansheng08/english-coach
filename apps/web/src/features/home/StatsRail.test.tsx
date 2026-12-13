// @vitest-environment jsdom
import { err, ok, PlanDateSchema, SLOT_OPEN_STEP, SLOTS } from '@english-coach/contracts';
import type { AppError, CardState, CheckinRecord, PlanDate, Result } from '@english-coach/contracts';
import { addDays } from '@english-coach/domain';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { StatsRail, STATS_TEXT } from './StatsRail';

const TODAY = PlanDateSchema.parse('2026-12-10');
const dbFailed: AppError = { kind: 'db_failed', message: 'down' };
const RETRY = '↻ 重新載入';

const dateBack = (n: number): PlanDate => {
  const r = addDays(TODAY, -n);
  if (!r.ok) throw new Error('date out of range');
  return r.value;
};
const countingDay = (date: PlanDate): CheckinRecord[] =>
  SLOTS.map((slot) => ({ planDate: date, slot, step: SLOT_OPEN_STEP, status: 'opened', recordedAt: `${date}T08:00:00+08:00` }));
/** 昨天（offset 1）起往回 `count` 天都算數；`withToday` 時今天也算。 */
const history = (count: number, withToday = false): CheckinRecord[] => [
  ...(withToday ? countingDay(TODAY) : []),
  ...Array.from({ length: count }, (_, i) => countingDay(dateBack(i + 1))).flat(),
];
/** 像真正的 API 一樣只回範圍內的列。 */
const between = (all: readonly CheckinRecord[]): ApiClient['listCheckinsBetween'] => (from, to) =>
  Promise.resolve(ok<readonly CheckinRecord[]>(all.filter((e) => e.planDate >= from && e.planDate <= to)));
const cardCounts = (mastered: number): Result<Readonly<Record<CardState, number>>, AppError> =>
  ok({ collected: 1, learning: 2, reviewing: 3, mastered });

function show(client: Partial<ApiClient>) {
  render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <StatsRail planDate={TODAY} />
    </ApiProvider>,
  );
}

const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('StatsRail', () => {
  it('(AC-T44-6) (TC-11) shows 23 days with seven bars (today outlined) and 48 Mastered with the 15 tick gold and the 60 tick not', async () => {
    show({ listCheckinsBetween: between(history(23)), countCardsByState: () => Promise.resolve(cardCounts(48)) });
    expect(await screen.findByText('23')).toBeTruthy();
    const spark = screen.getByRole('img', { name: /連續 23 天/ });
    expect(spark.getAttribute('aria-label')).toBe('連續 23 天；最近 7 天有 6 天三段都打開');
    const bars = Array.from(spark.children);
    expect(bars).toHaveLength(7);
    expect(bars.slice(0, 6).every((b) => b.className.includes('barOn'))).toBe(true);
    const todayBar = bars[6];
    expect(todayBar?.className).toContain('barToday');
    expect(todayBar?.className).not.toContain('barOn');
    expect(screen.getByText('48')).toBeTruthy();
    const meter = screen.getByRole('img', { name: /Mastered 48 個/ });
    expect(meter.getAttribute('aria-label')).toContain('15 個（第 4 週）已達成');
    expect(meter.getAttribute('aria-label')).toContain('60 個（第 12 週）還沒到');
    const ticks = Array.from(meter.querySelectorAll('[data-tick]'));
    expect(ticks.map((t) => [t.getAttribute('data-tick'), t.className.includes('tickHit')])).toEqual([
      ['15', true],
      ['60', false],
    ]);
  });

  it('(AC-T44-6) (TC-11) today counting fills its bar and adds one day; above 60 the gauge is full and both ticks are gold', async () => {
    show({ listCheckinsBetween: between(history(23, true)), countCardsByState: () => Promise.resolve(cardCounts(75)) });
    expect(await screen.findByText('24')).toBeTruthy();
    const bars = Array.from(screen.getByRole('img', { name: /連續 24 天/ }).children);
    expect(bars[6]?.className).toContain('barOn');
    const meter = screen.getByRole('img', { name: /Mastered 75 個/ });
    expect(Array.from(meter.querySelectorAll('[data-tick]')).every((t) => t.className.includes('tickHit'))).toBe(true);
    const fill = meter.firstElementChild;
    expect(fill instanceof HTMLElement && fill.style.width).toBe('100%');
  });

  it('(AC-T44-8) (TC-12) while both reads are pending: skeletons, aria-busy, hidden text, no spinner and no 載入中 wording', () => {
    const never = () => new Promise<never>(() => undefined);
    show({ listCheckinsBetween: never, countCardsByState: never });
    const block = screen.getByRole('region', { name: '連續與 Mastered' });
    expect(block.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByText(STATS_TEXT.loadingHidden)).toBeTruthy();
    expect(screen.getByRole('heading', { name: '連續' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Mastered 語塊' })).toBeTruthy();
    expect(block.textContent).not.toContain('載入中');
    expect(block.querySelectorAll('[aria-hidden="true"]').length).toBe(4);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('(AC-T44-8) (TC-12) both reads failing online: one loaderr line with both sentences; the button goes back to skeletons and reads again', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    const listCheckinsBetween = vi.fn<ApiClient['listCheckinsBetween']>(() => Promise.resolve(err(dbFailed)));
    const countCardsByState = vi.fn<ApiClient['countCardsByState']>(() => Promise.resolve(err(dbFailed)));
    show({ listCheckinsBetween, countCardsByState });
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('連續天數和 Mastered 沒有載入');
    expect(status.textContent).toContain('今天的練習照常可以做。');
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: '連續' })).toBeNull();
    const retry = screen.getByRole('button', { name: RETRY });
    listCheckinsBetween.mockImplementation(() => new Promise<never>(() => undefined));
    countCardsByState.mockImplementation(() => new Promise<never>(() => undefined));
    fireEvent.click(retry);
    await settle();
    expect(screen.getByRole('region', { name: '連續與 Mastered' }).getAttribute('aria-busy')).toBe('true');
    expect(listCheckinsBetween).toHaveBeenCalledTimes(2);
    expect(countCardsByState).toHaveBeenCalledTimes(2);
  });

  it('(AC-T44-8) (TC-12) the other panels keep working: the stats failure does not touch anything outside the block', async () => {
    const { container } = render(
      <ApiProvider runtime={makeTestApiRuntime({ client: {} })}>
        <button type="button">時段面板</button>
        <StatsRail planDate={TODAY} />
      </ApiProvider>,
    );
    await screen.findByRole('status');
    expect(container.querySelector('button')?.textContent).toBe('時段面板');
  });

  it('(AC-T44-3) (TC-13) 70 counting days are read in two 60-day segments and give a streak of 70', async () => {
    const listCheckinsBetween = vi.fn<ApiClient['listCheckinsBetween']>(between(history(70)));
    show({ listCheckinsBetween, countCardsByState: () => Promise.resolve(cardCounts(0)) });
    expect(await screen.findByText('70')).toBeTruthy();
    expect(listCheckinsBetween.mock.calls).toEqual([
      [dateBack(59), TODAY],
      [dateBack(119), dateBack(60)],
    ]);
  });

  it('(AC-T44-3) (TC-13) when the first segment already breaks, only one segment is read', async () => {
    const listCheckinsBetween = vi.fn<ApiClient['listCheckinsBetween']>(between(history(5)));
    show({ listCheckinsBetween, countCardsByState: () => Promise.resolve(cardCounts(0)) });
    expect(await screen.findByText('5')).toBeTruthy();
    expect(listCheckinsBetween).toHaveBeenCalledTimes(1);
  });

  it('(AC-T44-16) (TC-28) only Mastered fails: that cell has its own loaderr, the streak stays, and retry reads only the card count', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    const listCheckinsBetween = vi.fn<ApiClient['listCheckinsBetween']>(between(history(23)));
    const countCardsByState = vi.fn<ApiClient['countCardsByState']>(() => Promise.resolve(err(dbFailed)));
    show({ listCheckinsBetween, countCardsByState });
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain(STATS_TEXT.masteredFailedTitle);
    expect(status.textContent).not.toContain(STATS_TEXT.onlineNote);
    expect(screen.getByText('23')).toBeTruthy();
    countCardsByState.mockImplementation(() => Promise.resolve(cardCounts(48)));
    fireEvent.click(screen.getByRole('button', { name: RETRY }));
    expect(await screen.findByText('48')).toBeTruthy();
    expect(countCardsByState).toHaveBeenCalledTimes(2);
    expect(listCheckinsBetween).toHaveBeenCalledTimes(1);
  });

  it('(AC-T44-16) (TC-28) only the streak fails: its cell has its own loaderr, Mastered stays, and retry reads only the check-ins', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    const listCheckinsBetween = vi.fn<ApiClient['listCheckinsBetween']>(() => Promise.resolve(err(dbFailed)));
    const countCardsByState = vi.fn<ApiClient['countCardsByState']>(() => Promise.resolve(cardCounts(48)));
    show({ listCheckinsBetween, countCardsByState });
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain(STATS_TEXT.streakFailedTitle);
    expect(screen.getByText('48')).toBeTruthy();
    listCheckinsBetween.mockImplementation(between(history(23)));
    fireEvent.click(screen.getByRole('button', { name: RETRY }));
    expect(await screen.findByText('23')).toBeTruthy();
    expect(listCheckinsBetween).toHaveBeenCalledTimes(2);
    expect(countCardsByState).toHaveBeenCalledTimes(1);
  });

  it('(AC-T44-16) (TC-28) offline: the second sentence asks to retry after reconnecting and never claims practice works as usual', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    show({ listCheckinsBetween: () => Promise.resolve(err(dbFailed)), countCardsByState: () => Promise.resolve(err(dbFailed)) });
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('連上網路後再按「重新載入」。');
    expect(status.textContent).not.toContain('今天的練習照常可以做。');
    expect(STATS_TEXT.offlineNote).toBe('連上網路後再按「重新載入」。');
  });

  it('(AC-T44-16) (TC-28) the failure line switches its second sentence live when the network drops and returns, without pressing reload', async () => {
    const onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    show({ listCheckinsBetween: () => Promise.resolve(err(dbFailed)), countCardsByState: () => Promise.resolve(err(dbFailed)) });
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain(STATS_TEXT.onlineNote);
    onLine.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status').textContent).toContain(STATS_TEXT.offlineNote);
    expect(screen.getByRole('status').textContent).not.toContain(STATS_TEXT.onlineNote);
    onLine.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.getByRole('status').textContent).toContain(STATS_TEXT.onlineNote);
  });
});
