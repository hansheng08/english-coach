import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

// mock 建置（`?gen=` 見 apps/web/src/api/mock/fixtures/generate/data.ts）：chunk 約 1 秒、其餘約 3 秒；不寫固定等待，用 Playwright 的自動等待。
const SLOW = { timeout: 12_000 } as const;

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

const THEMES = [
  { scheme: 'light', savedBg: '#E3F3EA', alreadyBg: '#EEF0F3' },
  { scheme: 'dark', savedBg: '#12301F', alreadyBg: '#0E1926' },
] as const;

function rgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${String((n >> 16) & 255)}, ${String((n >> 8) & 255)}, ${String(n & 255)})`;
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('element has no bounding box');
  return box;
}

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

const input = (page: Page) => page.getByRole('textbox');
const generate = (page: Page) => page.getByRole('button', { name: '產生字卡' });

async function start(page: Page, search = '', text = 'ramp up') {
  await page.goto(`/cards/new${search}`);
  await input(page).fill(text);
  await generate(page).click();
}

test('(AC-T34-5) (TC-7) the chunk and its meaning show first with a playable speak button; the main button is disabled until the rest arrives', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { speak: () => undefined } });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: class { text = ''; lang = ''; constructor(t: string) { this.text = t; } } });
  });
  await start(page);
  await expect(page.getByText('（預覽）假的中文意思')).toBeVisible();
  await expect(page.getByRole('button', { name: /播放 ramp up 的發音/u })).toBeEnabled();
  await expect(page.getByText('正在補例句和同義替換（8 秒內）')).toBeVisible();
  await expect(page.getByRole('button', { name: '補齊後才能加入' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '加入字卡' })).toBeVisible(SLOW);
  await expect(page.getByText(/加入後是 Collected/u)).toBeVisible();
  await expect(page.getByText('mock synonym one')).toBeVisible();
});

test('(AC-T34-6) (TC-8) only the chunk then a timeout: the "8 秒內沒有產生。" lines and "先加入字卡"', async ({ page }) => {
  await start(page, '?gen=partial');
  await expect(page.getByText('8 秒內沒有產生。')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.getByRole('button', { name: '先加入字卡' })).toBeVisible();
  await expect(page.getByRole('button', { name: '重新產生' })).toBeVisible();
});

test('(AC-T34-6) (TC-8) no chunk at all: the error card, a link to /settings#providers, and the input stays', async ({ page }) => {
  await start(page, '?gen=fail');
  await expect(page.getByRole('heading', { name: '沒有產生字卡' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('免費額度用完');
  await expect(page.getByRole('link', { name: '到設定改用其他供應商' })).toHaveAttribute('href', '/settings#providers');
  await expect(input(page)).toHaveValue('ramp up');
});

test('(AC-T34-7) (TC-9) adding shows the green banner, clears the input, returns focus and adds one recent row; adding the same chunk again shows the "已收藏" line and no new row', async ({ page }) => {
  await start(page, '', 'cut corners');
  await page.getByRole('button', { name: '加入字卡' }).click(SLOW);
  await expect(page.getByRole('status').filter({ hasText: '已加入字卡（Collected）' })).toBeVisible();
  await expect(input(page)).toHaveValue('');
  await expect(input(page)).toBeFocused();
  const rail = page.getByRole('complementary');
  await expect(rail.getByRole('listitem')).toHaveCount(1);

  await input(page).fill('cut corners');
  await generate(page).click();
  await page.getByRole('button', { name: '加入字卡' }).click(SLOW);
  await expect(page.getByRole('status').filter({ hasText: '已經在你的字卡裡了，這次沒有再新增一張。' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(rail.getByRole('listitem')).toHaveCount(1);
});

test('(AC-T34-7) (TC-9) "先加入字卡" after a partial stream still adds the card', async ({ page }) => {
  await start(page, '?gen=partial', 'cut corners');
  await page.getByRole('button', { name: '先加入字卡' }).click({ timeout: 15_000 });
  await expect(page.getByRole('status').filter({ hasText: '已加入字卡（Collected）' })).toBeVisible();
});

test('(AC-T34-10) (TC-12) the entry on the desktop noon rail and in the home "隨時可用" panel; the panel title says it is not a step', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/noon');
  await page.getByRole('complementary').getByRole('link', { name: '新增字卡' }).click();
  await expect(page).toHaveURL(/\/cards\/new$/u);

  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  const panel = page.getByRole('region', { name: '隨時可用' });
  await expect(panel.getByText('不算步驟，不影響打勾與連續')).toBeVisible();
  await panel.getByRole('link', { name: /新增字卡/u }).click();
  await expect(page).toHaveURL(/\/cards\/new$/u);
});

test('(AC-T34-10) (TC-12) the entry stays usable when the plan is not ready', async ({ page }) => {
  await page.goto('/?scenario=prep-pending');
  await page.getByRole('region', { name: '隨時可用' }).getByRole('link', { name: /新增字卡/u }).click();
  await expect(page).toHaveURL(/\/cards\/new$/u);
});

for (const { width, height } of VIEWPORTS) {
  test(`(AC-T34-11) (TC-13) at ${String(width)}: no horizontal scroll in the input, streaming, ready and saved states; controls are at least 48x48`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/cards/new');
    await noHorizontalScroll(page);
    for (const chip of await page.getByRole('list', { name: '範例' }).getByRole('button').all()) {
      const box = await boxOf(chip);
      expect(box.width).toBeGreaterThanOrEqual(48);
      expect(box.height).toBeGreaterThanOrEqual(48);
    }
    await input(page).fill('我想說「先別下結論」，這是一段很長很長很長很長很長很長很長很長的輸入文字');
    await generate(page).click();
    await expect(page.getByRole('button', { name: '補齊後才能加入' })).toBeVisible();
    await noHorizontalScroll(page);
    const add = page.getByRole('button', { name: '加入字卡' });
    await expect(add).toBeVisible(SLOW);
    await noHorizontalScroll(page);
    const box = await boxOf(add);
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.width).toBeGreaterThanOrEqual(48);
    await add.click();
    await expect(page.getByRole('status').filter({ hasText: '已加入字卡' })).toBeVisible();
    await noHorizontalScroll(page);

    const main = await boxOf(page.getByRole('main'));
    const rail = await boxOf(page.getByRole('complementary'));
    if (width >= 900) {
      expect(rail.x).toBeGreaterThanOrEqual(main.x + main.width);
      expect(Math.round(rail.width)).toBe(340);
    } else {
      expect(rail.y).toBeGreaterThanOrEqual(main.y + main.height - 1);
    }
  });
}

test('(AC-T34-12) (TC-14) under reduced motion nothing animates and the failure reason is a role=alert', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page);
  await expect(page.getByRole('button', { name: '補齊後才能加入' })).toBeVisible();
  const running = await page.evaluate(() => document.getAnimations().length);
  expect(running).toBe(0);
  await page.goto('/cards/new?gen=fail');
  await input(page).fill('ramp up');
  await generate(page).click();
  await expect(page.getByRole('alert')).toBeVisible();
});

for (const theme of THEMES) {
  test(`(AC-T34-12) (TC-14) ${theme.scheme}: the saved banner uses the good-soft token and the "已收藏" line the sunken token`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.emulateMedia({ colorScheme: theme.scheme, reducedMotion: 'reduce' });
    await start(page, '', 'cut corners');
    await page.getByRole('button', { name: '加入字卡' }).click(SLOW);
    const saved = page.getByRole('status').filter({ hasText: '已加入字卡（Collected）' });
    await expect(saved).toHaveCSS('background-color', rgb(theme.savedBg));
    await input(page).fill('cut corners');
    await generate(page).click();
    await page.getByRole('button', { name: '加入字卡' }).click(SLOW);
    const already = page.getByRole('status').filter({ hasText: '已經在你的字卡裡了' });
    await expect(already).toHaveCSS('background-color', rgb(theme.alreadyBg));
  });
}
