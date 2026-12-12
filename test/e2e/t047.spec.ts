import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T-047：設定頁「時段開始時間」與首頁「跳過」（mock 建置，不連任何後端）。時間用 Playwright 的 clock。
// axe（wcag22aa）需要 `@axe-core/playwright`，專案沒有這個依賴、本單不得新增；缺口寫在 docs/reports/T-047.md。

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
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

async function expectControlsLarge(page: Page) {
  const controls = await page.getByRole('main').locator('a, button, select').all();
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) {
    if (!(await control.isVisible())) continue;
    const box = await control.boundingBox();
    if (box === null) throw new Error('control has no bounding box');
    expect(box.width).toBeGreaterThanOrEqual(47.99);
    expect(box.height).toBeGreaterThanOrEqual(47.99);
  }
}

test.describe('settings and home', () => {
  test.use({ viewport: { width: 360, height: 640 }, reducedMotion: 'reduce' });

  test('(AC-T47-6) (TC-10) changing noon to 13:00 in settings updates the home panel title at once; no step or minutes input exists', async ({ page }) => {
    await page.clock.setFixedTime(MORNING);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: '時段開始時間' })).toBeVisible();
    await page.getByLabel('中午 時').selectOption('13');
    await page.getByLabel('中午 分').selectOption('00');
    await page.getByRole('button', { name: '儲存時段開始時間' }).click();
    await expect(page.getByText('✓ 已儲存').first()).toBeVisible();
    // 本區只有 6 個下拉（時段的時與分），沒有步驟或分鐘數的輸入。
    const section = page.locator('#slots');
    await expect(section.locator('select')).toHaveCount(6);
    await expect(section.locator('input')).toHaveCount(0);
    await page.getByRole('link', { name: '回首頁' }).click();
    await expect(page.getByRole('heading', { level: 3, name: '中午 13:00 開始' })).toBeVisible();
  });

  test('(AC-T47-7) (TC-14) skipping the first morning step marks it 已跳過 and the state stays after the next step becomes 下一步', async ({ page }) => {
    await page.clock.setFixedTime(MORNING);
    await page.goto('/?checkins=morning.opened');
    const morning = page.getByRole('region', { name: '早上 07:30 開始' });
    await morning.getByRole('button', { name: /跳過.*讀新聞並跟唸 5 句/u }).click();
    await expect(morning.getByText('已跳過', { exact: true })).toBeVisible();
    await expect(morning.getByText(/三段都在時段內進入過第一步，streak 就不中斷/u)).toBeVisible();
    await expect(morning.getByText('下一步', { exact: true })).toBeVisible();
    await expect(morning.getByRole('button', { name: /跳過.*讀新聞並跟唸 5 句/u })).toHaveCount(0);
  });
});

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T47-9) (TC-15) ${scheme} at ${String(width)}: settings and home fit, controls ≥ 48, desktop settings keeps the table of contents`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(MORNING);

      await page.goto('/settings');
      await expect(page.getByRole('heading', { name: '時段開始時間' })).toBeVisible();
      await noHorizontalScroll(page);
      const toc = page.getByRole('navigation', { name: '設定目錄' });
      if (width >= 900) await expect(toc).toBeVisible();
      else {
        await expect(toc).toBeHidden();
        for (const select of await page.locator('#slots select').all()) {
          const box = await select.boundingBox();
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(47.99);
        }
      }

      await page.goto('/?checkins=morning.opened');
      await expect(page.getByRole('heading', { level: 3, name: '早上 07:30 開始' })).toBeVisible();
      await noHorizontalScroll(page);
      await expectControlsLarge(page);
    });
  }
}
