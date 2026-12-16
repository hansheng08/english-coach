// @vitest-environment jsdom
import { ok } from '@english-coach/contracts';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { readFileSync } from 'node:fs';
import { checkin, completed, makePlan, noonReadyFrom, opened } from './test/builders';
import { renderHome } from './test/render';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = (hhmm: string): void => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`2026-11-29T${hhmm}:00+08:00`));
};

const skipped = (slot: 'morning' | 'noon' | 'evening', step: string) => checkin(slot, step, 'skipped');

const panel = (title: string): HTMLElement => {
  const section = screen.getByRole('heading', { name: title }).closest('section');
  if (section === null) throw new Error(`no section for ${title}`);
  return section;
};

const hero = (): HTMLElement => {
  const section = screen.getByRole('heading', { level: 2 }).closest('section');
  if (section === null) throw new Error('no focus card');
  return section;
};

const never = () => new Promise<never>(() => undefined);

describe('T-065 noon while the first check has not returned', () => {
  it('(AC-T65-1) (TC-1) the noon row is a wait dot with the meta, and still a link', async () => {
    at('08:00');
    await renderHome({ planToday: never, noonToday: never });
    const noon = panel('中午 12:30 開始');
    expect(within(noon).getByText('中午的字卡還在準備')).toBeTruthy();
    expect(noon.querySelectorAll('[data-state="wait"]')).toHaveLength(1);
    expect(within(noon).getByRole('link').getAttribute('href')).toBe('/noon');
  });

  it('(AC-T65-1) (TC-1) at noon the focus card says the noon cards are still being prepared', async () => {
    at('12:40');
    await renderHome({ planToday: never, noonToday: never });
    expect(screen.getByRole('heading', { name: '中午的字卡還在準備' })).toBeTruthy();
    expect(screen.queryByText('今天的素材還在準備')).toBeNull();
  });
});

describe('T-065 evening not finished', () => {
  const allSkipped = [skipped('evening', 'first_answer'), skipped('evening', 'rewrite_shadow'), skipped('evening', 'no_script')];

  it('(AC-T65-2) (AC-T65-4) (TC-2) (TC-6) all three skipped, never opened: 晚上還沒完成, two links and one disabled button, entry sentence, nothing sent', async () => {
    at('21:30');
    const r = await renderHome({ plans: [makePlan(12)], events: allSkipped });
    await screen.findByRole('heading', { name: '晚上還沒完成' });
    expect(screen.queryByText('晚上完成了')).toBeNull();
    expect(screen.queryByText('第 1 步：錄音回答')).toBeNull();
    const card = hero();
    expect(within(card).getByText('跳過的步驟不算完成，還可以再做。')).toBeTruthy();
    expect(within(card).getByText('要先開始錄音，今晚才算有進入。')).toBeTruthy();
    expect(within(card).queryByText('約 30 分鐘')).toBeNull();
    // AC-T39-6：開始錄音、看診斷是連結（說明句消失）；開始跟讀還沒開放。
    const links = within(card).getAllByRole('link');
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['開始錄音', '/evening'],
      ['看診斷', '/evening'],
    ]);
    const buttons = within(card).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['開始跟讀']);
    for (const b of buttons) {
      expect(b.getAttribute('aria-disabled')).toBe('true');
      const note = document.getElementById(b.getAttribute('aria-describedby') ?? '');
      expect(note?.textContent).toBe('跟讀改寫還沒開放。');
      fireEvent.click(b);
    }
    expect(screen.queryByText('晚上作答還沒開放。')).toBeNull();
    expect(screen.queryByText('診斷頁還沒開放。')).toBeNull();
    expect(r.checkin).not.toHaveBeenCalled();
    expect(within(panel('晚上 21:00 開始')).getByText('還沒開始')).toBeTruthy();
    expect(screen.queryByText('3／3 完成')).toBeNull();
  });

  it('(AC-T65-2) (AC-T65-3) (TC-2) first step done, others skipped, opened: a link and a disabled button, no entry sentence, rows struck through', async () => {
    at('21:30');
    await renderHome({ plans: [makePlan(12)], events: [opened('evening'), completed('evening', 'first_answer'), skipped('evening', 'rewrite_shadow'), skipped('evening', 'no_script')] });
    await screen.findByRole('heading', { name: '晚上還沒完成' });
    const card = hero();
    expect(within(card).getAllByRole('link').map((l) => l.textContent)).toEqual(['看診斷']);
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(['開始跟讀']);
    expect(within(card).queryByText('要先開始錄音，今晚才算有進入。')).toBeNull();
    const evening = panel('晚上 21:00 開始');
    expect(within(evening).getByText('1／3 完成')).toBeTruthy();
    expect(within(evening).getAllByText('已跳過，不算完成')).toHaveLength(2);
    expect(within(evening).queryByText('還沒開始')).toBeNull();
  });

  it('(AC-T65-2) (TC-4) all three completed keeps 晚上完成了; with morning and noon done too, 今天三段都完成了', async () => {
    at('21:30');
    const eveningDone = [opened('evening'), completed('evening', 'first_answer'), completed('evening', 'rewrite_shadow'), completed('evening', 'no_script')];
    await renderHome({ plans: [makePlan(12)], events: eveningDone });
    expect(await screen.findByText('晚上完成了')).toBeTruthy();
    cleanup();
    await renderHome({ plans: [makePlan(12)], events: [...eveningDone, completed('morning', 'reading'), completed('morning', 'shadowing'), completed('noon', 'cards')] });
    expect(await screen.findByText('今天三段都完成了')).toBeTruthy();
  });

  it('(AC-T65-2) (TC-4) a skipped step keeps 今天三段都完成了 away', async () => {
    at('21:30');
    await renderHome({
      plans: [makePlan(12)],
      events: [opened('evening'), completed('evening', 'first_answer'), completed('evening', 'rewrite_shadow'), skipped('evening', 'no_script'), completed('morning', 'reading'), completed('morning', 'shadowing'), completed('noon', 'cards')],
    });
    expect(await screen.findByRole('heading', { name: '晚上還沒完成' })).toBeTruthy();
    expect(screen.queryByText('今天三段都完成了')).toBeNull();
  });

  it('(AC-T65-2) the focus card follows the slot: at noon the unfinished evening card is gone', async () => {
    at('12:40');
    await renderHome({ plans: [makePlan(12)], events: allSkipped });
    expect(await screen.findByRole('heading', { name: '複習 12 張字卡' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '晚上還沒完成' })).toBeNull();
  });
});

describe('T-065 morning not finished', () => {
  it('(AC-T65-2) (AC-T65-4) (TC-3) (TC-6) both steps skipped, never opened: reading link, shadowing disabled, entry sentence', async () => {
    at('08:00');
    const r = await renderHome({ plans: [makePlan(12)], events: [skipped('morning', 'reading'), skipped('morning', 'shadowing')] });
    await screen.findByRole('heading', { name: '早上還沒完成' });
    const card = hero();
    expect(within(card).getByText('半導體產業')).toBeTruthy();
    expect(within(card).getByText('要先開始閱讀，早上才算有進入。')).toBeTruthy();
    expect(within(card).getByRole('link', { name: '開始閱讀' }).getAttribute('href')).toBe('/morning');
    expect(within(card).getByRole('link', { name: '繼續跟讀' }).getAttribute('href')).toBe('/shadow');
    expect(within(card).queryByText('跟讀闖關還沒開放。')).toBeNull();
    expect(r.checkin).not.toHaveBeenCalled();
    expect(within(panel('早上 07:30 開始')).getByText('0／2 完成')).toBeTruthy();
  });

  it('(AC-T65-2) (TC-3) reading done and shadowing skipped, opened: only the shadowing button, no entry sentence', async () => {
    at('08:00');
    await renderHome({ plans: [makePlan(12)], events: [opened('morning'), completed('morning', 'reading'), skipped('morning', 'shadowing')] });
    await screen.findByRole('heading', { name: '早上還沒完成' });
    const card = hero();
    expect(within(card).queryAllByRole('button')).toHaveLength(0);
    expect(within(card).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['繼續跟讀', '/shadow']]);
    expect(within(card).queryByText('要先開始閱讀，早上才算有進入。')).toBeNull();
    expect(within(panel('早上 07:30 開始')).getByText('1／2 完成')).toBeTruthy();
  });

  it('(AC-T31-7) (TC-1) every 繼續跟讀 entry links to /shadow, the not-open sentence is gone, and only 開始跟讀 stays disabled (AC-T39-6)', async () => {
    at('08:00');
    await renderHome({ plans: [makePlan(12)], events: [opened('morning'), completed('morning', 'reading')] });
    await screen.findByText('第 2 步：跟讀闖關 5 句');
    const entries = screen.getAllByRole('link', { name: /繼續跟讀|跟讀闖關 5 句/u });
    expect(entries.length).toBeGreaterThanOrEqual(2); // 焦點卡與時段列
    for (const entry of entries) expect(entry.getAttribute('href')).toBe('/shadow');
    expect(screen.queryByText('跟讀闖關還沒開放。')).toBeNull();
    cleanup();

    await renderHome({ plans: [makePlan(12)], events: [skipped('morning', 'reading'), skipped('morning', 'shadowing')] });
    await screen.findByRole('heading', { name: '早上還沒完成' });
    expect(within(hero()).getByRole('link', { name: '繼續跟讀' }).getAttribute('href')).toBe('/shadow');
    expect(screen.queryByText('跟讀闖關還沒開放。')).toBeNull();
    cleanup();

    at('21:30');
    await renderHome({ plans: [makePlan(12)], events: [opened('evening'), completed('evening', 'first_answer'), completed('evening', 'rewrite_shadow')] });
    const off = await screen.findAllByRole('button', { name: /^(開始錄音|看診斷|開始跟讀)$/u });
    expect(off.length).toBeGreaterThanOrEqual(1);
    for (const b of off) expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(off.map((b) => b.textContent)).toEqual(['開始跟讀']);
    expect(document.body.textContent).not.toContain('診斷頁還沒開放。');
    expect(document.body.textContent).toContain('跟讀改寫還沒開放。');
  });

  it('(AC-T65-2) (TC-4) both steps completed keeps 早上完成了', async () => {
    at('08:00');
    await renderHome({ plans: [makePlan(12)], events: [opened('morning'), completed('morning', 'reading'), completed('morning', 'shadowing')] });
    expect(await screen.findByText('早上完成了')).toBeTruthy();
  });
});

describe('T-065 noon skipped', () => {
  it('(AC-T65-3) (TC-5) the noon row is struck through with the skipped meta and 0／1 完成; the focus card still reviews', async () => {
    at('12:40');
    const plan = makePlan(12);
    await renderHome({ plans: [plan], noonToday: () => Promise.resolve(ok(noonReadyFrom(plan))), events: [skipped('noon', 'cards')] });
    const noon = panel('中午 12:30 開始');
    expect(within(noon).getByText('已跳過，不算完成')).toBeTruthy();
    expect(within(noon).getByText('0／1 完成')).toBeTruthy();
    expect(noon.querySelector('[data-state="skipped"]')).not.toBeNull();
    expect(within(noon).getByRole('link').getAttribute('href')).toBe('/noon');
    expect(screen.queryByText('1／1 完成')).toBeNull();
    expect(screen.queryByText('中午完成了')).toBeNull();
    expect(within(hero()).getByRole('link', { name: '開始複習' }).getAttribute('href')).toBe('/noon');
  });
});

describe('T-065 layout rules in the stylesheets', () => {
  it('(AC-T65-5) (TC-7) the panels become three columns from 900px and rows keep the 48px tap target', () => {
    const slotPanelsCss = readFileSync('apps/web/src/features/home/SlotPanels.module.css', 'utf8');
    expect(slotPanelsCss).toMatch(/@media \(min-width: 900px\)\s*\{[^}]*\{[^}]*repeat\(3, minmax\(0, 1fr\)\)/u);
    expect(slotPanelsCss).toMatch(/\.row \{[^}]*min-height: var\(--space-tap-min\)/u);
    expect(slotPanelsCss).toMatch(/\.struck \{[^}]*line-through/u);
  });
});
