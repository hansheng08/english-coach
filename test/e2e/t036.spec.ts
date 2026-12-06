import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

/** 組出一個只有一行英文字的最小 PDF（pdf.js 會自己重建 xref）；內容是虛構的。 */
function tinyPdf(text: string): string {
  const stream = `BT /F1 12 Tf 10 50 Td (${text}) Tj ET`;
  const body = [
    '%PDF-1.4',
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj',
    `4 0 obj<</Length ${String(stream.length)}>>stream`,
    stream,
    'endstream endobj',
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj',
    'trailer<</Root 1 0 R/Size 6>>',
    '%%EOF',
  ].join('\n');
  return body;
}

type TestFile = { readonly name: string; readonly mimeType: string; readonly content: string };
const pdfFile = (name = 'My Resume.pdf', text = 'Senior engineer on lithography control software'): TestFile => ({
  name,
  mimeType: 'application/pdf',
  content: tinyPdf(text),
});

/** 在瀏覽器裡組出 File、放進檔案欄位並送出 change（不需要 Node 的 Buffer）。 */
function chooser(page: Page) {
  return {
    setInputFiles: (file: TestFile) =>
      page.getByLabel('選擇履歷檔案').evaluate((el, f) => {
        const input = el as HTMLInputElement;
        const transfer = new DataTransfer();
        transfer.items.add(new File([f.content], f.name, { type: f.mimeType }));
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, file),
  };
}

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

/** 相對亮度與對比（WCAG）；輸入是 computed style 的 `rgb(r, g, b)`。 */
function contrast(a: string, b: string): number {
  const lum = (css: string): number => {
    const [r = 0, g = 0, bl = 0] = (css.match(/\d+(\.\d+)?/gu) ?? []).slice(0, 3).map((v) => {
      const c = Number(v) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

const css = (locator: Locator, property: string) => locator.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property);

test('(AC-T36-22) (TC-28) (AC-T36-23) (TC-29) 沒有個資的 PDF → 「沒有找到電話、Email、地址」，沒有「已移除」', async ({ page }) => {
  await page.goto('/resume');
  await chooser(page).setInputFiles(pdfFile());
  await expect(page.getByRole('region', { name: '自我介紹' })).toBeVisible();
  await expect(page.getByText('沒有找到電話、Email、地址', { exact: true })).toHaveCount(1);
  await expect(page.getByText('已移除', { exact: false })).toHaveCount(0);
});

test('(AC-T36-7) (TC-9) (AC-T36-21) (TC-27) 還沒上傳 → 上傳含個資的 PDF → 有履歷 → 刪除確認 → 刪除完成', async ({ page }) => {
  await page.goto('/resume');
  await expect(page.getByRole('heading', { name: '上傳英文履歷' })).toBeVisible();
  await chooser(page).setInputFiles(pdfFile('My Resume.pdf', 'Call 0912-345-678 or jane@example.com'));

  const group = page.getByRole('region', { name: '自我介紹' });
  await expect(group).toBeVisible();
  await expect(group).toContainText('（5 題）');
  await expect(page.getByText('已移除 1 支電話、1 個 Email', { exact: true })).toHaveCount(1);
  await expect(page.getByText('My Resume', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '刪除履歷' }).click();
  const dialog = page.getByRole('dialog', { name: '刪除履歷？' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '刪除履歷' }).click();
  const status = page.getByRole('status');
  await expect(status).toContainText('履歷已刪除');
  await expect(page.getByRole('heading', { name: '上傳英文履歷' })).toBeVisible();
});

test('(AC-T36-8) (TC-10) 不是 PDF／DOCX → 欄位訊息', async ({ page }) => {
  await page.goto('/resume');
  await chooser(page).setInputFiles({ name: 'photo.png', mimeType: 'image/png', content: 'x' });
  await expect(page.getByRole('alert')).toHaveText('只能上傳 PDF 或 DOCX');
});

test('(AC-T36-8) (TC-10) 產生失敗 → 錯誤卡、舊題目還在、重新上傳成功', async ({ page }) => {
  await page.goto('/resume?resume=fail');
  await chooser(page).setInputFiles(pdfFile());
  const card = page.getByRole('alert');
  await expect(card).toContainText('面試題沒有產生');
  await expect(page.getByRole('heading', { name: '上傳英文履歷' })).toBeVisible();
  await chooser(page).setInputFiles(pdfFile());
  await expect(page.getByRole('region', { name: '技術題' })).toBeVisible();
});

test('(AC-T36-8) (TC-10) 上傳到 Storage 失敗 → 錯誤卡「檔案還沒上傳」', async ({ page }) => {
  await page.goto('/resume?resume=storage-fail');
  await chooser(page).setInputFiles(pdfFile());
  await expect(page.getByRole('alert')).toContainText('檔案還沒上傳');
});

test('(AC-T36-8) (TC-10) 刪除失敗 → sheet 內訊息，再按一次成功', async ({ page }) => {
  await page.goto('/resume?resume=delete-fail');
  await page.getByRole('button', { name: '刪除履歷' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '刪除履歷' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('沒有刪除成功，再試一次。');
  await dialog.getByRole('button', { name: '刪除履歷' }).click();
  await expect(page.getByRole('status')).toContainText('履歷已刪除');
});

test('(AC-T36-9) (TC-11) 設定頁履歷列：檔名與題數', async ({ page }) => {
  await page.goto('/settings?resume=has');
  const row = page.locator('#resume');
  await expect(row).toContainText('・15 題');
  await expect(row.getByRole('link', { name: '履歷與面試題' })).toBeVisible();
});

for (const { width, height } of VIEWPORTS) {
  test(`(AC-T36-11) (TC-13) ${String(width)} 寬：有履歷與刪除確認沒有橫向捲動，按鈕 ≥ 48×48`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/resume?resume=has');
    await expect(page.getByRole('region', { name: '技術題' })).toBeVisible();
    await noHorizontalScroll(page);
    for (const name of ['換新履歷', '刪除履歷']) {
      const box = await page.getByRole('button', { name }).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(48);
    }
    await page.getByRole('button', { name: '刪除履歷' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await noHorizontalScroll(page);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`(AC-T36-12) (TC-14) ${scheme}：.btn-danger 對比 ≥ 4.5:1；鍵盤開關 sheet；reduced motion 沒有動畫`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.goto('/resume?resume=has');
    const open = page.getByRole('button', { name: '刪除履歷' });
    await open.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused();
    const danger = dialog.getByRole('button', { name: '刪除履歷' });
    expect(contrast(await css(danger, 'color'), await css(danger, 'background-color'))).toBeGreaterThanOrEqual(4.5);
    expect(await dialog.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
  });
}
