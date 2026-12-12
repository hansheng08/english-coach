import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T-028b：早上閱讀頁的跟唸列、計次與打卡（mock 建置，不連任何後端、不碰真麥克風）。只走「手動 +1」。
// axe（wcag22aa）需要 `@axe-core/playwright`，專案沒有這個依賴、本單不得新增；缺口寫在 docs/reports/T-028b.md。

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

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    for (const reducedMotion of ['reduce', 'no-preference'] as const) {
      test(`(AC-T28-17) (TC-11) ${scheme} ${reducedMotion} at ${String(width)}: say bar fits, controls ≥ 48px, 5 chunks filled by 手動 +1 → 回今天`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme: scheme, reducedMotion });
        await page.clock.setFixedTime(MORNING);
        await page.goto('/morning');
        await expect(page.getByText('早上｜第 1 步，共 2 步')).toBeVisible();
        await noHorizontalScroll(page);

        const wide = width >= 900;
        const say = page.locator('[data-phase]').first();
        await expect(say).toBeVisible();
        const play = say.getByRole('button', { name: '播放下一句' });
        const plus = say.getByRole('button', { name: /^手動 \+1：/ });
        const playBox = await play.boundingBox();
        const plusBox = await plus.boundingBox();
        if (playBox === null || plusBox === null) throw new Error('say controls have no bounding box');
        for (const box of [playBox, plusBox]) {
          expect(box.height).toBeGreaterThanOrEqual(47.99);
          expect(box.width).toBeGreaterThanOrEqual(47.99);
          expect(box.x).toBeGreaterThanOrEqual(-0.5);
          expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
          expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5);
        }
        // 兩顆按鈕並排、不換行。
        expect(Math.abs(playBox.y - plusBox.y)).toBeLessThan(2);
        expect(plusBox.width).toBeGreaterThanOrEqual(111.99);

        if (wide) {
          // 電腦：跟唸卡在 rail 裡，沒有固定在底部的列。
          const position = await say.evaluate((el) => getComputedStyle(el).position);
          expect(position).not.toBe('fixed');
          const sayBox = await say.boundingBox();
          if (sayBox === null) throw new Error('no bounding box');
          expect(sayBox.x).toBeGreaterThan(width / 2);
        } else {
          // 手機：底部固定列不遮住最後一列清單。
          const position = await say.evaluate((el) => getComputedStyle(el).position);
          expect(position).toBe('fixed');
          await page.evaluate(() => {
            window.scrollTo(0, document.documentElement.scrollHeight);
          });
          const lastRow = page.getByRole('complementary', { name: '語塊' }).getByRole('listitem').last();
          const rowBox = await lastRow.boundingBox();
          const barBox = await say.boundingBox();
          if (rowBox === null || barBox === null) throw new Error('no bounding box');
          expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(barBox.y + 0.5);
        }

        // 語塊 sheet 裡的控制也 ≥ 48px、在視窗內。
        await page.getByRole('button', { name: 'ramp up' }).first().click();
        const sheet = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'ramp up' }) });
        for (const control of await sheet.getByRole('button').all()) {
          const box = await control.boundingBox();
          if (box === null) throw new Error('control has no bounding box');
          expect(box.height).toBeGreaterThanOrEqual(47.99);
          expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
          expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5);
        }
        await noHorizontalScroll(page);
        await sheet.getByRole('button', { name: '關閉' }).click();

        // 用「手動 +1」補滿 5 個語塊（目前句 2 秒後換下一句）。
        for (let k = 1; k <= 5; k += 1) {
          await expect(say).toContainText(`第 ${String(k)} 句`);
          await say.getByRole('button', { name: /^手動 \+1：/ }).click();
          await say.getByRole('button', { name: /^手動 \+1：/ }).click();
        }
        await expect(say).toContainText('5 句都跟唸 2 遍了，早上第 1 步完成。');
        await expect(say.getByRole('button', { name: /^手動 \+1/ })).toHaveCount(0);
        await noHorizontalScroll(page);
        await say.getByRole('link', { name: '回今天' }).click();
        await expect(page).toHaveURL(/\/$/u);
      });
    }
  }
}
