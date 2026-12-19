import { expect, test } from '@playwright/test';
import type { BrowserContext, Locator, Page } from '@playwright/test';

// e2e 的 tsconfig 不載入 Node 型別（types: []、不加依賴），這裡只宣告用到的部分。
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };
const FS_MODULE = 'node:fs';
type FsModule = { readonly readFileSync: (path: URL, encoding: 'utf8') => string };

// T-048：跨裝置同步（真後端，只在 `sync` project 跑）。手機與電腦是兩個獨立的 context，沒有共用 storageState。
// 資料一天每張卡只能評一次，所以這些測試只能對全新的資料庫跑一次，且依序執行。

const EMAIL = process.env['E2E_USER_EMAIL'] ?? '';
const PASSWORD = process.env['E2E_USER_PASSWORD'] ?? '';
const TOTAL = Number(process.env['E2E_NOON_TOTAL'] ?? '0');
const SYNC_LIMIT_MS = 60_000;
const POLL_MS = 3_000;

test.describe.configure({ mode: 'serial' });

let phoneCtx: BrowserContext;
let deskCtx: BrowserContext;
let phone: Page;
let desk: Page;
let recordsBeforeFinish = '';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel(/電子郵件|Email/iu).fill(EMAIL);
  await page.getByLabel(/密碼/u).fill(PASSWORD);
  await page.getByRole('button', { name: '登入', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/u, { timeout: 30_000 });
  await expect(page.getByRole('main')).toBeVisible();
}

/** 答完目前這一張：依題型做到出現自評，再按「秒答」，等 /reviews 回 200。 */
async function answerCurrent(page: Page) {
  const reveal = page.getByRole('button', { name: '看答案' });
  const options = page.getByRole('list', { name: '選項' }).getByRole('button');
  const pool = page.getByRole('list', { name: '題庫' }).getByRole('button');
  const rating = page.getByRole('button', { name: /^秒答/u });
  await expect(reveal.or(options.first()).or(pool.first()).or(rating)).toBeVisible({ timeout: 30_000 });
  if (await reveal.isVisible()) await reveal.click();
  else if (await options.first().isVisible()) await options.first().click();
  else if (await pool.first().isVisible()) {
    while ((await pool.count()) > 0) await pool.first().click();
    await page.getByRole('button', { name: '檢查答案' }).click();
  }
  const reviewed = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/reviews') && r.request().method() === 'POST');
  await rating.click();
  const response = await reviewed;
  expect(response.status()).toBe(200);
}

/** 輪詢加重新整理（間隔 ≤ 5 秒）直到 check 通過；回傳實際花的秒數，逾時就讓測試失敗。 */
async function pollUntil(page: Page, url: string, target: () => Locator, since: number): Promise<number> {
  for (;;) {
    await page.goto(url);
    const remaining = SYNC_LIMIT_MS - (Date.now() - since);
    if (remaining <= 0) throw new Error(`${url} did not sync within ${String(SYNC_LIMIT_MS / 1000)} s`);
    const shown = await target()
      .waitFor({ state: 'visible', timeout: Math.min(POLL_MS, remaining) })
      .then(() => true)
      .catch(() => false);
    if (shown) return (Date.now() - since) / 1000;
  }
}

async function recordsText(page: Page): Promise<{ detail: string; today: string }> {
  await page.goto('/records');
  const detail = page.getByRole('region', { name: '當天明細' });
  await expect(detail).toBeVisible({ timeout: 30_000 });
  const today = page.locator('td').filter({ hasText: /今天/u }).first();
  await expect(today).toBeAttached({ timeout: 30_000 });
  return { detail: (await detail.innerText()).trim(), today: (await today.textContent())?.trim() ?? '' };
}

test.beforeAll(async ({ browser }, workerInfo) => {
  const baseURL = workerInfo.project.use.baseURL;
  phoneCtx = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true, ...(baseURL === undefined ? {} : { baseURL }) });
  deskCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...(baseURL === undefined ? {} : { baseURL }) });
  phone = await phoneCtx.newPage();
  desk = await deskCtx.newPage();
});

test.afterAll(async () => {
  await phoneCtx.close();
  await deskCtx.close();
});

test('(AC-T48-1) (TC-1) the sync build is supabase mode: / goes to /login and shows no 預覽：假資料', async ({ browser, baseURL }) => {
  const fresh = await browser.newContext(baseURL === undefined ? {} : { baseURL });
  const page = await fresh.newPage();
  await page.goto('/');
  await expect(page).toHaveURL(/\/login/u, { timeout: 30_000 });
  await expect(page.getByText('預覽：假資料')).toHaveCount(0);
  await fresh.close();
});

test('(AC-T48-2) (TC-2) phone and desktop log in separately with the same account and reach home', async () => {
  await login(phone);
  await login(desk);
  expect(phoneCtx).not.toBe(deskCtx);
  expect(TOTAL).toBeGreaterThanOrEqual(3);
});

test('(AC-T48-3) (TC-3) phone answers card 1; desktop sees 中午｜複習 2／N within 60 s', async () => {
  await phone.goto('/noon');
  await expect(phone.getByRole('heading', { name: `中午｜複習 1／${String(TOTAL)}` })).toBeVisible({ timeout: 30_000 });
  await answerCurrent(phone);
  const since = Date.now();
  const seconds = await pollUntil(
    desk,
    '/noon',
    () => desk.getByRole('heading', { name: `中午｜複習 2／${String(TOTAL)}` }),
    since,
  );
  test.info().annotations.push({ type: 'sync-seconds A→B', description: seconds.toFixed(1) });
  expect(seconds).toBeLessThanOrEqual(60);
});

test('(AC-T48-4) (TC-4) desktop answers the rest; phone shows the finished card within 60 s', async () => {
  recordsBeforeFinish = (await recordsText(phone)).detail;
  await desk.goto('/noon');
  for (let i = 2; i <= TOTAL; i += 1) {
    await expect(desk.getByRole('heading', { name: `中午｜複習 ${String(i)}／${String(TOTAL)}` })).toBeVisible({ timeout: 30_000 });
    await answerCurrent(desk);
  }
  const since = Date.now();
  const seconds = await pollUntil(
    phone,
    '/noon',
    () => phone.getByText('今天的複習都答完了'),
    since,
  );
  await expect(phone.getByText(`${String(TOTAL)} 張都評過了，中午完成。`)).toBeVisible({ timeout: 10_000 });
  test.info().annotations.push({ type: 'sync-seconds B→A', description: seconds.toFixed(1) });
  expect(seconds).toBeLessThanOrEqual(60);
});

test('(AC-T48-5) (TC-5) records match on both devices after the rest was answered, and differ from before', async () => {
  await phone.goto('/');
  await desk.goto('/');
  await expect(phone.getByRole('main')).toBeVisible();
  await expect(desk.getByRole('main')).toBeVisible();
  const a = await recordsText(phone);
  const b = await recordsText(desk);
  expect(a.detail).toBe(b.detail);
  expect(a.today).toBe(b.today);
  expect(a.detail).not.toBe(recordsBeforeFinish);
});

test('(AC-T48-6) (TC-6) the spec and config use only the publishable key, test credentials and URL', async () => {
  const { readFileSync } = (await import(FS_MODULE)) as FsModule;
  const forbiddenPattern = new RegExp(['sec' + 'ret', 'serv' + 'ice[_-]?role', 'adm' + 'in\\.', 'auth/v1/adm' + 'in'].join('|'), 'iu');
  const allowed = ['VITE_DATA_MODE', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY'];
  for (const path of ['playwright.config.ts', 'test/e2e/t048.spec.ts']) {
    const text = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
    expect(text, path).not.toMatch(forbiddenPattern);
    const names = text.match(/(?<![A-Za-z0-9_])VITE_[A-Z0-9_]*[A-Z0-9]/gu) ?? [];
    for (const name of names) expect(allowed, `${path}: ${name}`).toContain(name);
  }
});
