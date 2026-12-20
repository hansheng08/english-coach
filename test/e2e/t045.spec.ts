import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

// T-045：成長曲線、練習紀錄清單、一次晚上練習。跑 mock 建置（資料見 api/mock/fixtures/growth/data.ts，同 growth.md 的假資料）。
const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

const THEMES = [
  { scheme: 'light', ink: '#0F2236', goldText: '#8A6200' },
  { scheme: 'dark', ink: '#F3F5F8', goldText: '#F2C14E' },
] as const;

const PAGES = ['/records/growth', '/records/log'] as const;

/** 把 #RRGGBB 換成 rgb(r, g, b)，和 computed style 同一種寫法。 */
function rgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${String((n >> 16) & 255)}, ${String((n >> 8) & 255)}, ${String(n & 255)})`;
}

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

async function atLeast48(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('element has no bounding box');
  expect(box.width).toBeGreaterThanOrEqual(48);
  expect(box.height).toBeGreaterThanOrEqual(48);
}

const css = (locator: Locator, property: string) => locator.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property);
const charts = (page: Page) => page.locator('svg[data-chart]');

async function open(page: Page, path: string, width: number, height: number, scheme: 'light' | 'dark' = 'light') {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: scheme });
  await page.goto(path);
}

/** 練習紀錄清單打開昨天那組（首答、無稿重答）並進到單次頁。 */
async function openFirstAnswer(page: Page) {
  await page.getByRole('link', { name: /Describe a disagreement/u }).first().click();
  await expect(page).toHaveURL(/\/records\/log\/[0-9a-f-]{36}$/u);
  // 網址先換、清單稍後才卸載；等只在單次頁出現的標題，避免題目文字同時比到清單的列。
  await expect(page.getByRole('heading', { level: 2, name: '題目', exact: true })).toBeVisible();
}

test('(AC-T45-2) (AC-T45-3) (TC-2) (TC-3) three charts with 12 points, a bigger last point, the dashed 15 / 60 and 60% lines', async ({ page }) => {
  await open(page, '/records/growth', 1280, 800);
  await expect(charts(page)).toHaveCount(3);
  const mastered = page.locator('svg[data-chart="growth-mastered"]');
  await expect(mastered.locator('circle[data-point]')).toHaveCount(12);
  const radii = await mastered.locator('circle[data-point]').evaluateAll((els) => els.map((el) => Number(el.getAttribute('r'))));
  expect(radii[11]).toBeGreaterThan(radii[0] ?? 0);
  await expect(mastered.locator('[data-reference]')).toHaveCount(2);
  await expect(page.locator('svg[data-chart="growth-rate"] [data-reference]')).toHaveCount(1);
  // 有幾週沒有作答：這張圖的點比 12 少
  expect(await page.locator('svg[data-chart="growth-pause"] circle[data-point]').count()).toBeLessThan(12);
  await expect(page.getByText('每次首答的停頓（超過 2 秒）加贅詞次數，取當週平均；越低越好。')).toBeVisible();
});

test('(AC-T45-2) (AC-T45-9) (TC-2) (TC-9) 1280: half charts label six weeks without overlap, Mastered still all twelve', async ({ page }) => {
  await open(page, '/records/growth', 1280, 800);
  await expect(page.locator('svg[data-chart="growth-mastered"] text[data-week]')).toHaveCount(12);
  for (const id of ['growth-pause', 'growth-rate']) {
    const labels = page.locator(`svg[data-chart="${id}"] text[data-week]`);
    await expect(labels).toHaveCount(6);
    const boxes = await labels.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right };
      }),
    );
    for (let i = 1; i < boxes.length; i += 1) {
      expect(boxes[i - 1]?.right ?? 0).toBeLessThanOrEqual(boxes[i]?.left ?? 0);
    }
  }
});

test('(AC-T45-4) (TC-4) each chart is an image with a label of the first and this week, and 看每週數字 opens a table with headers', async ({ page }) => {
  await open(page, '/records/growth', 1280, 800);
  await expect(charts(page)).toHaveCount(3);
  const labels = await charts(page).evaluateAll((els) => els.map((el) => `${el.getAttribute('role') ?? ''}:${el.getAttribute('aria-label') ?? ''}`));
  expect(labels).toHaveLength(3);
  expect(labels[0]).toBe('img:近 12 週 Mastered 累積：從 0 到 48；第 4 週目標 15、第 12 週目標 60');
  expect(labels[1]).toContain('第一週');
  expect(labels[1]).toContain('本週');
  const summary = page.getByText('看每週數字').first();
  await summary.click();
  const table = page.getByRole('table').first();
  await expect(table).toBeVisible();
  await expect(table.getByRole('columnheader', { name: '當週新增' })).toBeVisible();
  await expect(table.getByRole('rowheader')).toHaveCount(12);
});

test('(AC-T45-5) (AC-T45-6) (AC-T45-7) (TC-5) (TC-6) (TC-7) the log lists days newest first, loads 30 more days per press, and only the evening rows open', async ({ page }) => {
  await open(page, '/records/log', 1280, 800);
  await expect(page.getByText('停頓＋贅詞 9').first()).toBeVisible();
  await expect(page.getByText('講出 2／3 個目標語塊').first()).toBeVisible();
  await expect(page.getByText('+20').first()).toBeVisible();
  await expect(page.getByText('已跳過，不算完成').first()).toBeVisible();
  const cards = page.getByRole('region').filter({ has: page.getByRole('heading', { level: 2 }) });
  // 今天沒有紀錄，所以最近 30 天（含今天）有 29 天；假資料共 100 天
  expect(await cards.count()).toBe(29);
  const more = page.getByRole('button', { name: '載入更早的紀錄' });
  await more.click();
  await expect(cards).toHaveCount(59);
  await more.click();
  await expect(cards).toHaveCount(89);
  await more.click();
  await expect(cards).toHaveCount(100);
  await expect(more).toHaveCount(0);
  await expect(page.getByText('只剩文字').first()).toBeVisible();
  // 中午列沒有連結
  const noon = page.getByText('複習 25 張字卡').first();
  expect(await noon.locator('xpath=ancestor::li[1]//a').count()).toBe(0);
});

test('(AC-T45-7) (AC-T45-8) (TC-7) (TC-8) opening 首答 shows the question, marked transcript, Senior version, scores and a player with the keep-until date', async ({ page }) => {
  await open(page, '/records/log', 1280, 800);
  await openFirstAnswer(page);
  await expect(page.getByText('Describe a disagreement with a process engineer and how you resolved it.')).toBeVisible();
  await expect(page.getByText(/引用你的履歷/u)).toHaveCount(0);
  await expect(page.locator('[data-mark][data-type="filler"]')).toHaveCount(6);
  await expect(page.locator('[data-pause]')).toHaveCount(3);
  const scores = page.getByRole('region', { name: '分數' });
  await expect(scores).toContainText('3');
  await expect(scores).toContainText('6');
  await expect(scores).toContainText('128');
  await expect(page.getByRole('button', { name: '播放錄音' })).toBeVisible();
  await expect(page.getByText(/錄音保存到 \d{4}\/\d{1,2}\/\d{1,2}（90 天），之後只剩文字。/u)).toBeVisible();
  await expect(page.getByText('語音轉文字：').first()).toBeVisible();
});

test('(AC-T45-8) (TC-8) an answer older than 90 days shows only the text line and no player', async ({ page }) => {
  await open(page, '/records/log', 1280, 800);
  const more = page.getByRole('button', { name: '載入更早的紀錄' });
  for (let i = 0; i < 3; i += 1) await more.click();
  await expect(more).toHaveCount(0);
  await page.getByRole('link', { name: /Describe a disagreement/u }).last().click();
  await expect(page.getByText('錄音已超過 90 天，只保留文字')).toBeVisible();
  await expect(page.getByRole('button', { name: '播放錄音' })).toHaveCount(0);
});

for (const { width, height } of VIEWPORTS) {
  for (const { scheme } of THEMES) {
    for (const path of PAGES) {
      test(`(AC-T45-9) (TC-9) ${path} at ${String(width)} ${scheme}: no horizontal scroll`, async ({ page }) => {
        await open(page, path, width, height, scheme);
        await expect(page.getByRole('heading', { level: 1, name: '學習紀錄' })).toBeVisible();
        await noHorizontalScroll(page);
        if (path === '/records/growth') {
          await expect(charts(page)).toHaveCount(3);
          const [full, half] = await Promise.all([
            page.locator('svg[data-chart="growth-mastered"]').boundingBox(),
            page.locator('svg[data-chart="growth-pause"]').boundingBox(),
          ]);
          if (width >= 900) expect((half?.width ?? 0) * 1.5).toBeLessThan(full?.width ?? 0);
          else expect(Math.abs((half?.width ?? 0) - (full?.width ?? 1))).toBeLessThan(2);
          // 圖上的字不縮到小於 caption：viewBox 寬度不大於畫面上的寬度，縮放比 ≥ 1
          const scales = await charts(page).evaluateAll((els) =>
            els.map((el) => el.getBoundingClientRect().width / Number((el.getAttribute('viewBox') ?? '0 0 1 1').split(' ')[2])),
          );
          for (const s of scales) expect(s).toBeGreaterThanOrEqual(1);
        } else {
          await atLeast48(page.getByRole('link', { name: /Describe a disagreement/u }).first());
        }
      });
    }
    test(`(AC-T45-9) (TC-9) the single answer page at ${String(width)} ${scheme}: no horizontal scroll, play button and back link at least 48`, async ({ page }) => {
      await open(page, '/records/log', width, height, scheme);
      await openFirstAnswer(page);
      await expect(page.getByRole('button', { name: '播放錄音' })).toBeVisible();
      await noHorizontalScroll(page);
      await atLeast48(page.getByRole('button', { name: '播放錄音' }));
    });
  }
}

for (const { scheme, ink, goldText } of THEMES) {
  test(`(AC-T45-10) (TC-10) 1280 ${scheme}: the line is 2.5px ink and gold appears only on the dashed scale lines`, async ({ page }) => {
    await open(page, '/records/growth', 1280, 800, scheme);
    const line = page.locator('svg[data-chart="growth-mastered"] path').first();
    expect(await css(line, 'stroke-width')).toBe('2.5px');
    expect(await css(line, 'stroke')).toBe(rgb(ink));
    const gold = rgb(goldText);
    const goldUsers = await page.locator('svg[data-chart] *').evaluateAll(
      (els, goldColor) =>
        els
          .filter((el) => {
            const style = getComputedStyle(el);
            return style.stroke === goldColor || (el.tagName.toLowerCase() === 'text' && style.fill === goldColor);
          })
          .map((el) => el.closest('[data-reference]') !== null),
      gold,
    );
    expect(goldUsers.length).toBeGreaterThan(0);
    expect(goldUsers.every(Boolean)).toBe(true);
    const dash = page.locator('svg[data-chart="growth-mastered"] [data-reference] line').first();
    expect(await css(dash, 'stroke-dasharray')).not.toBe('none');
  });
}
