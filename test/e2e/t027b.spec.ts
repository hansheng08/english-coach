import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

// T-027b：早上閱讀頁的「＋ 收錄」、反白查詢列與小卡（mock 建置，不連任何後端）。
// axe（wcag22aa）需要 `@axe-core/playwright`，專案沒有這個依賴、本單不得新增；缺口寫在 docs/reports/T-027b.md。

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;
const MORNING = new Date('2026-11-29T08:00:00+08:00');

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

/** 容器裡每個按鈕都 ≥ 48×48，且完整在視窗內。 */
async function expectControlsFit(page: Page, container: Locator) {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('no viewport');
  const controls = await container.getByRole('button').all();
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) {
    const box = await control.boundingBox();
    if (box === null) throw new Error('control has no bounding box');
    expect(box.width).toBeGreaterThanOrEqual(47.99);
    expect(box.height).toBeGreaterThanOrEqual(47.99);
    expect(box.x).toBeGreaterThanOrEqual(-0.5);
    expect(box.y).toBeGreaterThanOrEqual(-0.5);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 0.5);
  }
}

/** 選取文章內文第一個夠長的文字節點的前幾個字，並放開滑鼠。 */
async function selectSomeText(page: Page, pointerType: 'mouse' | 'touch') {
  await page.evaluate((kind) => {
    const root = document.querySelector('[data-sentence]')?.parentElement;
    if (!root) throw new Error('no article text');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? '';
      if (node.parentElement?.closest('button') || !/[A-Za-z]{5,}/u.test(text)) continue;
      const at = text.search(/[A-Za-z]{5,}/u);
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 5);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      document.dispatchEvent(Object.assign(new Event('pointerup'), { pointerType: kind }));
      return;
    }
    throw new Error('no selectable text');
  }, pointerType);
}

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T27-24) (TC-12) ${scheme} at ${String(width)}: sheet and lookup panel fit, controls ≥ 48×48, no horizontal scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(MORNING);
      await page.goto('/morning');
      await expect(page.getByText('早上｜第 1 步，共 2 步')).toBeVisible();
      await noHorizontalScroll(page);

      await page.getByRole('button', { name: 'ramp up' }).first().click();
      const sheet = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'ramp up' }) });
      await expect(sheet.getByRole('button', { name: '＋ 收錄成字卡' })).toBeVisible();
      await noHorizontalScroll(page);
      await expectControlsFit(page, sheet);
      await sheet.getByRole('button', { name: '關閉' }).click();

      await selectSomeText(page, width >= 900 ? 'mouse' : 'touch');
      const panel = page.getByRole('dialog', { name: '反白的詞句' });
      await expect(panel).toBeVisible();
      await expect(panel.getByRole('button', { name: '＋ 收錄' })).toBeVisible();
      await noHorizontalScroll(page);
      await expectControlsFit(page, panel);
      await expect(panel).toHaveAttribute('data-placement', width >= 900 ? /^card-/u : 'bar');
    });
  }
}
