import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

// T-031：跟讀闖關頁（mock 建置，不連任何後端、不碰真麥克風與真喇叭）。
// 麥克風由 init script 換成 AudioContext 的假串流（靜音，但 worklet 照常收到資料）；`<audio>.play()` 20 ms 後播完。
// 每句第 1 次錄音 mock 回「未達標」，第 2 次起「達標」（api/mock 的 submitShadowAttempt）。
// axe（wcag22aa）需要 `@axe-core/playwright`，專案沒有這個依賴、本單不得新增；缺口寫在 docs/reports/T-031.md。
// 「評分失敗」那個會變高的狀態：mock 沒有能觸發評分失敗的情境（api/** 不在本單範圍），沒辦法在這裡量座標。

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;
const MORNING = new Date('2026-11-29T08:00:00+08:00');

async function stubMedia(page: Page, mic: 'ok' | 'denied') {
  await page.addInitScript((mode: 'ok' | 'denied') => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: () => {
          if (mode === 'denied') return Promise.reject(new DOMException('denied', 'NotAllowedError'));
          return Promise.resolve(new AudioContext().createMediaStreamDestination().stream);
        },
      },
    });
    HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
      window.setTimeout(() => {
        this.dispatchEvent(new Event('ended'));
      }, 20);
      return Promise.resolve();
    };
  }, mic);
}

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

async function box(el: Locator) {
  const b = await el.boundingBox();
  if (b === null) throw new Error('no bounding box');
  return b;
}

async function expectControlsLarge(page: Page) {
  const controls = await page.getByRole('main').locator('a, button').all();
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) {
    if (!(await control.isVisible())) continue;
    const b = await box(control);
    expect(b.height).toBeGreaterThanOrEqual(47.99);
  }
}

/** 第 n 句：原音播完後，用「手動 +1」計到 2 次，進到錄音階段。 */
async function sayTwice(page: Page, n: number) {
  await expect(page.getByRole('heading', { name: `第 ${String(n)} 句／共 5 句` })).toBeVisible();
  const plus = page.getByRole('button', { name: /^手動 \+1：/ });
  await plus.click();
  await plus.click();
  await expect(page.getByRole('button', { name: '開始錄音' })).toBeVisible();
}

async function recordAndStop(page: Page) {
  await page.getByRole('button', { name: '開始錄音' }).click();
  await expect(page.getByText(/錄音中 \d:\d\d/u)).toBeVisible();
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: '停止' }).click();
}

test.describe('walk through five sentences', () => {
  test.use({ viewport: { width: 412, height: 915 } });

  test('(AC-T31-7) (AC-T31-11) (AC-T31-14) (TC-9) retry until each sentence passes, finish, save the chunk twice, and the home row is done', async ({ page }) => {
    await page.clock.setFixedTime(MORNING);
    await stubMedia(page, 'ok');
    await page.goto('/shadow');
    for (let n = 1; n <= 5; n += 1) {
      await sayTwice(page, n);
      await recordAndStop(page);
      const panel = page.getByRole('region', { name: '結果' });
      await expect(panel).toBeVisible();
      await expect(panel.getByText('60%')).toBeVisible();
      await expect(page.getByRole('button', { name: '下一句' })).toBeDisabled();
      await expect(panel.getByText(/解鎖了/u)).toHaveCount(0);
      await page.getByRole('button', { name: '重錄' }).click();
      await recordAndStop(page);
      if (n === 1) {
        // 第 1 句的核心語塊 test line 不在 mock 種子字卡裡，第一次存才會是「已收錄」。
        await panel.getByRole('button', { name: '存成字卡' }).click();
        await expect(panel.getByText('✓ 已收錄')).toBeVisible();
        await page.getByRole('button', { name: '重錄' }).click();
        await recordAndStop(page);
        await panel.getByRole('button', { name: '存成字卡' }).click();
        await expect(panel.getByText('已收藏', { exact: true })).toBeVisible();
        await expect(panel.getByText(/已經在你的字卡裡了，這次沒有再新增一張。/u)).toBeVisible();
      }
      if (n < 5) {
        await expect(panel.getByText(`第 ${String(n + 1)} 句解鎖了`)).toBeVisible();
        await page.getByRole('button', { name: '下一句' }).click();
      }
    }
    const panel = page.getByRole('region', { name: '結果' });
    await expect(panel.getByText('全部過關')).toBeVisible();

    await page.getByRole('link', { name: '回今天', exact: true }).click();
    await expect(page).toHaveURL(/\/$/u);
    await expect(page.getByRole('link', { name: /跟讀闖關 5 句.*完成/u }).first()).toBeVisible();
  });
});

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    for (const reducedMotion of ['reduce', 'no-preference'] as const) {
      const label = `${scheme} ${reducedMotion} at ${String(width)}`;

      test(`(AC-T31-15) (AC-T31-16) (TC-8) ${label}: no horizontal scroll, controls ≥ 48px, recording and result stay above the bar`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme: scheme, reducedMotion });
        await page.clock.setFixedTime(MORNING);
        await stubMedia(page, 'ok');
        await page.goto('/shadow');
        await expect(page.getByRole('heading', { name: '第 1 句／共 5 句' })).toBeVisible();
        await noHorizontalScroll(page);

        await sayTwice(page, 1);
        await expectControlsLarge(page);
        await noHorizontalScroll(page);

        // 錄音中（底部列變高的狀態之一）。
        await page.getByRole('button', { name: '開始錄音' }).click();
        await expect(page.getByText(/錄音中 \d:\d\d/u)).toBeVisible();
        await expectControlsLarge(page);
        await noHorizontalScroll(page);
        if (width < 900) await expectAboveBar(page, page.getByRole('region', { name: /第 1 句／共 5 句/u }));
        await page.waitForTimeout(700);
        await page.getByRole('button', { name: '停止' }).click();

        const panel = page.getByRole('region', { name: '結果' });
        await expect(panel).toBeVisible();
        await expectControlsLarge(page);
        await noHorizontalScroll(page);
        if (width < 900) {
          await expectAboveBar(page, panel);
          const metrics = panel.locator('[data-met]');
          const first = await box(metrics.nth(0));
          const second = await box(metrics.nth(1));
          if (width < 600) expect(second.y).toBeGreaterThan(first.y + first.height - 1); // <600px 指標直排
        }
      });

      test(`(AC-T31-13) (AC-T31-16) (TC-8) ${label}: a denied microphone shows the notice and link above the content`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme: scheme, reducedMotion });
        await page.clock.setFixedTime(MORNING);
        await stubMedia(page, 'denied');
        await page.goto('/shadow');
        await sayTwice(page, 1);
        await page.getByRole('button', { name: '開始錄音' }).click();
        await expect(page.getByText('麥克風沒開，跟讀闖關要錄音才能過關。')).toBeVisible();
        await expect(page.getByRole('button', { name: /^手動 \+1：/ })).toHaveCount(0);
        await expectControlsLarge(page);
        await noHorizontalScroll(page);
        if (width < 900) await expectAboveBar(page, page.getByRole('region', { name: /第 1 句／共 5 句/u }));

        // 說明是蓋全頁的對話框，只在按下時打開，焦點留在 sheet 內。
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await page.getByRole('button', { name: '怎麼開麥克風' }).click();
        const dialog = page.getByRole('dialog', { name: '怎麼開麥克風' });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('heading', { name: '怎麼開麥克風' })).toBeFocused();
        await noHorizontalScroll(page);
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      });
    }
  }
}

/** 捲到最底後，最後一個內容元素的下緣在底部固定列上緣之上。 */
async function expectAboveBar(page: Page, lastContent: Locator) {
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  const bar = page.locator('[data-challenge-bar]');
  const content = await box(lastContent);
  const barBox = await box(bar);
  expect(content.y + content.height).toBeLessThanOrEqual(barBox.y + 0.5);
}
