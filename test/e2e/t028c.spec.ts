import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

// T-028c：麥克風被拒、語音沒有載入（mock 建置，不連任何後端、不碰真麥克風與真喇叭）。
// 麥克風與 `<audio>.play()` 由 init script 換成假的：麥克風回 `NotAllowedError`；
// 播放在 `?play=ok` 時立刻播完（讓跟唸列走到「麥克風被拒」），`?play=fail` 時丟錯（讓它走到「語音沒有載入」）。
// axe（wcag22aa）需要 `@axe-core/playwright`，專案沒有這個依賴、本單不得新增；缺口寫在 docs/reports/T-028c.md。

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;
const MORNING = new Date('2026-11-29T08:00:00+08:00');

async function stubMedia(page: Page, play: 'ok' | 'fail') {
  await page.addInitScript((mode: 'ok' | 'fail') => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) },
    });
    HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
      if (mode === 'fail') return Promise.reject(new DOMException('blocked', 'NotAllowedError'));
      window.setTimeout(() => {
        this.dispatchEvent(new Event('ended'));
      }, 20);
      return Promise.resolve();
    };
  }, play);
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

// D-1：跟唸列變高（語音失敗、麥克風被拒）時，收錄卡抬到跟唸列上方、不蓋住它。
for (const { width, height } of VIEWPORTS.filter((v) => v.width < 900)) {
  for (const mode of ['fail', 'ok'] as const) {
    test(`(AC-T28-22) (AC-T28-23) (TC-5) ${mode === 'fail' ? 'voice failure' : 'mic denied'} at ${String(width)}: the collect card stays above the say bar`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.clock.setFixedTime(MORNING);
      await stubMedia(page, mode);
      await page.goto('/morning');
      await expect(page.getByText('早上｜第 1 步，共 2 步')).toBeVisible();
      const say = page.locator('[data-phase]').first();
      await say.getByRole('button', { name: '播放下一句' }).click();
      // T-072：預設播完不自動開麥，按「開始跟唸」才要麥克風（被拒才出現麥克風提示）。
      if (mode === 'ok') await say.getByRole('button', { name: '開始跟唸' }).click();
      await expect(say).toContainText(mode === 'fail' ? '這句的語音沒有載入。' : '麥克風沒開，改用「手動 +1」計次。');

      await page.evaluate(() => {
        const root = document.querySelector('[data-sentence]')?.parentElement;
        if (!root) throw new Error('no article text');
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          const text = node.textContent ?? '';
          if (node.parentElement?.closest('button') || !/[A-Za-z]{5,}/u.test(text)) continue;
          const at = text.search(/[A-Za-z]{5,}/u);
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 5);
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(range);
          document.dispatchEvent(Object.assign(new Event('pointerup'), { pointerType: 'touch' }));
          return;
        }
        throw new Error('no selectable text');
      });
      const panel = page.getByRole('dialog', { name: '反白的詞句' });
      await panel.getByRole('button', { name: '＋ 收錄' }).click();
      const bar = page.locator('[data-phase]').first();
      await expect(bar).toBeVisible();
      await expect(bar).toContainText(mode === 'fail' ? '這句的語音沒有載入。' : '麥克風沒開');
      await expect.poll(async () => {
        const [p, s] = [await box(page.locator('[data-placement="bar"]')), await box(bar)];
        return p.y + p.height <= s.y + 0.5;
      }).toBe(true);
      await noHorizontalScroll(page);
    });
  }
}

for (const scheme of SCHEMES) {
  for (const { width, height } of VIEWPORTS) {
    for (const reducedMotion of ['reduce', 'no-preference'] as const) {
      const label = `${scheme} ${reducedMotion} at ${String(width)}`;

      test(`(AC-T28-19) (AC-T28-21) (AC-T28-23) (TC-5) ${label}: mic denied shows the notice, link ≥ 48px, help sheet position`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme: scheme, reducedMotion });
        await page.clock.setFixedTime(MORNING);
        await stubMedia(page, 'ok');
        await page.goto('/morning');
        await expect(page.getByText('早上｜第 1 步，共 2 步')).toBeVisible();

        const say = page.locator('[data-phase]').first();
        await say.getByRole('button', { name: '播放下一句' }).click();
        await say.getByRole('button', { name: '開始跟唸' }).click(); // T-072：預設手動開始，按了才要麥克風
        await expect(say).toContainText('麥克風沒開，改用「手動 +1」計次。');
        await expect(page).toHaveURL(/\/morning$/u);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await noHorizontalScroll(page);

        const play = say.getByRole('button', { name: '播放下一句' });
        const plus = say.getByRole('button', { name: /^手動 \+1：/ });
        const link = say.getByRole('button', { name: '怎麼開麥克風' });
        const [playBox, plusBox, linkBox] = [await box(play), await box(plus), await box(link)];
        expect(linkBox.height).toBeGreaterThanOrEqual(47.99);
        for (const b of [playBox, plusBox, linkBox]) {
          expect(b.x).toBeGreaterThanOrEqual(-0.5);
          expect(b.x + b.width).toBeLessThanOrEqual(width + 0.5);
        }
        expect(Math.abs(playBox.y - plusBox.y)).toBeLessThan(2); // 兩顆按鈕並排、不換行

        await link.click();
        const dialog = page.getByRole('dialog', { name: '怎麼開麥克風' });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('heading', { name: '怎麼開麥克風' })).toBeFocused();
        const d = await box(dialog);
        expect(d.x).toBeGreaterThanOrEqual(-0.5);
        expect(d.x + d.width).toBeLessThanOrEqual(width + 0.5);
        if (width >= 900) {
          expect(Math.abs(d.x + d.width / 2 - width / 2)).toBeLessThan(2); // 電腦：置中
          expect(d.y).toBeGreaterThan(0);
        } else {
          expect(Math.abs(d.y + d.height - height)).toBeLessThan(2); // 手機：貼底
        }
        const done = dialog.getByRole('button', { name: '知道了' });
        expect((await box(done)).height).toBeGreaterThanOrEqual(47.99);
        await noHorizontalScroll(page);
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(link).toBeFocused();
      });

      test(`(AC-T28-22) (AC-T28-23) (TC-5) ${label}: voice failure shows the reason, 再試一次 and 手動 +1 stay usable`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme: scheme, reducedMotion });
        await page.clock.setFixedTime(MORNING);
        await stubMedia(page, 'fail');
        await page.goto('/morning');
        await expect(page.getByText('早上｜第 1 步，共 2 步')).toBeVisible();

        const say = page.locator('[data-phase]').first();
        await say.getByRole('button', { name: '播放下一句' }).click();
        await expect(say).toContainText('這句的語音沒有載入。');
        await expect(say).toContainText('發生未預期的錯誤。');
        await noHorizontalScroll(page);

        const retry = say.getByRole('button', { name: /再試一次/u });
        const plus = say.getByRole('button', { name: /^手動 \+1：/ });
        const [retryBox, plusBox] = [await box(retry), await box(plus)];
        expect(retryBox.height).toBeGreaterThanOrEqual(47.99);
        expect(plusBox.height).toBeGreaterThanOrEqual(47.99);
        for (const b of [retryBox, plusBox]) {
          expect(b.x).toBeGreaterThanOrEqual(-0.5);
          expect(b.x + b.width).toBeLessThanOrEqual(width + 0.5);
          expect(b.y + b.height).toBeLessThanOrEqual(height + 0.5);
        }
        expect(Math.abs(retryBox.y - plusBox.y)).toBeLessThan(2);

        await plus.click();
        await expect(say.getByRole('button', { name: /^手動 \+1：.*目前跟唸 1／2/u })).toBeVisible();
        await noHorizontalScroll(page);
      });
    }
  }
}
