import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

// T-040b：診斷頁的升級語塊清單（AC-16）。mock 建置，不連任何後端、不打真供應商。
// 假診斷固定 3 個語塊；mock 把勾選存在 sessionStorage，所以假時鐘換到隔天後重新載入，中午名單仍有它們。

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;
const EVENING = new Date('2026-11-29T21:30:00+08:00');
const NEXT_NOON = new Date('2026-11-30T12:00:00+08:00');
const DIAGNOSIS = '/evening/diagnosis/00000000-0000-4000-8000-000000000e01';
const OLD_CARDS = 15;
const NOON_TOTAL = 27; // 到期舊卡 15＋新卡 10＋勾選的 2

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

const rect = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('no bounding box');
  return box;
};

const upgrade = (page: Page) => page.getByRole('region', { name: '勾選要加入的語塊（最多 5 個）' });
const picks = (page: Page) => upgrade(page).getByRole('checkbox');
const confirmButton = (page: Page, n: number) => page.getByRole('button', { name: `加入明天的新卡（${String(n)}）` });

/** 有幾個 `position: fixed` 的元素（不含 dialog）和這個矩形重疊。 */
async function fixedOverlapping(page: Page, box: { x: number; y: number; width: number; height: number }): Promise<number> {
  return page.evaluate(
    (r0) =>
      [...document.querySelectorAll('body *')]
        .filter((el) => getComputedStyle(el).position === 'fixed')
        .filter((el) => !el.closest('[role="dialog"]'))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left < r0.x + r0.width && r.right > r0.x && r.top < r0.y + r0.height && r.bottom > r0.y;
        }).length,
    box,
  );
}

async function openDiagnosis(page: Page, query = '') {
  await page.clock.setFixedTime(EVENING);
  await page.goto(`${DIAGNOSIS}${query}`);
  await expect(page.getByRole('heading', { level: 1, name: '診斷' })).toBeVisible();
  await expect(upgrade(page)).toBeVisible();
}

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T40-11) (TC-10) ${scheme} at ${String(width)}: the checklist fits, controls ≥ 48px, layout follows the width, confirming works`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await openDiagnosis(page);
      await noHorizontalScroll(page);

      await expect(picks(page)).toHaveCount(3);
      for (const pick of await picks(page).all()) {
        expect((await rect(pick)).height).toBeGreaterThanOrEqual(47.99);
        expect((await rect(pick)).width).toBeGreaterThanOrEqual(47.99);
      }
      const button = confirmButton(page, 0);
      expect((await rect(button)).height).toBeGreaterThanOrEqual(47.99);

      const compare = await rect(page.getByRole('region', { name: '逐句對照' }));
      const list = await rect(upgrade(page));
      if (width >= 1280) {
        // 電腦：升級語塊在右欄
        expect(list.x).toBeGreaterThan(compare.x + compare.width - 1);
      } else {
        // 手機：清單在對照表下方，按鈕在清單下方
        expect(list.y).toBeGreaterThan(compare.y + compare.height - 1);
        const last = await rect(picks(page).last());
        expect((await rect(button)).y).toBeGreaterThan(last.y + last.height - 1);
      }

      await picks(page).first().check();
      await expect(confirmButton(page, 1)).toBeVisible();
      await page.keyboard.press('2');
      await expect(picks(page).nth(1)).toBeChecked();
      await confirmButton(page, 2).click();
      await expect(page.getByRole('status').filter({ hasText: '已加入 2 個' })).toBeVisible();
      await expect(confirmButton(page, 2)).toBeDisabled();
      await noHorizontalScroll(page);
    });
  }
}

test('(AC-T40-11) (TC-10) with motion allowed the checklist still works and has no horizontal scroll at 360', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDiagnosis(page);
  await picks(page).nth(2).check();
  await confirmButton(page, 1).click();
  await expect(page.getByRole('status').filter({ hasText: '已加入 1 個' })).toBeVisible();
  await noHorizontalScroll(page);
});

for (const width of [360, 412, 768] as const) {
  test(`(AC-T40-12) (TC-10) at ${String(width)}: the last item and the failed-confirm error card are not covered by any overlay`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openDiagnosis(page, '?evupgrade=fail');
    await picks(page).first().check();
    await confirmButton(page, 1).click();
    const card = page.getByRole('alert').locator('xpath=..');
    await expect(card).toBeVisible();
    await expect(picks(page).first()).toBeChecked();
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const last = await rect(picks(page).last());
    const errorBox = await rect(card);
    const buttonBox = await rect(confirmButton(page, 1));
    expect(await fixedOverlapping(page, last)).toBe(0);
    expect(await fixedOverlapping(page, errorBox)).toBe(0);
    expect(await fixedOverlapping(page, buttonBox)).toBe(0);
    // 沒有固定列：清單、錯誤卡、按鈕在頁面上依序排下來、互不重疊。
    expect(errorBox.y).toBeGreaterThanOrEqual(last.y + last.height - 0.5);
    expect(buttonBox.y).toBeGreaterThanOrEqual(errorBox.y + errorBox.height - 0.5);
    await noHorizontalScroll(page);
    // 可以再按確認，成功後錯誤卡消失、診斷內容還在。
    await confirmButton(page, 1).click();
    await expect(page.getByRole('status').filter({ hasText: '已加入 1 個' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('region', { name: '逐句對照' })).toBeVisible();
  });
}

/** 目前這張卡不管是哪種題型都答完並自評「秒答」；呼叫前先等頁首換成這張。 */
async function answerCurrent(page: Page) {
  const pool = page.getByRole('list', { name: '題庫' });
  const options = page.getByRole('list', { name: '選項' });
  if ((await pool.count()) > 0) {
    const tiles = pool.getByRole('button');
    while ((await tiles.count()) > 0) await tiles.first().click();
    await page.getByRole('button', { name: '檢查答案' }).click();
  } else if ((await options.count()) > 0) {
    await options.getByRole('button').first().click();
  } else {
    await page.getByRole('button', { name: '看答案' }).click();
  }
  await page.getByRole('button', { name: /秒答/u }).click();
}

test('(AC-T40-13) (TC-11) ticking two chunks tonight puts them first among the new cards in the next noon list', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openDiagnosis(page);
  await picks(page).nth(0).check();
  await picks(page).nth(2).check();
  await confirmButton(page, 2).click();
  await expect(page.getByRole('status').filter({ hasText: '已加入 2 個' })).toBeVisible();

  // 隔天中午：mock 重新載入，勾選的語塊排在新卡最前面。
  await page.clock.setFixedTime(NEXT_NOON);
  await page.goto('/noon');
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText(`中午｜複習 1／${String(NOON_TOTAL)}`);
  await expect(page.getByText('新卡 12')).toBeVisible();
  for (let i = 0; i < OLD_CARDS; i += 1) {
    await expect(title).toHaveText(`中午｜複習 ${String(i + 1)}／${String(NOON_TOTAL)}`);
    await answerCurrent(page);
  }
  // 第 16、17 張就是勾選的兩個（新卡裡 priority_new 的排在前面），不是種子新卡。
  await expect(title).toHaveText(`中午｜複習 16／${String(NOON_TOTAL)}`);
  await page.getByRole('button', { name: '看答案' }).click();
  await expect(page.getByText('spend my evenings', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: /秒答/u }).click();
  await expect(title).toHaveText(`中午｜複習 17／${String(NOON_TOTAL)}`);
  await page.getByRole('button', { name: '看答案' }).click();
  await expect(page.getByText('practice every day', { exact: true }).first()).toBeVisible();
});
