import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T-044a：首頁統計兩格（mock 建置，不連任何後端）。時間用 Playwright 的 clock，不寫固定等待。
// axe（wcag22aa）需要 `@axe-core/playwright`，專案沒有這個依賴、本單不得新增；缺口寫在 docs/reports/T-044a.md。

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

for (const { width, height } of VIEWPORTS.slice(0, 3)) {
  test(`(AC-T44-8) (TC-12) both reads failing at ${String(width)}: the failure line spans the whole stats block with no horizontal scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.setFixedTime(MORNING);
    await page.goto('/?checkins=morning.opened&stats=failed');
    const stats = page.getByRole('region', { name: '連續與 Mastered' });
    const failure = stats.getByRole('status');
    await expect(failure).toBeVisible();
    const statsBox = await box(stats);
    const failureBox = await box(failure);
    expect(Math.abs(failureBox.width - statsBox.width)).toBeLessThanOrEqual(1);
    await noHorizontalScroll(page);
  });
}

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T44-7) (AC-T44-6) (TC-14) ${scheme} at ${String(width)}: stats sit after the focus card on phones and in the rail on desktop, with no horizontal scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(MORNING);
      const wide = width >= 900;

      await page.goto('/?checkins=morning.opened');
      const stats = page.getByRole('region', { name: '連續與 Mastered' });
      await expect(stats.getByRole('heading', { name: '連續' })).toBeVisible();
      await expect(stats.getByRole('heading', { name: 'Mastered 語塊' })).toBeVisible();
      await expect(stats.getByRole('img', { name: /^連續 23 天/ })).toBeVisible();
      await expect(stats.getByRole('img', { name: /^Mastered 48 個/ })).toBeVisible();
      await expect(stats).toHaveAttribute('aria-busy', 'false');
      await noHorizontalScroll(page);

      const statsBox = await box(stats);
      const focusBox = await box(page.getByRole('heading', { level: 1 }));
      const slotBox = await box(page.getByRole('heading', { level: 3, name: '早上 07:30 開始' }));
      if (wide) {
        expect(statsBox.x).toBeGreaterThan(focusBox.x + focusBox.width - 1);
        expect(Math.round(statsBox.width)).toBe(340);
        expect(slotBox.y).toBeGreaterThanOrEqual(statsBox.y + statsBox.height - 1);
      } else {
        expect(statsBox.y).toBeGreaterThan(focusBox.y);
        expect(slotBox.y).toBeGreaterThanOrEqual(statsBox.y + statsBox.height - 1);
      }
    });
  }
}
