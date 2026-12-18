import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T-042b：晚上結果頁與 M2 里程碑。mock 建置（不連任何後端、不打真供應商）。
// 里程碑「只出現一次」記在伺服器的 `settings.ui.m2_seen`；mock 的記憶體每個瀏覽器 context 各一份，
// 所以「第二個 context 再開」用 `?m2seen=15` 帶入第一個 context 已送出的值。

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;
const EVENING = new Date('2026-11-29T21:30:00+08:00');
const NO_SCRIPT_ID = '00000000-0000-4000-8000-000000000e02';
const RESULT = `/evening/result/${NO_SCRIPT_ID}`;
const ALL_DONE =
  'checkins=morning.opened,morning.reading.completed,morning.shadowing.completed,noon.opened,noon.cards.completed,evening.opened,evening.first_answer.completed,evening.rewrite_shadow.completed';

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

const milestone = (page: Page) => page.getByRole('status', { name: 'Mastered 跨過 15 個' });

test('(AC-T42-12) (AC-T42-10) (TC-18) the result page lists every chunk; the 15 milestone shows once and a second browser context no longer shows it', async ({ page, browser }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(EVENING);
  const query = `?${ALL_DONE}&evpicked=0,1,2&evhits=full,partial,none&evmastered=15`;
  await page.goto(`${RESULT}${query}`);
  await expect(page.getByRole('heading', { level: 1, name: '今天三段都完成了' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '目標語塊 1／3 講出' })).toBeVisible();
  await expect(page.getByText('這次沒講到，下次再試')).toHaveCount(2);
  await expect(milestone(page)).toBeVisible();
  await expect(page.getByText('M2 的目標是第 4 週 15 個。下一個刻度：第 12 週 60 個。')).toBeVisible();

  // 第二個 context：`m2_seen` 已有 15 → 不再出現，刻線仍是金色（`data-hit`）。
  const second = await browser.newContext({ viewport: { width: 412, height: 915 }, reducedMotion: 'reduce' });
  try {
    const other = await second.newPage();
    await other.clock.setFixedTime(EVENING);
    await other.goto(`${RESULT}${query}&m2seen=15`);
    await expect(other.getByRole('heading', { level: 2, name: '目標語塊 1／3 講出' })).toBeVisible();
    await expect(other.getByRole('region', { name: 'Mastered 語塊' }).locator('[data-tick="15"]')).toHaveAttribute('data-hit', 'true');
    await expect(milestone(other)).toHaveCount(0);
  } finally {
    await second.close();
  }
});

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T42-14) (TC-15) ${scheme} at ${String(width)}: single column below 900 (milestone after the streak card), two columns from 900 (milestone first in the rail), no horizontal scroll, controls ≥ 48px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(EVENING);
      await page.goto(`${RESULT}?${ALL_DONE}&evpicked=0,2&evmastered=15`);
      await expect(milestone(page)).toBeVisible();
      await noHorizontalScroll(page);
      await expectControlsLarge(page);

      const box = async (locator: ReturnType<Page['locator']>) => {
        const b = await locator.boundingBox();
        if (b === null) throw new Error('missing box');
        return b;
      };
      const hero = await box(page.getByRole('heading', { level: 1 }));
      const mile = await box(milestone(page));
      const chunks = await box(page.getByRole('region', { name: /^目標語塊/u }));
      const mastered = await box(page.getByRole('region', { name: 'Mastered 語塊' }));
      if (width >= 900) {
        expect(mile.x).toBeGreaterThan(chunks.x + chunks.width - 1); // 右欄
        expect(mastered.x).toBeGreaterThan(chunks.x + chunks.width - 1);
        expect(mile.y).toBeLessThan(mastered.y); // 里程碑在右欄最上面
        expect(Math.round(mile.width)).toBeLessThanOrEqual(340);
      } else {
        expect(hero.y).toBeLessThan(mile.y); // 單欄：streak 焦點卡 → 里程碑 → 語塊 → Mastered
        expect(mile.y).toBeLessThan(chunks.y);
        expect(chunks.y).toBeLessThan(mastered.y);
      }
    });
  }
}

test('(AC-T42-15) (TC-16) the milestone ruler only moves when motion is allowed', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.clock.setFixedTime(EVENING);
  const animationOfTick = (): Promise<string> => page.locator('[data-tick="15"]').evaluate((el) => getComputedStyle(el).animationName);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${RESULT}?${ALL_DONE}&evpicked=0&evmastered=15`);
  await expect(milestone(page)).toBeVisible();
  expect(await animationOfTick()).toBe('none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await animationOfTick()).not.toBe('none');
});
