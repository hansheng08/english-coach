import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T-072：早上第 1 步的「怎麼練習」、待唸的「開始跟唸」（mock 建置，不連後端、不碰真麥克風與真喇叭）。
// `<audio>.play()` 換成 20 ms 後播完的假的；不給麥克風，所以只走到「播完、等按開始跟唸」。

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 1280, height: 800 },
] as const;
const SCHEMES = ['light', 'dark'] as const;
const MORNING = new Date('2026-11-29T08:00:00+08:00');

async function stubPlayback(page: Page) {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
      window.setTimeout(() => {
        this.dispatchEvent(new Event('ended'));
      }, 20);
      return Promise.resolve();
    };
  });
}

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T72-9) (TC-10) ${scheme} at ${String(width)}: guide and 開始跟唸 fit, no horizontal scroll, controls ≥ 48px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await page.clock.setFixedTime(MORNING);
      await stubPlayback(page);
      await page.goto('/morning');
      await expect(page.getByText('早上｜第 1 步，共 2 步')).toBeVisible();

      const summary = page.getByText('怎麼練習');
      await expect(summary).toBeVisible();
      expect((await summary.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(47.99);
      await summary.click(); // 收合
      await expect(page.locator('details[open]')).toHaveCount(0);
      await summary.click(); // 再展開
      await expect(page.locator('details[open]')).toHaveCount(1);

      const say = page.locator('[data-phase]').first();
      await say.getByRole('button', { name: '播放下一句' }).click();
      const start = say.getByRole('button', { name: '開始跟唸' });
      await expect(start).toBeVisible();
      for (const control of await say.getByRole('button').all()) {
        const box = await control.boundingBox();
        if (box === null) throw new Error('control has no bounding box');
        expect(box.height).toBeGreaterThanOrEqual(47.99);
        expect(box.width).toBeGreaterThanOrEqual(47.99);
        expect(box.x).toBeGreaterThanOrEqual(-0.5);
        expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
      }
      const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
      expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
    });
  }
}
