import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

const SCHEMES = ['light', 'dark'] as const;
const TAP_MIN = 48;

async function openSettings(page: Page, width: number, height: number, scheme: (typeof SCHEMES)[number] = 'light', search = '') {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  await page.goto(`/settings${search}`);
  await expect(page.getByRole('heading', { name: '複習間隔' })).toBeVisible();
}

for (const { width, height } of VIEWPORTS) {
  for (const scheme of SCHEMES) {
    test(`(AC-T20-12) (TC-19) ${String(width)} ${scheme}: no horizontal scroll, sections in order, controls are at least 48px`, async ({ page }) => {
      await openSettings(page, width, height, scheme);
      const { scrollWidth, innerWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
      await expect(page.getByRole('heading', { level: 2 })).toHaveText(['外觀', '時段開始時間', '複習間隔', '模型與供應商', '付費', '履歷', '帳號']);
      for (const control of await page.locator('main button, main select, main input:not([type="radio"]):not([type="checkbox"])').all()) {
        const box = await control.boundingBox();
        if (box === null) continue;
        expect(box.height).toBeGreaterThanOrEqual(TAP_MIN - 0.5);
      }
      const toc = page.getByRole('navigation', { name: '設定目錄' });
      if (width >= 900) {
        await expect(toc).toBeVisible();
        const content = await page.locator('section').first().boundingBox();
        expect(content?.width ?? 0).toBeLessThanOrEqual(640);
      } else {
        await expect(toc).toBeHidden();
      }
    });
  }
}

test('(AC-T20-8) (TC-12) 360: a bad interval is marked, summarized, focused; 還原預設 then 儲存 succeeds', async ({ page }) => {
  await openSettings(page, 360, 640);
  const second = page.getByLabel('第 2 階（天）');
  await second.fill('2');
  await page.locator('#srs').getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('要比第 1 階（3 天）長。')).toBeVisible();
  await expect(second).toHaveAttribute('aria-invalid', 'true');
  await expect(second).toBeFocused();
  await expect(page.getByRole('alert').filter({ hasText: '有 1 個欄位不符合規則，改好才能儲存。' })).toBeVisible();
  await page.locator('#srs').getByRole('button', { name: '還原預設', exact: true }).click();
  await expect(page.getByLabel('第 1 階（天）')).toHaveValue('3');
  await expect(second).toHaveValue('7');
  await expect(page.getByLabel('第 3 階之後（天）')).toHaveValue('14');
  await expect(page.getByLabel('忘記後（天）')).toHaveValue('1');
  await page.locator('#srs').getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('✓ 已儲存').first()).toBeVisible();
});

test('(AC-T20-9) (TC-14) 1280: choosing a model saves it; in the error scenario the choice goes back and the reason shows', async ({ page }) => {
  await openSettings(page, 1280, 800);
  const model = page.getByLabel('AI 模型');
  await model.selectOption('gemini-3.8-flash');
  await expect(page.getByText('✓ 已儲存').first()).toBeVisible();
  await expect(model).toHaveValue('gemini-3.8-flash');

  await openSettings(page, 1280, 800, 'light', '?scenario=error');
  await page.getByLabel('AI 模型').selectOption('gemini-3.8-flash');
  await expect(page.getByText(/沒有存成功/u)).toBeVisible();
  await expect(page.getByLabel('AI 模型')).toHaveValue('gemini-3.5-flash-lite');
});

test('(AC-T20-9) (AC-T67-8) (AC-T67-9) (TC-15) (TC-10) (TC-11) 1280: the default TTS is Gemini with 30 voices; Azure lists Ava and Andrew', async ({ page }) => {
  await openSettings(page, 1280, 800);
  const voice = page.getByLabel('聲音');
  await expect(voice.locator('option')).toHaveCount(30);
  await expect(voice).toHaveValue('gemini:Kore');
  await expect(voice.locator('option').first()).toHaveText('Zephyr（女聲）');
  await page.getByLabel('朗讀').selectOption('azure-speech');
  await expect(voice.locator('option')).toHaveText(['Ava（女聲）', 'Andrew（男聲）']);
  await expect(voice).toHaveValue('azure:en-US-AvaNeural');
  await page.getByLabel('朗讀').selectOption('gemini');
  await expect(voice.locator('option')).toHaveCount(30);
  await expect(voice).toHaveValue('gemini:Kore');
});

for (const { width, height } of [VIEWPORTS[0], VIEWPORTS[3]]) {
  for (const scheme of SCHEMES) {
    test(`(AC-T67-10) (TC-12) ${String(width)} ${scheme}: the 30-voice list keeps the select at least 48px tall, labelled, with no horizontal scroll`, async ({ page }) => {
      await openSettings(page, width, height, scheme);
      const voice = page.getByLabel('聲音');
      await expect(voice.locator('option')).toHaveCount(30);
      const box = await voice.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(TAP_MIN - 0.5);
      const { scrollWidth, innerWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
    });
  }
}

test('(AC-T20-10) (TC-16) (TC-17) 360: paid options need consent; the cap is prefilled with 300 and saved with 0; usage is shown', async ({ page }) => {
  await openSettings(page, 360, 640);
  await expect(page.getByText('NT$42（估算，實際費用以供應商帳單為準）')).toBeVisible();
  await expect(page.getByLabel('AI 供應商').locator('option[value="gemini-paid"]')).toBeDisabled();
  await expect(page.getByLabel(/每月上限/u)).toBeDisabled();
  await page.getByLabel('允許使用付費供應商').check();
  await expect(page.getByLabel(/每月上限/u)).toHaveValue('300');
  await page.getByLabel(/每月上限/u).fill('0');
  await page.getByRole('button', { name: '儲存' }).last().click();
  await expect(page.getByLabel('AI 供應商').locator('option[value="gemini-paid"]')).toBeEnabled();
  await page.getByLabel('AI 供應商').selectOption('gemini-paid');
  await page.getByLabel('允許使用付費供應商').uncheck();
  await expect(page.getByLabel('AI 供應商')).toHaveValue('gemini');
});

test('(AC-T20-13) (TC-20) reduced motion: no running animations on the settings page', async ({ page }) => {
  await openSettings(page, 1280, 800);
  const running = await page.evaluate(() => document.getAnimations().length);
  expect(running).toBe(0);
});
