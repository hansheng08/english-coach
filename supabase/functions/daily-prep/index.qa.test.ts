import { describe, expect, it } from 'vitest';

// vite 的 import.meta.glob（不安裝 vite 型別；只宣告用到的簽名）。
declare global {
  interface ImportMeta {
    glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

const rawIndex = import.meta.glob('./index.ts', { query: '?raw', import: 'default', eager: true })['./index.ts'];
const indexSource = typeof rawIndex === 'string' ? rawIndex : '';

// QA probe for T-020 AC-T20-20 (TC-29): the entrypoint must really hand the monthly usage to makePrepareUser,
// not only import the function (an unused import would satisfy a plain substring check).
describe('QA T-020 daily-prep entrypoint wiring', () => {
  it('(AC-T20-20) (TC-29) index.ts calls sumPaidUsageThisMonthNtd with the service client plan store and the user and time it is given', () => {
    expect(indexSource).toMatch(/usage:\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)\s*=>\s*sumPaidUsageThisMonthNtd\(\s*[\w.]+\.plan\s*,\s*\1\s*,\s*\2\s*\)/u);
    expect(indexSource).toMatch(/makePrepareUser\(\{[\s\S]*usage:/u);
  });
});
