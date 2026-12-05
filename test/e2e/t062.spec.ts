import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

// T-062：中午名單的狀態（mock 建置，不連任何後端）。`?noon=list-failed`／`list-pending`／`simplified-short`。
const GOLD = 'rgb(242, 193, 78)';

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

const SCHEMES = ['light', 'dark'] as const;

const title = (page: Page) => page.getByRole('heading', { level: 1 });
const css = (locator: Locator, property: string) => locator.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property);

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

async function expectMainControlsLarge(page: Page) {
  for (const button of await page.getByRole('main').getByRole('button').all()) {
    const box = await button.boundingBox();
    if (box === null) throw new Error('button has no bounding box');
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.height).toBeGreaterThanOrEqual(48);
  }
}

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T62-13) (TC-21) ${scheme} at ${String(width)}: the three cards and the simplified page fit, controls ≥ 48×48, rail only on the frozen page`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      const wide = width >= 900;

      await page.goto('/noon?noon=list-failed');
      await expect(page.getByRole('heading', { level: 2, name: '中午的字卡沒備好' })).toBeVisible();
      await expect(page.getByRole('alert')).toHaveText('中午的字卡名單還沒備好。');
      await expect(page.getByRole('complementary')).toHaveCount(0);
      await expectMainControlsLarge(page);
      await noHorizontalScroll(page);

      await page.goto('/noon?noon=list-pending');
      await expect(page.getByRole('heading', { level: 2, name: '中午的字卡還在準備' })).toBeVisible();
      await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);
      await expect(page.getByRole('complementary')).toHaveCount(0);
      await noHorizontalScroll(page);

      await page.goto('/noon?noon=simplified-short');
      await expect(title(page)).toHaveText('中午｜複習 1／12');
      await expect(page.getByText('今天題目是簡化版：語言模型沒有回應。')).toBeVisible();
      await expect(page.getByText('今天只有 12 張')).toBeVisible();
      await expect(page.getByRole('button', { name: '重試' })).toHaveCount(0);
      if (wide) await expect(page.getByRole('complementary')).toBeVisible();
      else await expect(page.getByRole('complementary')).toHaveCount(0);
      await noHorizontalScroll(page);
    });
  }
}

test('(AC-T62-4) (AC-T62-13) (TC-21) list-failed: pressing 重試 once enters the review screen, with no 重試 left', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/noon?noon=list-failed');
  await page.getByRole('button', { name: '重試' }).click();
  await expect(title(page)).toHaveText('中午｜複習 1／25');
  await expect(page.getByRole('button', { name: '重試' })).toHaveCount(0);
});

test('(AC-T62-12) (TC-20) simplified shows a single simplified sentence with 25 cards and no "only N"', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/noon?noon=simplified');
  await expect(title(page)).toHaveText('中午｜複習 1／25');
  await expect(page.getByText('今天題目是簡化版：語言模型沒有回應。')).toBeVisible();
  await expect(page.getByText(/今天只有/u)).toHaveCount(0);
});

for (const scheme of SCHEMES) {
  test(`(AC-T62-14) (TC-22) ${scheme} at 1280: gold only on the retry button; waiting dots do not animate when reduced`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.goto('/noon?noon=list-pending');
    await expect(page.getByRole('heading', { level: 2, name: '中午的字卡還在準備' })).toBeVisible();
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);

    await page.goto('/noon?noon=list-failed');
    await expect(page.getByRole('heading', { level: 2, name: '中午的字卡沒備好' })).toBeVisible();
    const goldClasses = await page.evaluate((gold) => {
      return [...document.querySelectorAll('main *')].filter((el) => getComputedStyle(el).backgroundColor === gold).map((el) => el.className);
    }, GOLD);
    expect(goldClasses).toHaveLength(1);
    expect(goldClasses[0]).toMatch(/retry/u);
    expect(await css(page.getByRole('button', { name: '重試' }), 'min-height')).not.toBe('0px');
  });
}
