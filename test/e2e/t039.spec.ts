import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

// T-039：晚上頁（題目、錄音、診斷）。mock 建置，Chromium 用假麥克風（不連任何後端、不打真供應商）。
// axe（wcag22aa）需要 `@axe-core/playwright`，專案沒有這個依賴、本單不得新增；缺口寫在 docs/reports/T-039.md。
// 真 Chrome 的 `MediaRecorder` 與真供應商未驗證（見報告）。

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

/** `main` 裡每個按鈕與連結都要 ≥ 48×48；診斷標記是行內文字，改檢查它 `::before` 擴大的點擊範圍。 */
async function expectControlsLarge(page: Page) {
  const controls = await page.getByRole('main').locator('a, button, input[type="radio"]').all();
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) {
    if (!(await control.isVisible())) continue;
    if ((await control.getAttribute('aria-expanded')) !== null) {
      const hit = await control.evaluate((el) => {
        const style = getComputedStyle(el, '::before');
        return { width: style.width, height: style.height };
      });
      expect(hit).toEqual({ width: '48px', height: '48px' });
      continue;
    }
    const box = await control.boundingBox();
    if (box === null) throw new Error('control has no bounding box');
    expect(box.width).toBeGreaterThanOrEqual(47.99);
    expect(box.height).toBeGreaterThanOrEqual(47.99);
  }
}

/** 「停止後送出」所在的控制列。 */
const stopBar = (page: Page): Locator => page.getByRole('button', { name: '停止後送出' }).locator('xpath=..');

/** 有幾個 `position: fixed` 的元素（不含 dialog、不含 `except` 本身與它的子孫）和這個矩形重疊。 */
async function fixedOverlapping(page: Page, box: { x: number; y: number; width: number; height: number }, except: Locator | null): Promise<number> {
  const handle = except === null ? null : await except.elementHandle();
  return page.evaluate(
    ({ rect: r0, skip }) =>
      [...document.querySelectorAll('body *')]
        .filter((el) => getComputedStyle(el).position === 'fixed')
        .filter((el) => !el.closest('[role="dialog"]') && !(skip !== null && skip.contains(el)))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left < r0.x + r0.width && r.right > r0.x && r.top < r0.y + r0.height && r.bottom > r0.y;
        }).length,
    { rect: box, skip: handle },
  );
}

const rect = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('no bounding box');
  return box;
};

/** 按「開始錄音」，讓假麥克風錄一下。固定等待只用在這裡：MediaRecorder 要有真的資料；計時走到幾秒不拿來判斷（`setFixedTime` 下時鐘不一定在走）。 */
async function startRecording(page: Page) {
  await page.getByRole('button', { name: '開始錄音' }).click();
  await expect(page.getByRole('button', { name: '停止後送出' })).toBeVisible();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.waitForTimeout(1500);
}

async function recordAndSend(page: Page) {
  await startRecording(page);
  await page.getByRole('button', { name: '停止後送出' }).click();
}

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T39-7) (TC-6) ${scheme} at ${String(width)}: question, recording and diagnosis fit, controls ≥ 48px, layout follows the width`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(EVENING);
      const wide = width >= 1280;

      // 題目
      await page.goto('/evening');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('region', { name: '今天複習過的語塊' }).getByRole('listitem')).toHaveCount(3);
      await noHorizontalScroll(page);
      await expectControlsLarge(page);

      // 錄音中
      await startRecording(page);
      await noHorizontalScroll(page);
      await expectControlsLarge(page);
      await expect(page.getByRole('button', { name: '重新開始' })).toBeVisible();

      // 診斷
      await page.getByRole('button', { name: '停止後送出' }).click();
      await page.getByRole('link', { name: '看診斷' }).click();
      await expect(page.getByRole('heading', { level: 1, name: '診斷' })).toBeVisible();
      await expect(page.getByText('上週平均 5.5')).toBeVisible();
      await noHorizontalScroll(page);
      await expectControlsLarge(page);

      const row = page.getByRole('region', { name: '逐句對照' }).locator('ol').getByRole('listitem').nth(1);
      const mine = await rect(row.locator('[data-side="mine"]'));
      const senior = await rect(row.locator('[data-side="senior"]'));
      const switcher = page.getByRole('radiogroup', { name: '檢視' });
      if (wide) {
        // ≥1280：左右雙欄、沒有切換
        await expect(switcher).toBeHidden();
        expect(senior.x).toBeGreaterThan(mine.x + mine.width - 1);
        expect(Math.abs(senior.y - mine.y)).toBeLessThan(2);
      } else {
        // <1280：三段切換，預設「逐句對照」上下排；切換只換顯示、不換頁
        await expect(switcher).toBeVisible();
        expect(senior.y).toBeGreaterThan(mine.y + mine.height - 1);
        const url = page.url();
        await page.getByRole('radio', { name: '你的回答' }).check();
        await expect(row.locator('[data-side="senior"]')).toBeHidden();
        await expect(row.locator('[data-side="mine"]')).toBeVisible();
        await page.getByRole('radio', { name: 'Senior 版' }).check();
        await expect(row.locator('[data-side="mine"]')).toBeHidden();
        await expect(row.locator('[data-side="senior"]')).toBeVisible();
        await page.getByRole('radio', { name: '逐句對照' }).check();
        await expect(row.locator('[data-side="mine"]')).toBeVisible();
        expect(page.url()).toBe(url);
      }
      await noHorizontalScroll(page);
    });
  }
}

test('(AC-T39-7) (TC-6) with motion allowed the recording screen still works and the question has no horizontal scroll at 360', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.setFixedTime(EVENING);
  await page.goto('/evening');
  await startRecording(page);
  await noHorizontalScroll(page);
  await page.getByRole('button', { name: '重新開始' }).click();
  await expect(page.getByRole('button', { name: '開始錄音' })).toBeVisible();
});

for (const width of [360, 412, 768] as const) {
  test(`(AC-T39-8) (TC-6) at ${String(width)}: the last element of the recording page sits above the fixed control bar`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.setFixedTime(EVENING);
    await page.goto('/evening');
    await startRecording(page);
    const bar = stopBar(page);
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const barBox = await rect(bar);
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(640.5);
    // 頁面最後一個內容（rail 的最後一張卡）捲到底時在控制列之上。
    const rail = page.getByRole('complementary', { name: '提示' });
    const last = await rect(rail.locator('section').last());
    expect(last.y + last.height).toBeLessThanOrEqual(barBox.y + 0.5);
    // 沒有別的浮層壓在控制列上（MicHelp 的 sheet 不在此限）。
    expect(await fixedOverlapping(page, barBox, stopBar(page))).toBe(0);
  });

  test(`(AC-T39-8) (TC-6) at ${String(width)}: the failed-send error card is not covered by any overlay`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.setFixedTime(EVENING);
    await page.goto('/evening?evsubmit=failed');
    await recordAndSend(page);
    const card = page.getByRole('alert').locator('xpath=..');
    await expect(card).toBeVisible();
    await expect(page.getByText(/^錄音已保存在這台裝置/u)).toBeVisible();
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const box = await rect(card);
    const covering = await fixedOverlapping(page, box, null);
    expect(covering).toBe(0);
    await noHorizontalScroll(page);
  });
}

/** 這一頁開啟後呼叫 `getUserMedia` 的次數（見 `addInitScript`）。 */
async function micCalls(page: Page): Promise<number> {
  const calls: unknown = await page.evaluate(() => {
    const value: unknown = Reflect.get(window, '__micCalls');
    return value;
  });
  return Array.isArray(calls) ? calls.length : -1;
}

test('(AC-T39-3) (TC-6) the microphone is not asked for when the page opens; restart releases it and sends nothing', async ({ page }) => {
  await page.addInitScript(() => {
    const calls: string[] = [];
    Object.defineProperty(window, '__micCalls', { value: calls });
    const media = window.navigator.mediaDevices;
    const original = media.getUserMedia.bind(media);
    media.getUserMedia = (c) => {
      calls.push('getUserMedia');
      return original(c);
    };
  });
  await page.clock.setFixedTime(EVENING);
  await page.goto('/evening');
  await expect(page.getByRole('button', { name: '開始錄音' })).toBeVisible();
  expect(await micCalls(page)).toBe(0);
  await startRecording(page);
  expect(await micCalls(page)).toBe(1);
  await page.getByRole('button', { name: '重新開始' }).click();
  await expect(page.getByRole('button', { name: '開始錄音' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '逐字稿' })).toHaveCount(0);
});

test('(AC-T39-1) (AC-T39-2) (AC-T39-4) (AC-T39-5) (AC-T39-6) (TC-7) home → 開始錄音 → record → send → transcript → 看診斷; the home 看診斷 opens the same answer again', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.clock.setFixedTime(EVENING);
  await page.goto('/');
  const eveningPanel = page.getByRole('region', { name: '晚上 21:00 開始' });
  await expect(eveningPanel.getByText('還沒開始')).toBeVisible();
  await expect(page.getByText('晚上作答還沒開放。')).toHaveCount(0);
  await expect(page.getByText('診斷頁還沒開放。')).toHaveCount(0);

  await page.getByRole('link', { name: '開始錄音' }).first().click();
  await expect(page).toHaveURL(/\/evening$/u);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // 作答頁畫出題目後，晚上就算「進入」：回首頁，晚上那一段不再是「還沒開始」。
  await page.getByRole('link', { name: '返回今天' }).click();
  await expect(page.getByRole('region', { name: '晚上 21:00 開始' }).getByText('還沒開始')).toHaveCount(0);
  await page.getByRole('link', { name: '開始錄音' }).first().click();

  await recordAndSend(page);
  await expect(page.getByText(MOCK_TRANSCRIPT)).toBeVisible();
  await page.getByRole('link', { name: '看診斷' }).click();
  await expect(page).toHaveURL(/\/evening\/diagnosis\/[0-9a-f-]{36}$/u);
  const diagnosisUrl = page.url();
  await expect(page.getByRole('heading', { level: 1, name: '診斷' })).toBeVisible();

  // 標記可點：開說明、Esc 關閉
  const mark = page.getByRole('button', { name: /^work/ });
  await mark.click();
  await expect(page.getByText('work　文法：work → have been working')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('work　文法：work → have been working')).toHaveCount(0);
  await expect(mark).toBeFocused();

  // 回首頁再從「看診斷」進來：同一筆首答。
  await page.getByRole('link', { name: '返回今天' }).click();
  const diagnose = page.getByRole('region', { name: '晚上 21:00 開始' }).getByRole('link', { name: /看診斷/u });
  await expect(diagnose).toHaveAttribute('href', new URL(diagnosisUrl).pathname);
  await diagnose.click();
  await expect(page).toHaveURL(diagnosisUrl);
  await expect(page.getByRole('heading', { level: 1, name: '診斷' })).toBeVisible();
});

test('(AC-T39-4) (TC-7) a failed upload keeps the recording and shows the reason; nothing is sent again', async ({ page }) => {
  await page.clock.setFixedTime(EVENING);
  await page.goto('/evening?evsubmit=upload-fail');
  await recordAndSend(page);
  await expect(page.getByText('錄音還沒上傳')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('錄音或檔案上傳失敗，已保留在手機上。');
  await expect(page.getByRole('link', { name: '稍後重送' })).toHaveAttribute('href', '/');
  await expect(page.getByText(/^錄音已保存在這台裝置/u)).toBeVisible();
  await expect(page.getByRole('link', { name: '看診斷' })).toHaveCount(0);
});

test('(AC-T39-6) (TC-7) with an existing diagnosed first answer the home 看診斷 goes straight to the diagnosis page', async ({ page }) => {
  await page.clock.setFixedTime(EVENING);
  await page.goto('/?evfirst=diagnosed&checkins=evening.opened,evening.first_answer.completed');
  const diagnose = page.getByRole('link', { name: '看診斷' }).first();
  await expect(diagnose).toHaveAttribute('href', /^\/evening\/diagnosis\/[0-9a-f-]{36}$/u);
  await diagnose.click();
  await expect(page.getByRole('heading', { level: 1, name: '診斷' })).toBeVisible();
});
