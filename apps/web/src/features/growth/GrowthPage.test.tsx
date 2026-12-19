// @vitest-environment jsdom
import { err, ok, PlanDateSchema } from '@english-coach/contracts';
import type { WeeklyMetric } from '@english-coach/contracts';
import { addDays } from '@english-coach/domain';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import '../../../test/setup'; // afterEach(cleanup) 與 matchMedia stub
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { GrowthPage } from './GrowthPage';

const MONDAY = PlanDateSchema.parse('2026-11-23');

/** 12 週，最後一週是 11/23；第 3、7 週沒有首答也沒有無稿重答。 */
const ROWS: readonly WeeklyMetric[] = Array.from({ length: 12 }, (_, i) => {
  const start = addDays(MONDAY, -7 * (11 - i));
  const empty = i === 2 || i === 6;
  return {
    weekStart: start.ok ? start.value : MONDAY,
    masteredNew: 4,
    masteredCumulative: (i + 1) * 4,
    firstAnswerCount: empty ? 0 : 4,
    pauseFillerPerMinute: empty ? null : 3.5,
    pauseFillerCountAvg: empty ? null : i === 11 ? 8.2 : 12,
    wpmAvg: empty ? null : 120,
    noScriptChunkTargets: empty ? 0 : i === 11 ? 16 : 8,
    noScriptChunkSpoken: empty ? 0 : i === 11 ? 10 : 4,
    noScriptChunkSpokenRate: empty ? null : i === 11 ? 0.625 : 0.5,
  };
});

function show(client: Partial<ApiClient>) {
  return render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/records/growth']}>
        <GrowthPage />
      </MemoryRouter>
    </ApiProvider>,
  );
}
const withRows = (rows: readonly WeeklyMetric[] = ROWS): Partial<ApiClient> => ({ listWeeklyMetrics: () => Promise.resolve(ok(rows)) });

/** 電腦寬度：只有 `(min-width: 900px)` 成立。 */
function stubDesktop(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      media: query,
      matches: query === '(min-width: 900px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

const charts = async () => (await screen.findAllByRole('img')).filter((el) => el.tagName.toLowerCase() === 'svg');
const pointsOf = (svg: Element) => [...svg.querySelectorAll('circle[data-point]')];

afterEach(() => {
  cleanup();
});

describe('growth page: charts', () => {
  it('(AC-T45-2) (TC-2) draws three charts from masteredCumulative, pauseFillerCountAvg and the spoken rate, with 12 week labels and the last point bigger', async () => {
    show(withRows());
    const [mastered, pause, rate] = await charts();
    expect(await charts()).toHaveLength(3);
    expect(mastered?.getAttribute('data-chart')).toBe('growth-mastered');
    expect(pointsOf(mastered as Element)).toHaveLength(12);
    const last = pointsOf(mastered as Element)[11];
    expect(last?.getAttribute('data-last')).toBe('true');
    expect(Number(last?.getAttribute('r'))).toBeGreaterThan(Number(pointsOf(mastered as Element)[0]?.getAttribute('r')));
    // 沒有首答的 2 週不畫點
    expect(pointsOf(pause as Element)).toHaveLength(10);
    expect(pointsOf(rate as Element)).toHaveLength(10);
    // 講出率畫的是百分比：0.625 → 62.5% 對到 100% 刻度的 62.5%
    const rateLast = pointsOf(rate as Element)[9];
    expect(rateLast?.getAttribute('data-last')).toBe('true');
    const week = (mastered as Element).querySelectorAll('text[data-week]');
    expect(week.length).toBe(4 + 1); // 手機：每 3 週一個加最後一週
    expect([...week].some((t) => t.textContent === '11/23')).toBe(true);
  });

  it('(AC-T45-2) (TC-2) each card shows this week’s number at the top right and a one-line definition', async () => {
    show(withRows());
    await charts();
    const mastered = screen.getByRole('region', { name: 'Mastered 語塊（累積）' });
    expect(within(mastered).getByText('48 個')).toBeTruthy();
    expect(within(mastered).getByText(/已經記牢（Mastered）的語塊累計個數/)).toBeTruthy();
    const pause = screen.getByRole('region', { name: '晚上首答：停頓＋贅詞' });
    expect(within(pause).getByText('8.2 次')).toBeTruthy();
    expect(within(pause).getByText('每次首答的停頓（超過 2 秒）加贅詞次數，取當週平均；越低越好。')).toBeTruthy();
    const rate = screen.getByRole('region', { name: '無稿重答：目標語塊講出率' });
    expect(within(rate).getAllByText('62%').length).toBeGreaterThan(0); // 本週 10／16 = 62.5%，不進位
    expect(rate.querySelector('strong')?.textContent).toBe('62%');
  });

  it('(AC-T45-3) (TC-3) Mastered has dashed lines at 15 and 60, the spoken rate at 60%, the pause chart none', async () => {
    show(withRows());
    const [mastered, pause, rate] = await charts();
    const refs = (svg: Element | undefined) => [...(svg?.querySelectorAll('[data-reference]') ?? [])].map((g) => g.getAttribute('data-reference'));
    expect(refs(mastered)).toEqual(['15', '60']);
    expect(refs(rate)).toEqual(['60']);
    expect(refs(pause)).toEqual([]);
    expect([...(mastered?.querySelectorAll('[data-reference] text') ?? [])].map((t) => t.textContent)).toEqual(['15', '60']);
    expect(rate?.querySelector('[data-reference] text')?.textContent).toBe('60%');
  });

  it('(AC-T45-3) (TC-3) the line breaks at a week without data and its table cells say —', async () => {
    const { container } = show(withRows());
    const [, pause] = await charts();
    expect((pause?.querySelector('path')?.getAttribute('d') ?? '').match(/M/g)).toHaveLength(3);
    const pauseCard = screen.getByRole('region', { name: '晚上首答：停頓＋贅詞' });
    const cells = [...pauseCard.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[0]?.textContent);
    expect(cells.filter((c) => c === '—')).toHaveLength(2);
    expect(cells[2]).toBe('—');
    expect(cells[6]).toBe('—');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(36);
  });

  it('(AC-T45-3) (TC-3) the tables add 當週新增 for Mastered and 每分鐘停頓＋贅詞 for the pause chart', async () => {
    show(withRows());
    await charts();
    const headersOf = (name: string) => [...screen.getByRole('region', { name }).querySelectorAll('thead th')].map((th) => th.textContent);
    expect(headersOf('Mastered 語塊（累積）')).toEqual(['週（週一）', '累積', '當週新增']);
    expect(headersOf('晚上首答：停頓＋贅詞')).toEqual(['週（週一）', '停頓＋贅詞（每次平均）', '每分鐘停頓＋贅詞']);
    expect(headersOf('無稿重答：目標語塊講出率')).toContain('講出率');
  });

  it('(AC-T45-4) (TC-4) every chart is role img with a one-sentence aria-label holding the first week and this week', async () => {
    show(withRows());
    const [mastered, pause, rate] = await charts();
    expect(mastered?.getAttribute('aria-label')).toBe('近 12 週 Mastered 累積：從 4 到 48；第 4 週目標 15、第 12 週目標 60');
    expect(pause?.getAttribute('aria-label')).toBe('近 12 週首答停頓＋贅詞（每次平均，越低越好）：第一週 12 次，本週 8.2 次');
    expect(rate?.getAttribute('aria-label')).toContain('第一週 50%，本週 62%');
  });

  it('(AC-T45-4) (TC-4) 看每週數字 is a <details> whose table has column headers and a row header per week', async () => {
    const { container } = show(withRows());
    await charts();
    const details = container.querySelectorAll('details');
    expect(details).toHaveLength(3);
    for (const d of details) {
      expect(d.querySelector('summary')?.textContent).toBe('看每週數字');
      fireEvent.click(d.querySelector('summary') as Element);
      expect(d.querySelectorAll('thead th[scope="col"]').length).toBeGreaterThanOrEqual(3);
      expect(d.querySelectorAll('tbody th[scope="row"]')).toHaveLength(12);
    }
  });

  it('(AC-T45-9) (TC-9) on a wide screen Mastered gets the full-width viewBox, the other two the half one, and every week is labelled', async () => {
    stubDesktop();
    show(withRows());
    const [mastered, pause, rate] = await charts();
    expect(mastered?.getAttribute('viewBox')).toBe('0 0 720 240');
    expect(pause?.getAttribute('viewBox')).toBe('0 0 360 220');
    expect(rate?.getAttribute('viewBox')).toBe('0 0 360 220');
    expect(mastered?.querySelectorAll('text[data-week]')).toHaveLength(12);
  });

  it('(AC-T45-2) (TC-2) on a wide screen the half charts label every second week counted back from the last, six labels', async () => {
    stubDesktop();
    show(withRows());
    const [, pause, rate] = await charts();
    for (const svg of [pause, rate]) {
      const weeks = [...(svg?.querySelectorAll('text[data-week]') ?? [])].map((t) => t.getAttribute('data-week'));
      expect(weeks).toEqual([1, 3, 5, 7, 9, 11].map((i) => ROWS[i]?.weekStart));
      expect(weeks).toHaveLength(6);
      expect(weeks.at(-1)).toBe(ROWS[11]?.weekStart);
    }
  });

  it('(AC-T45-9) (TC-9) on a phone every chart uses the same narrow viewBox, stacked in one column', async () => {
    show(withRows());
    const all = await charts();
    expect(all.map((svg) => svg.getAttribute('viewBox'))).toEqual(['0 0 280 200', '0 0 280 200', '0 0 280 200']);
  });

  it('(AC-T45-1) (TC-1) a read error shows a retry that reads again; fewer than 12 weeks are drawn as they are', async () => {
    let calls = 0;
    show({
      listWeeklyMetrics: () => {
        calls += 1;
        return Promise.resolve(calls === 1 ? err({ kind: 'db_failed', message: 'down' }) : ok(ROWS.slice(-5)));
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: '↻ 重新載入' }));
    const [mastered] = await charts();
    await waitFor(() => {
      expect(pointsOf(mastered as Element)).toHaveLength(5);
    });
    expect(calls).toBe(2);
  });
});
