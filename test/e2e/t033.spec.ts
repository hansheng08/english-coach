import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

// T-033：中午複習頁（mock 建置，不連任何後端）。25 張的順序固定：第 1 張模式 B、第 2 張選項題、第 3 張自行回想。
const TOTAL = 25;
const GOLD = 'rgb(242, 193, 78)';

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

const SCHEMES = ['light', 'dark'] as const;

const title = (page: Page) => page.getByRole('heading', { level: 1 });
const css = (locator: Locator, property: string) => locator.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property);

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('element has no bounding box');
  return box;
}

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

async function expectControlsLarge(page: Page) {
  for (const button of await page.getByRole('main').getByRole('button').all()) {
    const box = await boxOf(button);
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.height).toBeGreaterThanOrEqual(48);
  }
}

/** 目前這張卡不管是哪種題型都答完並自評「秒答」；模式 B 隨便排（答錯也可以自評）。呼叫前先等頁首換成這張。 */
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

async function answerCards(page: Page, from: number, to: number, total: number) {
  for (let i = from; i < to; i += 1) {
    await expect(title(page)).toHaveText(`中午｜複習 ${String(i + 1)}／${String(total)}`);
    await answerCurrent(page);
  }
}

test('(AC-T33-6) (TC-9) after 8 answers a reload continues from card 9', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/noon');
  await answerCards(page, 0, 8, TOTAL);
  await expect(title(page)).toHaveText(`中午｜複習 9／${String(TOTAL)}`);
  await page.reload();
  await expect(title(page)).toHaveText(`中午｜複習 9／${String(TOTAL)}`);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '8');
});

test('(AC-T33-9) (TC-12) answering all 25 cards never calls getUserMedia and loads no recording chunk', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const counter = { calls: 0 };
    Object.defineProperty(window, '__gum', { value: counter });
    const devices = navigator.mediaDevices as MediaDevices | undefined;
    if (devices === undefined) return;
    const original = devices.getUserMedia.bind(devices);
    Object.defineProperty(devices, 'getUserMedia', {
      configurable: true,
      value: (constraints?: MediaStreamConstraints) => {
        counter.calls += 1;
        return original(constraints);
      },
    });
  });
  const urls: string[] = [];
  page.on('request', (request) => {
    urls.push(request.url());
  });
  await page.goto('/noon');
  await expect(page.getByText('不用出聲・不需要麥克風')).toBeVisible();
  await answerCards(page, 0, TOTAL, TOTAL);
  await expect(page.getByText('今天的複習都答完了')).toBeVisible();
  const calls = await page.evaluate(() => {
    const counter: unknown = Reflect.get(window, '__gum');
    return typeof counter === 'object' && counter !== null && 'calls' in counter ? Number(counter.calls) : -1;
  });
  expect(calls).toBe(0);
  expect(urls.filter((url) => /record|recorder|mediarecorder/iu.test(url))).toEqual([]);
});

test('(AC-T33-7) (AC-T33-8) (TC-15) ?noon=short shows "only 18" with 14／4／0, and makes no request outside the origin', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const foreign: string[] = [];
  page.on('request', (request) => {
    const { hostname, protocol } = new URL(request.url());
    if (protocol.startsWith('http') && hostname !== 'localhost' && hostname !== '127.0.0.1') foreign.push(request.url());
  });
  await page.goto('/noon?noon=short');
  await expect(page.getByText('今天只有 18 張')).toBeVisible();
  await expect(title(page)).toHaveText('中午｜複習 1／18');
  await expect(page.getByText('到期舊卡 14')).toBeVisible();
  await expect(page.getByText('新卡 4')).toBeVisible();
  await expect(page.getByText('種子庫剩餘 0 條')).toBeVisible();
  expect(foreign).toEqual([]);
});

test('(AC-T33-7) (TC-15) ?scenario=empty is the zero-card screen with the completed card', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/noon?scenario=empty');
  await expect(title(page)).toHaveText('中午｜複習 0／0');
  await expect(page.getByText('今天只有 0 張')).toBeVisible();
  await expect(page.getByText('中午這段算完成了')).toBeVisible();
  await expect(page.getByText('種子庫剩餘 0 條').first()).toBeVisible();
  await noHorizontalScroll(page);
});

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    test(`(AC-T33-10) (TC-13) ${scheme} at ${String(width)}: layout, no sideways scroll, controls ≥ 48×48 on all three question types`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.goto('/noon');
      const wide = width >= 900;
      for (let i = 0; i < 3; i += 1) {
        await expect(title(page)).toHaveText(`中午｜複習 ${String(i + 1)}／${String(TOTAL)}`);
        await noHorizontalScroll(page);
        const rail = page.getByRole('complementary');
        if (wide) {
          await expect(rail).toBeVisible();
          expect((await boxOf(rail)).width).toBe(340);
        } else {
          await expect(rail).toHaveCount(0);
        }
        // 選項題（第 2 張）要選了以後才有底部動作列；其他兩種一開始就有。
        if (i === 1) {
          await expectControlsLarge(page);
          await page.getByRole('list', { name: '選項' }).getByRole('button').first().click();
        }
        const bar = page.locator('[class*="actionbar"]');
        await expect(bar).toBeVisible();
        if (wide) {
          expect(await css(bar, 'position')).toBe('static');
        } else {
          expect(await css(bar, 'position')).toBe('fixed');
          const box = await boxOf(bar);
          expect(Math.round(box.y + box.height)).toBe(height);
        }
        await expectControlsLarge(page);
        if (i === 1) await page.getByRole('button', { name: /秒答/u }).click();
        else await answerCurrent(page);
      }
    });
  }
}

for (const { width, height } of VIEWPORTS) {
  test(`(AC-T33-14) (TC-17) home noon link is ≥ 48×48 at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const link = page.getByRole('link', { name: /^複習 25 張字卡/u });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', '/noon');
    const box = await boxOf(link);
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.height).toBeGreaterThanOrEqual(48);
  });
}

for (const scheme of SCHEMES) {
  test(`(AC-T33-11) (TC-14) ${scheme} at 1280: gold only on the primary action and progress; one status region; no animations when reduced`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.goto('/noon');
    await expect(title(page)).toHaveText(`中午｜複習 1／${String(TOTAL)}`);
    await expect(page.getByRole('status')).toHaveCount(1);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    const goldClasses = await page.evaluate((gold) => {
      return [...document.querySelectorAll('main *, aside *')]
        .filter((el) => getComputedStyle(el).backgroundColor === gold)
        .map((el) => el.className);
    }, GOLD);
    expect(goldClasses.length).toBeGreaterThan(0);
    for (const name of goldClasses) expect(name).toMatch(/primary|meterFill/u);
    const bodyBg = await css(page.locator('body'), 'background-color');
    expect(bodyBg).toBe(scheme === 'dark' ? 'rgb(10, 20, 32)' : 'rgb(244, 245, 247)');
  });
}
