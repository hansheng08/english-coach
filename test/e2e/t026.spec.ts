import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// T-026：首頁「今日任務」與早上閱讀頁（mock 建置，不連任何後端）。時間用 Playwright 的 clock，不寫固定等待。
// 打卡情境用 `?checkins=<時段>.<步驟>.<狀態>,…`；`opened` 可省略步驟（`morning.opened`）。

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;

const MORNING = new Date('2026-11-29T08:00:00+08:00');
const EVENING = new Date('2026-11-29T21:30:00+08:00');

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

/** `main` 裡每個按鈕與連結（含 `aria-disabled` 的）都要 ≥ 48×48。 */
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

const top = async (locator: ReturnType<Page['locator']>): Promise<number> => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('no bounding box');
  return Math.round(box.y);
};

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T26-12) (AC-T26-8) (TC-20) ${scheme} at ${String(width)}: home and reading page fit, controls ≥ 48×48, layout follows the width`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(MORNING);
      const wide = width >= 900;

      await page.goto('/?checkins=morning.opened,morning.reading.completed');
      await expect(page.getByRole('heading', { level: 3, name: '早上 07:30 開始' })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('早安');
      await noHorizontalScroll(page);
      await expectControlsLarge(page);
      const titles = [
        page.getByRole('heading', { level: 3, name: '早上 07:30 開始' }),
        page.getByRole('heading', { level: 3, name: '中午 12:30 開始' }),
        page.getByRole('heading', { level: 3, name: '晚上 21:00 開始' }),
      ];
      const tops = await Promise.all(titles.map((t) => top(t)));
      if (wide) expect(new Set(tops).size).toBe(1);
      else expect(tops[0] ?? 0).toBeLessThan(tops[1] ?? 0);

      await page.goto('/morning');
      await expect(page.getByText('早上｜第 1 步，共 2 步')).toBeVisible();
      await noHorizontalScroll(page);
      await expectControlsLarge(page);
      const article = await page.getByRole('article').boundingBox();
      const rail = await page.getByRole('complementary', { name: '語塊' }).boundingBox();
      if (article === null || rail === null) throw new Error('missing article or rail');
      if (wide) {
        expect(rail.x).toBeGreaterThanOrEqual(article.x + article.width - 1);
        expect(Math.round(rail.width)).toBe(340);
      } else {
        expect(rail.y).toBeGreaterThanOrEqual(article.y + article.height - 1);
      }
    });
  }
}

test.describe('on a touch phone', () => {
  test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

  test('(AC-T26-12) (TC-21) no keyboard hint is shown', async ({ page }) => {
    await page.clock.setFixedTime(EVENING);
    await page.goto('/?checkins=evening.opened');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('晚安');
    await expect(page.locator('kbd')).toHaveCount(0);
    await expect(page.getByText(/^R$/u)).toHaveCount(0);
  });
});

test.describe('with a mouse', () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false });

  test('(AC-T26-12) (AC-T26-8) (TC-21) no hint for 開始錄音 while it is not open, and pressing R does nothing', async ({ page }) => {
    await page.clock.setFixedTime(EVENING);
    await page.goto('/');
    const start = page.getByRole('button', { name: '開始錄音' }).first();
    await expect(start).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('kbd')).toHaveCount(0);
    await page.keyboard.press('r');
    await page.keyboard.press('R');
    await start.click({ force: true });
    await expect(page).toHaveURL(/\/$/u);
    await expect(page.getByText(/23:59/u)).toHaveCount(0);
  });

  test('(AC-T26-20) (TC-33) (AC-T26-21) (TC-34) forcing a click on the not-open 開始錄音 stays on the root and shows no hint', async ({ page }) => {
    await page.clock.setFixedTime(EVENING);
    await page.goto('/');
    const start = page.getByRole('button', { name: '開始錄音' }).first();
    await expect(start).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('kbd')).toHaveCount(0);
    await page.keyboard.press('r');
    await page.keyboard.press('R');
    await start.click({ force: true });
    await expect(page).toHaveURL(/\/$/u);
    await expect(page.getByText(/23:59/u)).toHaveCount(0);
  });
});

test('(AC-T26-13) (TC-22) reduced motion: nothing animates; prep card is a status, the failure reason is an alert', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(MORNING);
  await page.goto('/?scenario=prep-pending');
  await expect(page.getByRole('heading', { level: 2, name: '今天的素材還在準備' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('每 5 秒一次');
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);

  await page.goto('/?noon=list-failed');
  await expect(page.getByRole('heading', { level: 2, name: '今天的素材沒備好' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('中午的字卡名單還沒備好。');
});

for (const scheme of SCHEMES) {
  test(`(AC-T26-13) (AC-T26-8) (TC-22) ${scheme}: the not-open sentence in the focus card uses on-hero-2`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.clock.setFixedTime(EVENING);
    await page.goto('/?checkins=evening.opened');
    const hero = page.getByRole('heading', { level: 2, name: '第 1 步：錄音回答' }).locator('xpath=..');
    const note = hero.getByText('晚上作答還沒開放。');
    await expect(note).toBeVisible();
    const [actual, expected] = await Promise.all([
      note.evaluate((el) => getComputedStyle(el).color),
      page.evaluate(() => {
        const probe = document.createElement('div');
        probe.style.color = 'var(--color-on-hero-2)';
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      }),
    ]);
    expect(actual).toBe(expected);
  });
}

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T26-18) (TC-31) ${scheme} at ${String(width)}: waiting rows while the plan is pending`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(MORNING);
      await page.goto('/?scenario=prep-pending');
      const morningHead = page.getByRole('heading', { level: 3, name: '早上 07:30 開始' });
      await expect(morningHead).toBeVisible();
      const morning = page.getByRole('region', { name: '早上 07:30 開始' });
      const evening = page.getByRole('region', { name: '晚上 21:00 開始' });
      await expect(morning.locator('a')).toHaveCount(0);
      await expect(evening.locator('a')).toHaveCount(0);
      await expect(morning.locator('[data-state="wait"]')).toHaveCount(2);
      await expect(evening.locator('[data-state="wait"]')).toHaveCount(3);
      await noHorizontalScroll(page);
      for (const row of await morning.getByRole('button').all()) {
        const box = await row.boundingBox();
        if (box === null) throw new Error('row has no bounding box');
        expect(box.height).toBeGreaterThanOrEqual(47.99);
      }
      const tops = await Promise.all(
        ['早上 07:30 開始', '中午 12:30 開始', '晚上 21:00 開始'].map((n) => top(page.getByRole('heading', { level: 3, name: n }))),
      );
      if (width >= 900) expect(new Set(tops).size).toBe(1);
      else expect(tops[0] ?? 0).toBeLessThan(tops[1] ?? 0);
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    });
  }
}

test('(AC-T26-9) (AC-T26-11) (TC-16) the reading page opens a chunk sheet; going back to today keeps the morning step', async ({ page }) => {
  await page.clock.setFixedTime(MORNING);
  await page.goto('/');
  await page.getByRole('link', { name: '開始閱讀' }).click();
  await expect(page).toHaveURL(/\/morning$/u);
  await page.getByRole('button', { name: 'ramp up' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'ramp up' })).toBeVisible();
  await expect(dialog.getByText('加快、逐步增加')).toBeVisible();
  await page.getByRole('button', { name: '關閉' }).click();
  await page.getByRole('link', { name: '返回今天' }).click();
  await expect(page.getByRole('link', { name: '繼續閱讀' })).toBeVisible();
});

test('(AC-T26-10) (TC-17) the fallback article scenario shows the old-article note', async ({ page }) => {
  await page.clock.setFixedTime(MORNING);
  await page.goto('/morning?scenario=fallback-article');
  await expect(page.getByText('今天沒有新文章，這是 11/24 的文章')).toBeVisible();
  await expect(page.getByText(/今天輪到/u)).toHaveCount(0);
});
