import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T-042a：晚上第 3 步（跟讀改寫版、無稿提示重答）。mock 建置，Chromium 用假麥克風（不連任何後端、不打真供應商）。
// 跟讀頁的 TTS 在 mock 下是一個極短的靜音檔；自動計次要真的唸出聲音，e2e 一律用「手動 +1」數到 3 遍。
// 無稿重答送出後導向 /evening/result/:id（T-042b 才有這頁；合併前會落到找不到頁再回首頁），所以這裡記下 `history.pushState` 的目的地。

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
const FIRST_ID = '00000000-0000-4000-8000-000000000e01';
const NO_SCRIPT_ID = '00000000-0000-4000-8000-000000000e02';
const DIAGNOSIS = `/evening/diagnosis/${FIRST_ID}`;
const RETELL = `/evening/retell/${FIRST_ID}`;
const CUE = `/evening/cue/${FIRST_ID}`;

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

/** `main` 裡每個看得到的按鈕與連結都要 ≥ 48×48。 */
async function expectControlsLarge(page: Page) {
  const controls = await page.getByRole('main').locator('a, button').all();
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) {
    if (!(await control.isVisible())) continue;
    const box = await control.boundingBox();
    if (box === null) throw new Error('control has no bounding box');
    expect(box.width).toBeGreaterThanOrEqual(47.99);
    expect(box.height).toBeGreaterThanOrEqual(47.99);
  }
}

/** 記下 SPA 導向的網址（路由器用 `history.pushState`）。 */
async function recordNavigation(page: Page) {
  await page.addInitScript(() => {
    const pushed: string[] = [];
    Object.assign(window, { __pushed: pushed });
    const original = window.history.pushState.bind(window.history);
    window.history.pushState = (data, unused, url) => {
      if (url !== undefined && url !== null) pushed.push(String(url));
      original(data, unused, url);
    };
  });
}

const pushed = (page: Page): Promise<string[]> => page.evaluate(() => (Reflect.get(window, '__pushed') as string[] | undefined) ?? []);

const manual = (page: Page) => page.getByRole('button', { name: '手動 +1' });
const switchButton = (page: Page) => page.getByRole('button', { name: '切換到無稿提示模式' });

async function startRecording(page: Page) {
  await page.getByRole('button', { name: '開始錄音' }).click();
  await expect(page.getByRole('button', { name: '停止後送出' })).toBeVisible();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.waitForTimeout(1500); // MediaRecorder 要有真的資料
}

test('(AC-T42-2) (AC-T42-3) (TC-10) diagnosis → retell → three passes → switch → cue (only the picked chunks) → submit → result route', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(EVENING);
  await recordNavigation(page);

  // 診斷頁勾 2 個語塊，再前往跟讀。
  await page.goto(DIAGNOSIS);
  const upgrade = page.getByRole('region', { name: '勾選要加入的語塊（最多 5 個）' });
  await upgrade.getByRole('checkbox').nth(0).check();
  await upgrade.getByRole('checkbox').nth(2).check();
  await page.getByRole('button', { name: '加入明天的新卡（2）' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已加入 2 個' })).toBeVisible();
  await page.getByRole('link', { name: '開始跟讀' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '跟讀 Senior 版' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${RETELL}$`, 'u'));

  // 勾選的語塊用粗底線標出（mock 的第 3 個語塊字面上不在任何 Senior 句裡，所以這裡只標得到第 0 個）；未滿 3 遍不能切換。
  await expect(page.getByRole('list', { name: 'Senior 版' }).locator('strong')).toHaveText(['spend my evenings']);
  await expect(page.getByText('0／3')).toBeVisible();
  await expect(switchButton(page)).toBeDisabled();
  await manual(page).click();
  await manual(page).click();
  await expect(page.getByText('2／3')).toBeVisible();
  await expect(switchButton(page)).toBeDisabled();
  await manual(page).click();
  await expect(page.getByText('3／3')).toBeVisible();
  await expect(page.getByText('3 遍完成，可以切換到無稿提示模式')).toBeVisible();
  await switchButton(page).click();

  // 無稿提示：只見勾選的 2 個語塊。
  await expect(page).toHaveURL(new RegExp(`${CUE}$`, 'u'));
  await expect(page.getByRole('heading', { level: 1, name: 'Tell me about a time you tracked down a hard fault.' })).toBeVisible();
  const chunks = page.getByRole('list', { name: '升級語塊' }).getByRole('listitem');
  await expect(chunks).toHaveText(['spend my evenings', 'practice every day']);
  await expect(page.getByText('keep my speaking sharp')).toHaveCount(0);

  await startRecording(page);
  await page.getByRole('button', { name: '停止後送出' }).click();
  await expect.poll(() => pushed(page)).toContain(`/evening/result/${NO_SCRIPT_ID}`);
});

test('(AC-T42-3) (TC-3) nothing picked: the cue page shows no chunk list', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(EVENING);
  await page.goto(`${CUE}?evpicked=none`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('list', { name: '升級語塊' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '開始錄音' })).toBeVisible();
});

test('(AC-T42-6) (TC-6) /chunks failing shows the reason with 重試; retrying goes to the result route', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(EVENING);
  await recordNavigation(page);
  await page.goto(`${CUE}?evpicked=0,2&evchunks=fail`);
  await startRecording(page);
  await page.getByRole('button', { name: '停止後送出' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('這次還沒算出語塊命中')).toBeVisible();
  expect(await pushed(page)).not.toContain(`/evening/result/${NO_SCRIPT_ID}`);
  await page.getByRole('button', { name: '重試' }).click();
  await expect.poll(() => pushed(page)).toContain(`/evening/result/${NO_SCRIPT_ID}`);
});

test('(AC-T42-4) (TC-4) home: with a diagnosed first answer 開始跟讀 links to the retell page; with a failed one it links to /evening', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(EVENING);
  const events = 'checkins=evening.opened,evening.first_answer.completed,evening.rewrite_shadow.completed';
  await page.goto(`/?${events}&evfirst=diagnosed`);
  const link = page.getByRole('link', { name: '開始跟讀' }).first();
  await expect(link).toHaveAttribute('href', RETELL);
  await expect(page.getByText('跟讀改寫還沒開放。')).toHaveCount(0);
  await page.goto(`/?${events}&evfirst=failed`);
  await expect(page.getByRole('link', { name: '開始跟讀' }).first()).toHaveAttribute('href', '/evening');
});

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T42-7) (TC-7) ${scheme} at ${String(width)}: retell and cue pages fit, controls ≥ 48px, layout follows the width`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(EVENING);
      const wide = width >= 900;

      await page.goto(`${RETELL}?evpicked=0,2`);
      await expect(page.getByRole('heading', { level: 1, name: '跟讀 Senior 版' })).toBeVisible();
      await noHorizontalScroll(page);
      await expectControlsLarge(page);
      const main = await page.getByRole('region', { name: 'Senior 版全文' }).boundingBox();
      const rail = await page.getByRole('complementary', { name: '提示' }).boundingBox();
      const bar = await switchButton(page).locator('xpath=..').boundingBox();
      if (main === null || rail === null || bar === null) throw new Error('missing boxes');
      if (wide) {
        expect(rail.x).toBeGreaterThan(main.x + main.width - 1); // 主欄＋右欄
        expect(Math.round(rail.width)).toBeLessThanOrEqual(340);
      } else {
        expect(rail.y).toBeGreaterThan(main.y + main.height - 1); // 單欄
        expect(Math.round(bar.y + bar.height)).toBe(height); // 控制列固定在底部
      }
      for (let i = 0; i < 3; i += 1) await manual(page).click();
      await expect(switchButton(page)).toBeEnabled();
      await noHorizontalScroll(page);

      await page.goto(`${CUE}?evpicked=0,2`);
      await expect(page.getByRole('list', { name: '升級語塊' })).toBeVisible();
      await noHorizontalScroll(page);
      await expectControlsLarge(page);
      await startRecording(page);
      await noHorizontalScroll(page);
      await expectControlsLarge(page);
      const stop = await page.getByRole('button', { name: '停止後送出' }).locator('xpath=..').boundingBox();
      if (stop === null) throw new Error('missing stop bar');
      if (!wide) expect(Math.round(stop.y + stop.height)).toBe(height);
    });
  }
}

test('(AC-T42-8) (TC-8) the recording dot only moves when motion is allowed; the count is readable as a status', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.clock.setFixedTime(EVENING);
  const animationOfDot = (): Promise<string> =>
    page.locator('[class*="recDot"]').evaluate((el) => getComputedStyle(el).animationName);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(CUE);
  await startRecording(page);
  expect(await animationOfDot()).toBe('none');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await animationOfDot()).not.toBe('none');

  await page.goto(RETELL);
  const count = page.getByRole('status', { name: '跟讀次數' });
  await expect(count).toHaveText('已跟讀 0／3 遍');
  await manual(page).click();
  await expect(count).toHaveText('已跟讀 1／3 遍');
});
