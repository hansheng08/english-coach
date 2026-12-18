import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T-044b：`/records` 儀表板（mock 建置，不連任何後端）。時間用 Playwright 的 clock，不寫固定等待。
// axe（wcag22aa）需要 `@axe-core/playwright`，專案沒有這個依賴、本單不得新增；缺口寫在 docs/reports/T-044b.md。

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;
const MORNING = new Date('2026-12-10T08:00:00+08:00');

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

async function box(locator: ReturnType<Page['locator']>) {
  const b = await locator.boundingBox();
  if (b === null) throw new Error('no bounding box');
  return b;
}

/** `main` 裡每個可點元素（連結、按鈕）至少 48×48（高度必須，寬度對圖示按鈕也成立）。 */
async function tapTargetsAtLeast48(page: Page) {
  const targets = page.locator('main a, main button');
  const count = await targets.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i += 1) {
    const b = await box(targets.nth(i));
    expect(b.height).toBeGreaterThanOrEqual(47.5);
    expect(b.width).toBeGreaterThanOrEqual(47.5);
  }
}

test('(AC-T44-11) (TC-25) the Mastered number has a strictly larger computed font size than every other text on the page', async ({ page }) => {
  await page.clock.setFixedTime(MORNING);
  await page.goto('/records');
  const mastered = page.getByRole('region', { name: 'Mastered 語塊' }).getByText('48', { exact: true });
  await expect(mastered).toBeVisible();
  const sizes = await page.evaluate(() => {
    const own = (el: Element): boolean => Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');
    const texts = Array.from(document.querySelectorAll('main *')).filter(own);
    const regions = Array.from(document.querySelectorAll('section[aria-labelledby="records-mastered-title"] *')).filter(
      (el) => own(el) && el.textContent.trim() === '48',
    );
    const target = regions[0];
    const targetSize = target === undefined ? 0 : parseFloat(getComputedStyle(target).fontSize);
    const others = texts.filter((el) => el !== target).map((el) => parseFloat(getComputedStyle(el).fontSize));
    return { targetSize, maxOther: Math.max(...others) };
  });
  expect(sizes.targetSize).toBeGreaterThan(0);
  expect(sizes.targetSize).toBeGreaterThan(sizes.maxOther);
});

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T44-15) (TC-26) ${scheme} at ${String(width)}: phone order or three desktop columns, no horizontal scroll, tap targets at least 48`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(MORNING);
      await page.goto('/records');
      await expect(page.getByRole('heading', { level: 1, name: '學習紀錄' })).toBeVisible();
      await expect(page.getByRole('table')).toBeVisible();
      await expect(page.getByRole('main')).toHaveAttribute('aria-busy', 'false');
      await noHorizontalScroll(page);
      await tapTargetsAtLeast48(page);

      const mastered = await box(page.getByRole('region', { name: 'Mastered 語塊' }));
      const streak = await box(page.getByRole('region', { name: '連續' }));
      const states = await box(page.getByRole('region', { name: '字卡狀態' }));
      const calendar = await box(page.getByRole('region', { name: /^2026 年 12 月$/ }));
      const detail = await box(page.getByRole('region', { name: '當天明細' }));
      if (width >= 900) {
        expect(Math.abs(mastered.x - streak.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(mastered.x - states.x)).toBeLessThanOrEqual(1);
        expect(calendar.x).toBeGreaterThan(mastered.x + mastered.width - 1);
        expect(detail.x).toBeGreaterThan(calendar.x + calendar.width - 1);
        expect(mastered.y).toBeLessThan(streak.y);
        expect(streak.y).toBeLessThan(states.y);
      } else {
        expect(mastered.y).toBeLessThan(streak.y);
        expect(streak.y).toBeLessThan(states.y);
        expect(states.y).toBeLessThan(calendar.y);
        expect(calendar.y).toBeLessThan(detail.y);
      }
    });
  }
}

test('(AC-T44-9) (TC-27) opening /records/log stays on the log page since T-045 opened it, without an error page', async ({ page }) => {
  await page.clock.setFixedTime(MORNING);
  await page.goto('/records/log');
  await expect(page.getByRole('heading', { level: 1, name: '學習紀錄' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/records/log');
});

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T44-17) (AC-T44-18) (TC-31) ${scheme} at ${String(width)}: failed reads keep the layout, retry and disabled items are at least 48 tall, no horizontal scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(MORNING);
      await page.goto('/records?stats=failed');
      await expect(page.getByRole('status', { name: '打卡日曆沒有載入' })).toBeVisible();
      await expect(page.getByRole('status', { name: 'Mastered 和字卡狀態沒有載入' })).toBeVisible();
      await noHorizontalScroll(page);
      const retries = page.getByRole('button', { name: '↻ 重新載入' });
      await expect(retries).toHaveCount(2);
      for (let i = 0; i < 2; i += 1) expect((await box(retries.nth(i))).height).toBeGreaterThanOrEqual(47.5);
      const nav = page.getByRole('navigation', { name: '紀錄' });
      for (const [name, href] of [['成長曲線', '/records/growth'], ['練習紀錄', '/records/log']] as const) {
        const item = nav.getByRole('link', { name });
        await expect(item).toHaveAttribute('href', href);
        await expect(item).not.toHaveAttribute('aria-disabled', 'true');
        expect((await box(item)).height).toBeGreaterThanOrEqual(47.5);
      }
      await expect(page.getByText('成長曲線和練習紀錄還沒開放。')).toHaveCount(0);
    });
  }
}
