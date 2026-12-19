// @vitest-environment jsdom
import { AnswerIdSchema, err, ok, PlanDateSchema } from '@english-coach/contracts';
import type { PlanDate } from '@english-coach/contracts';
import { addDays } from '@english-coach/domain';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup'; // afterEach(cleanup) 與 matchMedia stub
import { ApiProvider } from '../../api';
import type { ApiClient, PracticeLogDay, PracticeLogRow } from '../../api/client';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { dayTitle, rowNumber, rowSummary } from './log-format';
import { PracticeLogPage } from './PracticeLogPage';

const TODAY = PlanDateSchema.parse('2026-12-08');
const NOV_26 = PlanDateSchema.parse('2026-11-26');
const FIRST_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-0000000045a1');
const RETELL_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-0000000045a2');

const back = (n: number): PlanDate => {
  const r = addDays(TODAY, -n);
  if (!r.ok) throw new Error('date out of range');
  return r.value;
};

/** growth.md「假資料」那一組（11/26）。 */
const NOV_26_ROWS: readonly PracticeLogRow[] = [
  { slot: 'morning', step: 'reading', status: 'completed', summary: { category: 'ai' } },
  { slot: 'morning', step: 'shadowing', status: 'completed', summary: { accuracy: 0.86, speedRatio: 0.92 } },
  { slot: 'noon', step: 'cards', status: 'completed', summary: { cardCount: 25, minutes: 12 } },
  {
    slot: 'evening',
    step: 'first_answer',
    status: 'completed',
    summary: { answerId: FIRST_ID, question: 'Describe a disagreement with a process engineer and how you resolved it.', pauseFillerCount: 9, textOnly: false },
  },
  { slot: 'evening', step: 'no_script', status: 'completed', summary: { answerId: RETELL_ID, spoken: 2, targets: 3, textOnly: true } },
];

const simpleDay = (offset: number): PracticeLogDay => ({
  planDate: back(offset),
  rows: [{ slot: 'noon', step: 'cards', status: 'completed', summary: { cardCount: 10, minutes: null } }],
});

/** 今天往回 70 天（offset 0～69）；11/26 那天換成 growth.md 的那一組。 */
const SEVENTY: readonly PracticeLogDay[] = Array.from({ length: 70 }, (_, i) => (back(i) === NOV_26 ? { planDate: NOV_26, rows: NOV_26_ROWS } : simpleDay(i)));

function Probe() {
  return <span data-testid="path">{useLocation().pathname}</span>;
}

function setup(days: readonly PracticeLogDay[], over: Partial<ApiClient> = {}) {
  const calls: [PlanDate, PlanDate][] = [];
  const first = days.at(-1)?.planDate ?? null;
  const client: Partial<ApiClient> = {
    listPracticeLog: (from, to) => {
      calls.push([from, to]);
      return Promise.resolve(ok(days.filter((d) => d.planDate >= from && d.planDate <= to)));
    },
    firstCheckinDate: () => Promise.resolve(ok(first)),
    ...over,
  };
  render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/records/log']}>
        <PracticeLogPage />
        <Probe />
      </MemoryRouter>
    </ApiProvider>,
  );
  return calls;
}

const dayCards = () => screen.queryAllByRole('region').filter((el) => /^\d+\/\d+（.）$/.test(el.getAttribute('aria-label') ?? el.querySelector('h2')?.textContent ?? ''));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-08T10:00:00+08:00'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('practice log: formatting', () => {
  it('(AC-T45-5) (TC-5) the day title is month/day with the weekday, like 11/26（四）', () => {
    expect(dayTitle(NOV_26)).toBe('11/26（四）');
    expect(dayTitle(PlanDateSchema.parse('2026-12-06'))).toBe('12/6（日）');
  });

  it('(AC-T45-5) (TC-5) each step writes its summary and number from its own source, and says nothing for missing fields', () => {
    const [reading, shadowing, cards, first, retell] = NOV_26_ROWS;
    expect([reading, shadowing, cards, first, retell].map((r) => (r === undefined ? null : rowSummary(r)))).toEqual([
      '類別：AI',
      '平均正確率 86%・語速 92%',
      '複習 25 張字卡',
      'Describe a disagreement with a process engineer and how you resolved it.',
      '講出 2／3 個目標語塊',
    ]);
    expect([reading, shadowing, cards, first, retell].map((r) => (r === undefined ? null : rowNumber(r)))).toEqual([null, null, '12 分鐘', '停頓＋贅詞 9', '+20']);
    const empty: PracticeLogRow = { slot: 'morning', step: 'shadowing', status: 'completed', summary: { accuracy: null, speedRatio: 0.9 } };
    expect(rowSummary(empty)).toBe('語速 90%');
    expect(rowSummary({ slot: 'noon', step: 'cards', status: 'completed', summary: { cardCount: null, minutes: null } })).toBeNull();
  });
});

describe('practice log: list', () => {
  it('(AC-T45-5) (TC-5) groups by day, newest first, and writes the 11/26 rows from growth.md', async () => {
    setup(SEVENTY);
    const card = await screen.findByRole('region', { name: '11/26（四）' });
    const dates = (await screen.findAllByRole('heading', { level: 2 })).map((h) => h.textContent);
    expect(dates[0]).toBe('12/8（二）');
    expect(dates.indexOf('11/26（四）')).toBeGreaterThan(dates.indexOf('11/27（五）'));
    expect(within(card).getByText('停頓＋贅詞 9')).toBeTruthy();
    expect(within(card).getByText('講出 2／3 個目標語塊')).toBeTruthy();
    expect(within(card).getByText('+20')).toBeTruthy();
    expect(within(card).getByText('平均正確率 86%・語速 92%')).toBeTruthy();
    expect(within(card).getByText('類別：AI')).toBeTruthy();
    expect(within(card).getByText('複習 25 張字卡')).toBeTruthy();
  });

  it('(AC-T45-5) (TC-5) a skipped step shows 已跳過，不算完成 instead of its summary, and a recording that is gone has the 只剩文字 tag', async () => {
    const skipped: PracticeLogDay = {
      planDate: NOV_26,
      rows: [
        { slot: 'morning', step: 'shadowing', status: 'skipped', summary: { accuracy: 0.86, speedRatio: 0.92 } },
        NOV_26_ROWS[4] as PracticeLogRow,
      ],
    };
    setup([skipped]);
    const card = await screen.findByRole('region', { name: '11/26（四）' });
    const skippedText = within(card).getByText('已跳過，不算完成');
    expect(skippedText).toBeTruthy();
    expect(within(card).queryByText(/平均正確率/)).toBeNull();
    expect(within(card).getByText('早上・跟讀闖關')).toBeTruthy();
    expect(within(card).getAllByText('只剩文字')).toHaveLength(1);
    expect(within(card).getByText('晚上・無稿重答').textContent).toContain('只剩文字');
  });

  it('(AC-T45-6) (TC-6) loads 30 days first, then 30 more per press, and the button is gone once the oldest record is on screen', async () => {
    const calls = setup(SEVENTY);
    await screen.findByRole('region', { name: '11/26（四）' });
    expect(calls).toEqual([[back(29), TODAY]]);
    expect(dayCards()).toHaveLength(30);
    fireEvent.click(screen.getByRole('button', { name: '載入更早的紀錄' }));
    await waitFor(() => {
      expect(dayCards()).toHaveLength(60);
    });
    expect(calls[1]).toEqual([back(59), back(30)]);
    fireEvent.click(screen.getByRole('button', { name: '載入更早的紀錄' }));
    await waitFor(() => {
      expect(dayCards()).toHaveLength(70);
    });
    expect(calls[2]).toEqual([back(89), back(60)]);
    expect(screen.queryByRole('button', { name: '載入更早的紀錄' })).toBeNull();
  });

  it('(AC-T45-6) (TC-6) with fewer than 30 days of history there is no button at all; a failed earlier load keeps the list and says so', async () => {
    setup(SEVENTY.slice(0, 10));
    await screen.findByRole('region', { name: '12/8（二）' });
    expect(screen.queryByRole('button', { name: '載入更早的紀錄' })).toBeNull();
    cleanup();
    let calls = 0;
    setup(SEVENTY, {
      listPracticeLog: (from, to) => {
        calls += 1;
        return Promise.resolve(calls === 1 ? ok(SEVENTY.filter((d) => d.planDate >= from && d.planDate <= to)) : err({ kind: 'db_failed', message: 'down' }));
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: '載入更早的紀錄' }));
    expect(await screen.findByText('更早的紀錄讀不到，請再試一次。')).toBeTruthy();
    expect(dayCards()).toHaveLength(30);
    expect(screen.getByRole('button', { name: '載入更早的紀錄' })).toBeTruthy();
  });

  it('(AC-T45-7) (TC-7) the two evening rows open the single page; the noon, news and shadowing rows have no link and no arrow', async () => {
    setup(SEVENTY);
    const card = await screen.findByRole('region', { name: '11/26（四）' });
    const links = within(card).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([`/records/log/${FIRST_ID}`, `/records/log/${RETELL_ID}`]);
    const noon = within(card).getByText('複習 25 張字卡').closest('li');
    expect(noon?.querySelector('a')).toBeNull();
    expect(noon?.textContent).not.toContain('›');
    for (const text of ['類別：AI', '平均正確率 86%・語速 92%']) {
      expect(within(card).getByText(text).closest('li')?.querySelector('a')).toBeNull();
    }
    fireEvent.click(links[0] as Element);
    expect(screen.getByTestId('path').textContent).toBe(`/records/log/${FIRST_ID}`);
  });

  it('(AC-T45-7) (TC-7) an evening row without an answer (skipped before it started) cannot be opened', async () => {
    const noAnswer: PracticeLogDay = {
      planDate: NOV_26,
      rows: [{ slot: 'evening', step: 'first_answer', status: 'skipped', summary: { answerId: null, question: null, pauseFillerCount: null, textOnly: false } }],
    };
    setup([noAnswer]);
    const card = await screen.findByRole('region', { name: '11/26（四）' });
    expect(within(card).queryAllByRole('link')).toHaveLength(0);
    expect(within(card).getByText('已跳過，不算完成')).toBeTruthy();
  });

  it('(AC-T45-5) (TC-5) the sub navigation links the three pages and marks the log current; the side note explains the 90 days', async () => {
    setup(SEVENTY.slice(0, 3));
    await screen.findByRole('region', { name: '12/8（二）' });
    const nav = screen.getByRole('navigation', { name: '紀錄' });
    expect(within(nav).getByRole('link', { name: '練習紀錄' }).getAttribute('aria-current')).toBe('page');
    expect(within(nav).getByRole('link', { name: '成長曲線' }).getAttribute('href')).toBe('/records/growth');
    expect(within(nav).getByRole('link', { name: '儀表板' }).getAttribute('href')).toBe('/records');
    expect(screen.getByText('每次練習都能查題目、逐字稿、診斷、分數和錄音。錄音保存 90 天，之後只剩文字。')).toBeTruthy();
  });

  it('(AC-T45-5) (TC-5) a failed first load shows a retry that reads again', async () => {
    let calls = 0;
    setup(SEVENTY.slice(0, 3), {
      listPracticeLog: (from, to) => {
        calls += 1;
        return Promise.resolve(calls === 1 ? err({ kind: 'db_failed', message: 'down' }) : ok(SEVENTY.filter((d) => d.planDate >= from && d.planDate <= to)));
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: '↻ 重新載入' }));
    expect(await screen.findByRole('region', { name: '12/8（二）' })).toBeTruthy();
  });
});
