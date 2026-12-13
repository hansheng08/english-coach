// @vitest-environment jsdom
import { err, ok, NtdSchema, PlanDateSchema, SettingsSchema, SlotStartSchema, SLOT_OPEN_STEP, SLOT_STEPS, SLOTS } from '@english-coach/contracts';
import type { AppError, CardState, CheckinRecord, CheckinStatus, PlanDate, Result, SettingsResponse, Slot } from '@english-coach/contracts';
import { addDays } from '@english-coach/domain';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup'; // afterEach(cleanup) 與 matchMedia stub
import { App } from '../../App';
import appSource from '../../App.tsx?raw';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { createMockApi } from '../../api/mock';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { RecordsPage } from './RecordsPage';

const TODAY = PlanDateSchema.parse('2026-12-08');
const RETRY = '↻ 重新載入';
const dbFailed: AppError = { kind: 'db_failed', message: 'down' };

const d = (s: string): PlanDate => PlanDateSchema.parse(s);
const dateBack = (n: number): PlanDate => {
  const r = addDays(TODAY, -n);
  if (!r.ok) throw new Error('date out of range');
  return r.value;
};
const rec = (date: PlanDate, slot: Slot, step: string, status: CheckinStatus): CheckinRecord => ({
  planDate: date,
  slot,
  step,
  status,
  recordedAt: `${date}T08:00:00+08:00`,
});
const opened = (date: PlanDate, slot: Slot): CheckinRecord => rec(date, slot, SLOT_OPEN_STEP, 'opened');
/** 一段完整做完：打開加每一步完成。 */
const doneSlot = (date: PlanDate, slot: Slot): CheckinRecord[] => [opened(date, slot), ...SLOT_STEPS[slot].map((step) => rec(date, slot, step, 'completed'))];
const doneDay = (date: PlanDate): CheckinRecord[] => SLOTS.flatMap((slot) => doneSlot(date, slot));
const between =
  (all: readonly CheckinRecord[]): ApiClient['listCheckinsBetween'] =>
  (from, to) =>
    Promise.resolve(ok<readonly CheckinRecord[]>(all.filter((e) => e.planDate >= from && e.planDate <= to)));
const counts = (m: Readonly<Record<CardState, number>>): ApiClient['countCardsByState'] => () => Promise.resolve(ok(m));
const CARDS = { collected: 12, learning: 8, reviewing: 5, mastered: 48 } as const;
const noonCounts =
  (entries: readonly (readonly [string, number])[]): ApiClient['noonCardCounts'] =>
  (from, to) =>
    Promise.resolve(ok(new Map(entries.map(([date, n]) => [d(date), n] as const).filter(([date]) => date >= from && date <= to))));
const settings = (evening: string): Result<SettingsResponse, AppError> =>
  ok({
    settings: SettingsSchema.parse({}),
    slotStart: SlotStartSchema.parse({ evening }),
    paidUsageThisMonthNtd: NtdSchema.parse(0),
  });

/** 今天 12/8，第一天 12/1，12/7 全做完；12/6 早、中做完、晚上沒進入（最近一次沒全部完成）。 */
const SAMPLE_EVENTS = [...doneDay(d('2026-12-07')), ...doneSlot(d('2026-12-06'), 'morning'), ...doneSlot(d('2026-12-06'), 'noon')];

function client(over: Partial<ApiClient> = {}): Partial<ApiClient> {
  return {
    firstCheckinDate: () => Promise.resolve(ok<PlanDate | null>(d('2026-12-01'))),
    listCheckinsBetween: between(SAMPLE_EVENTS),
    countCardsByState: counts(CARDS),
    noonCardCounts: noonCounts([['2026-12-06', 25]]),
    getSettings: () => Promise.resolve(settings('20:00')),
    ...over,
  };
}

function Probe() {
  return <span data-testid="path">{useLocation().pathname}</span>;
}

function show(over: Partial<ApiClient> = {}) {
  render(
    <ApiProvider runtime={makeTestApiRuntime({ client: client(over) })}>
      <MemoryRouter initialEntries={['/records']}>
        <RecordsPage />
        <Probe />
      </MemoryRouter>
    </ApiProvider>,
  );
}

const never = () => new Promise<never>(() => undefined);
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
const region = (name: string) => screen.getByRole('region', { name });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-08T10:00:00+08:00'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('route', () => {
  it('(AC-T44-9) (TC-15) App.tsx registers /records inside RequireSession and no deeper records paths', () => {
    expect(appSource).toMatch(/path="\/records"\s+element=\{\s*<RequireSession>\s*<RecordsPage \/>\s*<\/RequireSession>\s*\}/);
    expect(appSource).not.toMatch(/path="\/records\//);
  });

  it('(AC-T44-9) (TC-15) /records opens the dashboard and /records/growth goes back to /', async () => {
    const first = render(
      <ApiProvider runtime={createMockApi('')}>
        <MemoryRouter initialEntries={['/records']}>
          <App />
        </MemoryRouter>
      </ApiProvider>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: '學習紀錄' })).toBeTruthy();
    first.unmount();
    render(
      <ApiProvider runtime={createMockApi('')}>
        <MemoryRouter initialEntries={['/records/growth']}>
          <App />
        </MemoryRouter>
      </ApiProvider>,
    );
    expect(await screen.findByRole('button', { name: '帳號與外觀' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '學習紀錄' })).toBeNull();
  });
});

describe('dashboard cards', () => {
  it('(AC-T44-10) (TC-16) shows the four state counts with the total, a 23 day streak with its sentence and the M2 gauge', async () => {
    const history = Array.from({ length: 23 }, (_, i) => SLOTS.map((slot) => opened(dateBack(i + 1), slot))).flat();
    show({ listCheckinsBetween: between(history), firstCheckinDate: () => Promise.resolve(ok<PlanDate | null>(dateBack(23))) });
    expect(await within(region('連續')).findByText('23')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '學習紀錄' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: '紀錄' })).toBeTruthy();
    expect(screen.getByText('三段都在時段內進入第一步，就算一天')).toBeTruthy();
    const states = region('字卡狀態');
    expect(within(states).getByText('共 73 張')).toBeTruthy();
    const cells = within(states).getAllByRole('listitem').map((li) => li.textContent);
    expect(cells).toEqual(['Collected12', 'Learning8', 'Reviewing5', 'Mastered48']);
    const meter = screen.getByRole('img', { name: /Mastered 48 個/ });
    expect(meter.getAttribute('aria-label')).toContain('15 個（第 4 週）已達成');
    expect(meter.getAttribute('aria-label')).toContain('60 個（第 12 週）還沒到');
    const ticks = Array.from(meter.querySelectorAll('[data-tick]')).map((t) => [t.getAttribute('data-tick'), t.className.includes('tickHit')]);
    expect(ticks).toEqual([
      ['15', true],
      ['60', false],
    ]);
    expect(screen.getByRole('main').getAttribute('aria-busy')).toBe('false');
  });
});

describe('calendar', () => {
  it('(AC-T44-12) (TC-18) the table has Monday first column headers, hidden spoken text per cell and no link or button inside', async () => {
    show();
    const table = await screen.findByRole('table');
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['一', '二', '三', '四', '五', '六', '日']);
    expect(within(table).queryAllByRole('link')).toHaveLength(0);
    expect(within(table).queryAllByRole('button')).toHaveLength(0);
    expect(within(table).getByText('12/7：早上完成；中午完成；晚上完成')).toBeTruthy();
    expect(within(table).getByText('12/6：早上完成；中午完成；晚上沒有進入')).toBeTruthy();
    expect(within(table).getByText('今天 12/8：早上沒有進入；中午沒有進入；晚上沒有進入')).toBeTruthy();
    expect(within(table).getByText('12/9')).toBeTruthy();
    const today = within(table).getByText(/^今天 12\/8/).closest('td');
    expect(today?.className).toContain('cellToday');
    expect(table.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
    expect(within(region('2026 年 12 月')).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '這段全部完成',
      '有進入，沒全部完成（含跳過）',
      '沒有進入',
      '今天',
    ]);
  });

  it('(AC-T44-12) (TC-18) an entered slot reads 有跳過 when a step was skipped, and 沒答完 for noon', async () => {
    const events = [
      ...doneSlot(d('2026-12-07'), 'morning'),
      opened(d('2026-12-07'), 'noon'),
      opened(d('2026-12-07'), 'evening'),
      rec(d('2026-12-07'), 'evening', 'first_answer', 'skipped'),
    ];
    show({ listCheckinsBetween: between(events) });
    const table = await screen.findByRole('table');
    expect(within(table).getByText('12/7：早上完成；中午有進入，沒答完；晚上有進入，有跳過')).toBeTruthy();
  });

  it('(AC-T44-14) (TC-23) a noon with 0 cards that was opened and completed counts as done in the calendar and the detail', async () => {
    const events = [...doneDay(d('2026-12-07')), ...doneSlot(d('2026-12-06'), 'morning'), ...doneSlot(d('2026-12-06'), 'noon')];
    show({ listCheckinsBetween: between(events), noonCardCounts: noonCounts([['2026-12-06', 0]]) });
    const table = await screen.findByRole('table');
    expect(within(table).getByText('12/6：早上完成；中午完成（今天只有 0 張）；晚上沒有進入')).toBeTruthy();
    const detail = region('當天明細');
    expect(await within(detail).findByText('字卡複習 0／0 張答完・今天只有 0 張')).toBeTruthy();
  });
});

describe('month navigation', () => {
  it('(AC-T44-13) (TC-20) going back twice reads each month once and stops at the first month; December cannot go forward', async () => {
    const listCheckinsBetween = vi.fn(between([]));
    show({ listCheckinsBetween, firstCheckinDate: () => Promise.resolve(ok<PlanDate | null>(d('2026-10-20'))) });
    await screen.findByRole('table');
    const prev = () => screen.getByRole('button', { name: /^上個月/ });
    const next = () => screen.getByRole('button', { name: /^下個月/ });
    expect(next().hasAttribute('disabled')).toBe(true);
    expect(prev().getAttribute('aria-label')).toBe('上個月（2026 年 11 月）');
    fireEvent.click(prev());
    expect(await screen.findByRole('heading', { name: '2026 年 11 月' })).toBeTruthy();
    await screen.findByRole('table');
    fireEvent.click(prev());
    expect(await screen.findByRole('heading', { name: '2026 年 10 月' })).toBeTruthy();
    await screen.findByRole('table');
    expect(prev().hasAttribute('disabled')).toBe(true);
    expect(next().hasAttribute('disabled')).toBe(false);
    const ranges = listCheckinsBetween.mock.calls.map(([from, to]) => `${from}..${to}`);
    expect(ranges.filter((r) => r === '2026-11-01..2026-11-30')).toHaveLength(1);
    expect(ranges.filter((r) => r === '2026-10-01..2026-10-31')).toHaveLength(1);
  });

  it('(AC-T44-13) (TC-21) with no history only this month exists and both buttons are disabled', async () => {
    show({ firstCheckinDate: () => Promise.resolve(ok<PlanDate | null>(null)), listCheckinsBetween: between([]) });
    await screen.findByRole('table');
    expect(screen.getByRole('button', { name: /^上個月/ }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: /^下個月/ }).hasAttribute('disabled')).toBe(true);
  });
});

describe('day detail', () => {
  it('(AC-T44-14) (TC-22) today gets the evening start sentence and the latest unfinished day shows its noon card count', async () => {
    show();
    expect(await screen.findByText('20:00 開始，23:59 前打開第一步就不中斷')).toBeTruthy();
    const detail = region('當天明細');
    expect(within(detail).getByRole('article', { name: /^今天 12\/8/ })).toBeTruthy();
    const other = within(detail).getByRole('article', { name: /^12\/6/ });
    expect(within(other).getByText('字卡複習 25／25 張答完')).toBeTruthy();
    expect(within(other).getByText('完成：讀新聞並跟唸 5 句、跟讀闖關 5 句')).toBeTruthy();
    expect(within(other).getByText('沒有進入')).toBeTruthy();
  });

  it('(AC-T44-14) (TC-22) no second card when every day since the first day is done', async () => {
    show({ listCheckinsBetween: between(doneDay(d('2026-12-07'))), firstCheckinDate: () => Promise.resolve(ok<PlanDate | null>(d('2026-12-07'))) });
    await screen.findByRole('article', { name: /^今天/ });
    expect(within(region('當天明細')).getAllByRole('article')).toHaveLength(1);
  });
});

describe('loading and failures', () => {
  it('(AC-T44-17) (TC-29) while both reads are pending: skeletons, aria-busy, hidden text, month heading and buttons still there', () => {
    show({ listCheckinsBetween: never, countCardsByState: never, firstCheckinDate: never });
    const main = screen.getByRole('main');
    expect(main.getAttribute('aria-busy')).toBe('true');
    expect(within(main).getByText('正在載入學習紀錄。')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '2026 年 12 月' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^上個月/ })).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    const skeleton = screen.getByRole('table', { hidden: true });
    expect(skeleton.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(skeleton.querySelectorAll('tbody td')).toHaveLength(35);
    expect(screen.queryByText('48')).toBeNull();
  });

  it('(AC-T44-17) (TC-24) a failed check-in read shows the calendar error, a dash for the streak and a short detail; retry rereads only check-ins', async () => {
    let healthy = false;
    const listCheckinsBetween = vi.fn<ApiClient['listCheckinsBetween']>((from, to) =>
      healthy ? between(SAMPLE_EVENTS)(from, to) : Promise.resolve(err(dbFailed)),
    );
    const countCardsByState = vi.fn(counts(CARDS));
    show({ listCheckinsBetween, countCardsByState });
    const failure = await screen.findByRole('status', { name: '打卡日曆沒有載入' });
    expect(within(failure).getByText('連續天數和當天明細也要等它載入。')).toBeTruthy();
    const streak = region('連續');
    expect(within(streak).getByText('沒有載入')).toBeTruthy();
    expect(within(streak).getByText('和打卡日曆一起沒有載入')).toBeTruthy();
    const detail = region('當天明細');
    expect(within(detail).getByText('和打卡日曆一起沒有載入。')).toBeTruthy();
    expect(within(detail).queryByRole('article')).toBeNull();
    expect(within(region('Mastered 語塊')).getByText('48')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    healthy = true;
    fireEvent.click(within(failure).getByRole('button', { name: RETRY }));
    expect(await screen.findByRole('table')).toBeTruthy();
    expect(countCardsByState).toHaveBeenCalledTimes(1);
    expect(await within(region('當天明細')).findAllByRole('article')).toHaveLength(2);
  });

  it('(AC-T44-17) (TC-29) a failed card read marks Mastered and the four states, and its button rereads only the cards', async () => {
    let healthy = false;
    const countCardsByState = vi.fn<ApiClient['countCardsByState']>(() => (healthy ? counts(CARDS)() : Promise.resolve(err(dbFailed))));
    const listCheckinsBetween = vi.fn(between(SAMPLE_EVENTS));
    show({ countCardsByState, listCheckinsBetween });
    const failure = await screen.findByRole('status', { name: 'Mastered 和字卡狀態沒有載入' });
    expect(within(region('字卡狀態')).getByText(/和 Mastered 一起沒有載入/)).toBeTruthy();
    await screen.findByRole('table');
    const callsBefore = listCheckinsBetween.mock.calls.length;
    healthy = true;
    fireEvent.click(within(failure).getByRole('button', { name: RETRY }));
    expect(await screen.findByText('共 73 張')).toBeTruthy();
    expect(listCheckinsBetween.mock.calls.length).toBe(callsBefore);
  });

  it('(AC-T44-17) (TC-29) both sources failing shows both failures with two separate buttons', async () => {
    show({ countCardsByState: () => Promise.resolve(err(dbFailed)), listCheckinsBetween: () => Promise.resolve(err(dbFailed)) });
    await screen.findByRole('status', { name: '打卡日曆沒有載入' });
    expect(screen.getByRole('status', { name: 'Mastered 和字卡狀態沒有載入' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: RETRY })).toHaveLength(2);
  });

  it('(AC-T44-17) (TC-29) a failed month change swaps only the calendar for the month error and keeps the rest', async () => {
    const listCheckinsBetween = vi.fn<ApiClient['listCheckinsBetween']>((from, to) =>
      from === '2026-11-01' ? Promise.resolve(err(dbFailed)) : between(SAMPLE_EVENTS)(from, to),
    );
    show({ listCheckinsBetween, firstCheckinDate: () => Promise.resolve(ok<PlanDate | null>(d('2026-10-20'))) });
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: /^上個月/ }));
    expect(screen.getByRole('heading', { name: '2026 年 11 月' })).toBeTruthy();
    const failure = await screen.findByRole('status', { name: '這個月的打卡日曆沒有載入' });
    expect(within(failure).getByRole('button', { name: RETRY })).toBeTruthy();
    expect(screen.queryByRole('status', { name: '打卡日曆沒有載入' })).toBeNull();
    expect(within(region('Mastered 語塊')).getByText('48')).toBeTruthy();
    expect(within(region('當天明細')).getAllByRole('article').length).toBeGreaterThan(0);
    await settle();
  });
});

describe('sub navigation', () => {
  it('(AC-T44-18) (TC-30) the dashboard stays selected, the other two are disabled buttons with a lock and one shared sentence', async () => {
    show();
    await screen.findByRole('table');
    const nav = screen.getByRole('navigation', { name: '紀錄' });
    const current = within(nav).getByRole('link', { name: '儀表板' });
    expect(current.getAttribute('aria-current')).toBe('page');
    const growth = within(nav).getByRole('button', { name: '成長曲線' });
    const log = within(nav).getByRole('button', { name: '練習紀錄' });
    expect(within(nav).getAllByRole('link')).toHaveLength(1);
    for (const item of [growth, log]) {
      expect(item.getAttribute('aria-disabled')).toBe('true');
      expect(item.querySelector('svg')).not.toBeNull();
      fireEvent.click(item);
    }
    expect(screen.getByTestId('path').textContent).toBe('/records');
    const id = growth.getAttribute('aria-describedby');
    expect(id).not.toBeNull();
    expect(log.getAttribute('aria-describedby')).toBe(id);
    expect(document.getElementById(id ?? '')?.textContent).toBe('成長曲線和練習紀錄還沒開放。');
    const view = await screen.findByRole('button', { name: '看這天的練習紀錄' });
    expect(view.getAttribute('aria-disabled')).toBe('true');
    expect(view.getAttribute('aria-describedby')).toBe(id);
    fireEvent.click(view);
    expect(screen.getByTestId('path').textContent).toBe('/records');
    await waitFor(() => {
      expect(screen.getByRole('main').getAttribute('aria-busy')).toBe('false');
    });
  });
});
