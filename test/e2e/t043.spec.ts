import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T-043b：錯誤卡、重送、首頁「待重送」。mock 建置，Chromium 用假麥克風（不連任何後端、不打真供應商）。
// 倒數不用固定等待：`page.clock.setFixedTime` 把時間往後撥，按鈕在下一次每秒更新時變成可按。

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['microphone'],
});

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;
const EVENING = new Date('2026-11-29T21:30:00+08:00');
const MOCK_TRANSCRIPT = 'mock: I usually work on my English every evening.';

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

/** 按「開始錄音」，讓假麥克風錄一下，停止後送出。MediaRecorder 要有真的資料，所以這裡等 1.5 秒（t039 同樣的做法）。 */
async function recordAndSend(page: Page) {
  await page.getByRole('button', { name: '開始錄音' }).click();
  await expect(page.getByRole('button', { name: '停止後送出' })).toBeVisible();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: '停止後送出' }).click();
}

/** IndexedDB 裡留著幾段待送錄音（瀏覽器內建的 IndexedDB，不連網）。 */
async function pendingRecordings(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = window.indexedDB.open('english-coach-recordings');
        open.onerror = () => {
          reject(new Error('could not open IndexedDB'));
        };
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('pending')) {
            db.close();
            resolve(0);
            return;
          }
          const count = db.transaction('pending', 'readonly').objectStore('pending').count();
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
          count.onerror = () => {
            db.close();
            reject(new Error('could not count recordings'));
          };
        };
      }),
  );
}

test('(AC-T43-7) (TC-8) a failed transcription shows the error card: title, Groq reason, kept line, 稍後重送 to /, and settings as the secondary; no codes', async ({ page }) => {
  await page.clock.setFixedTime(EVENING);
  await page.goto('/evening?evsubmit=failed');
  await recordAndSend(page);
  await expect(page.getByRole('heading', { name: '這次還沒轉成逐字稿' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Groq的免費額度用完了（語音轉文字），明天再試。');
  await expect(page.getByText(/^錄音已保存在這台裝置/u)).toBeVisible();
  await expect(page.getByRole('link', { name: '稍後重送' })).toHaveAttribute('href', '/');
  await expect(page.getByRole('link', { name: '到設定改用其他供應商' })).toHaveAttribute('href', '/settings#providers');
  await expect(page.getByRole('heading', { name: '這次使用' })).toBeVisible();
  await expect(page.getByText('不會自動改用其他供應商，也不會改用付費方案。')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/quota_exhausted|HTTP|429|mock:/u);
  expect(await pendingRecordings(page)).toBe(1);
});

test('(AC-T43-9) (TC-10) rate_limited: the 重送 button is disabled and shows the seconds, turns on when the time is up, and a successful resend empties IndexedDB', async ({ page }) => {
  await page.clock.setFixedTime(EVENING);
  await page.goto('/evening?evsubmit=rate-limited');
  await recordAndSend(page);
  const waiting = page.getByRole('button', { name: /^重送（\d+ 秒）$/u });
  await expect(waiting).toBeVisible();
  await expect(waiting).toBeDisabled();
  // 送出失敗時錄音仍在 IndexedDB。
  expect(await pendingRecordings(page)).toBe(1);

  await page.clock.setFixedTime(new Date(EVENING.getTime() + 6000));
  const ready = page.getByRole('button', { name: '重送', exact: true });
  await expect(ready).toBeEnabled();
  await ready.click();
  await expect(page.getByText(MOCK_TRANSCRIPT)).toBeVisible();
  await expect(page.getByRole('link', { name: '看診斷' })).toBeVisible();
  expect(await pendingRecordings(page)).toBe(0);
});

test('(AC-T43-9) (TC-10) a recording that was never uploaded stays on the device, comes back as the same card, and 重送 sends it again', async ({ page }) => {
  await page.clock.setFixedTime(EVENING);
  await page.goto('/evening?evsubmit=upload-fail-once');
  await recordAndSend(page);
  await expect(page.getByRole('heading', { name: '錄音還沒上傳' })).toBeVisible();
  await expect(page.getByRole('link', { name: '稍後重送' })).toHaveAttribute('href', '/');
  expect(await pendingRecordings(page)).toBe(1);

  // 稍後重送：回今天，再進晚上這一步，看到同一張卡，這次主按鈕是「重送」。
  await page.getByRole('link', { name: '稍後重送' }).click();
  await page.getByRole('link', { name: '開始錄音' }).first().click();
  const resend = page.getByRole('button', { name: '重送', exact: true });
  await expect(resend).toBeVisible();
  await resend.click();
  await expect(page.getByText(MOCK_TRANSCRIPT)).toBeVisible();
  expect(await pendingRecordings(page)).toBe(0);
});

test('(AC-T43-10) (TC-11) not_configured links to /settings#providers and has no 重送', async ({ page }) => {
  await page.clock.setFixedTime(EVENING);
  await page.goto('/evening?evsubmit=not-configured');
  await recordAndSend(page);
  await expect(page.getByRole('link', { name: '到設定改用其他供應商' })).toHaveAttribute('href', '/settings#providers');
  await expect(page.getByRole('button', { name: '重送', exact: true })).toHaveCount(0);
});

test('(AC-T43-10) (TC-11) paid_not_allowed links to /settings#paid and 回今天 to /', async ({ page }) => {
  await page.clock.setFixedTime(EVENING);
  await page.goto('/evening?evsubmit=paid-not-allowed');
  await recordAndSend(page);
  await expect(page.getByRole('link', { name: '到設定', exact: true })).toHaveAttribute('href', '/settings#paid');
  await expect(page.getByRole('link', { name: '回今天', exact: true })).toHaveAttribute('href', '/');
});

test('(AC-T43-10) (TC-11) after a failure the home evening step shows 待重送 and opens the same error card', async ({ page }) => {
  await page.clock.setFixedTime(EVENING);
  await page.goto('/evening?evsubmit=failed');
  await recordAndSend(page);
  await expect(page.getByRole('heading', { name: '這次還沒轉成逐字稿' })).toBeVisible();

  await page.getByRole('link', { name: '稍後重送' }).click();
  const tag = page.getByText('待重送');
  await expect(tag).toBeVisible();
  await tag.click();
  await expect(page).toHaveURL(/\/evening$/u);
  await expect(page.getByRole('heading', { name: '這次還沒轉成逐字稿' })).toBeVisible();
  // 回來的人看到的是「重送」。
  await expect(page.getByRole('button', { name: '重送', exact: true })).toBeVisible();
});

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T43-11) (TC-12) ${scheme} at ${String(width)}: the error card fits, controls ≥ 48px, layout follows the width`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(EVENING);
      await page.goto('/evening?evsubmit=rate-limited');
      await recordAndSend(page);
      const card = page.getByRole('alert').locator('xpath=..');
      await expect(card).toBeVisible();
      await noHorizontalScroll(page);

      const controls = await card.locator('a, button').all();
      expect(controls.length).toBeGreaterThanOrEqual(2);
      for (const control of controls) {
        const box = await control.boundingBox();
        if (box === null) throw new Error('control has no bounding box');
        expect(box.width).toBeGreaterThanOrEqual(47.99);
        expect(box.height).toBeGreaterThanOrEqual(47.99);
      }

      const cardBox = await card.boundingBox();
      const usageBox = await page.getByRole('heading', { name: '這次使用' }).locator('xpath=..').boundingBox();
      if (cardBox === null || usageBox === null) throw new Error('no bounding box');
      if (width >= 900) {
        // 電腦：按鈕橫排、右欄在卡片右邊。
        expect(usageBox.x).toBeGreaterThanOrEqual(cardBox.x + cardBox.width - 1);
        const [first, second] = controls;
        const a = await first?.boundingBox();
        const b = await second?.boundingBox();
        if (a === null || b === null || a === undefined || b === undefined) throw new Error('no bounding box');
        expect(Math.abs(a.y - b.y)).toBeLessThan(2);
      } else {
        // 手機：按鈕上下排、右欄排在卡片下面。
        expect(usageBox.y).toBeGreaterThanOrEqual(cardBox.y + cardBox.height - 1);
        const [first, second] = controls;
        const a = await first?.boundingBox();
        const b = await second?.boundingBox();
        if (a === null || b === null || a === undefined || b === undefined) throw new Error('no bounding box');
        expect(b.y).toBeGreaterThan(a.y + a.height - 1);
      }
    });
  }
}

test('(AC-T43-12) (TC-13) with reduced motion nothing is animating; the reason is an alert and the countdown seconds are in the button name', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(EVENING);
  await page.goto('/evening?evsubmit=rate-limited');
  await recordAndSend(page);
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: /^重送（\d+ 秒）$/u })).toBeVisible();
  const animations = await page.evaluate(() => document.getAnimations().length);
  expect(animations).toBe(0);
});
