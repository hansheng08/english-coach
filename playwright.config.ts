import { defineConfig } from '@playwright/test';

// `mock` project：以 VITE_DATA_MODE=mock 建置後 preview，不連任何外部網路（ADR-014 決定 1）。
// 視窗大小由 test/e2e 的測試檔用 test.use 逐一指定（360、412、768、1280、1440）。
// `sync` project（T-048）：只在五個 E2E_* 都有值時載入，用 supabase 模式建置、連 CI 的本機後端，
// 只跑 test/e2e/t048.spec.ts。只用 publishable key、測試帳密與 URL。
const PORT = 4173;
const SYNC_PORT = 4174;
const SYNC_SPEC = '**/t048.spec.ts';
// 相對於 apps/web（pnpm --filter exec 的工作目錄），即 apps/web/node_modules/.cache/e2e-sync。
const SYNC_OUT_DIR = 'node_modules/.cache/e2e-sync';

// e2e 的 tsconfig 不載入 Node 型別（types: []、不加依賴），這裡只宣告用到的部分。
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };
const env = process.env;
const supabaseUrl = env['E2E_SUPABASE_URL'];
const publishableKey = env['E2E_SUPABASE_PUBLISHABLE_KEY'];
const syncEnabled = [
  supabaseUrl,
  publishableKey,
  env['E2E_USER_EMAIL'],
  env['E2E_USER_PASSWORD'],
  env['E2E_NOON_TOTAL'],
].every((value) => value !== undefined && value !== '');

const mockServer = {
  command: `pnpm --filter @english-coach/web build && pnpm --filter @english-coach/web exec vite preview --port ${String(PORT)} --strictPort`,
  env: { VITE_DATA_MODE: 'mock' },
  url: `http://localhost:${String(PORT)}`,
  reuseExistingServer: true,
  timeout: 180_000,
};

const syncServer = {
  command: `pnpm --filter @english-coach/web exec vite build --outDir ${SYNC_OUT_DIR} --emptyOutDir && pnpm --filter @english-coach/web exec vite preview --outDir ${SYNC_OUT_DIR} --port ${String(SYNC_PORT)} --strictPort`,
  env: {
    VITE_DATA_MODE: 'supabase',
    VITE_SUPABASE_URL: supabaseUrl ?? '',
    VITE_SUPABASE_PUBLISHABLE_KEY: publishableKey ?? '',
  },
  url: `http://localhost:${String(SYNC_PORT)}`,
  reuseExistingServer: false,
  timeout: 180_000,
};

export default defineConfig({
  testDir: './test/e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  reporter: 'list',
  projects: [
    {
      name: 'mock',
      testIgnore: SYNC_SPEC,
      use: { baseURL: `http://localhost:${String(PORT)}`, browserName: 'chromium' },
    },
    ...(syncEnabled
      ? [
          {
            name: 'sync',
            testMatch: SYNC_SPEC,
            fullyParallel: false,
            timeout: 90_000,
            use: { baseURL: `http://localhost:${String(SYNC_PORT)}`, browserName: 'chromium' as const },
          },
        ]
      : []),
  ],
  webServer: syncEnabled ? [mockServer, syncServer] : mockServer,
});
