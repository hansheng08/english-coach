import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sources = import.meta.glob<string>('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
const TEST_FILE = /(^|\/)test\/|\.test\.tsx?$|\.test-d\.ts$/;

const NEW_FILES = ['./evening-recorder.ts', './evening-pending.ts', './evening-submit.ts'] as const;
const NEW_MODULES = ['evening-recorder', 'evening-pending', 'evening-submit'];

function textOf(path: string): string {
  const text = sources[path];
  if (text === undefined) throw new Error(`missing source ${path}`);
  return text;
}

const importSpecifiers = (text: string): string[] =>
  [...text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"?]+)[^'"]*['"]/g)].map((m) => m[1] ?? '');

const baseName = (spec: string): string => (spec.split('/').pop() ?? '').replace(/\.(ts|tsx)$/, '');

// T-039 (AC-T39-9)：只有 features/evening/Evening* 的非測試檔可以 import 這三個檔。
const MAY_USE_EVENING = /^\.\.\/features\/evening\/Evening[A-Za-z]*\.tsx?$/;

describe('T-037b boundaries', () => {
  it('(AC-T37-28) (AC-T39-9) (TC-12) (TC-8) main, App and features import none of the new files, except features/evening/Evening*', () => {
    const consumers = Object.entries(sources).filter(
      ([path]) => !TEST_FILE.test(path) && (path === '../main.tsx' || path === '../App.tsx' || path.startsWith('../features/')),
    );
    expect(consumers.length).toBeGreaterThan(2);
    for (const [path, text] of consumers) {
      for (const spec of importSpecifiers(text)) {
        const toNewFile = NEW_MODULES.includes(baseName(spec));
        expect(toNewFile && !MAY_USE_EVENING.test(path), `${path} imports ${spec}`).toBe(false);
      }
    }
  });

  it('(AC-T39-9) (TC-8) the evening page does import the new files, and only Evening* files do', () => {
    const users = Object.entries(sources)
      .filter(([path]) => !TEST_FILE.test(path) && path.startsWith('../features/'))
      .filter(([, text]) => importSpecifiers(text).some((spec) => /(^|\/)audio\//.test(spec) && NEW_MODULES.includes(baseName(spec))))
      .map(([path]) => path);
    expect(users.length).toBeGreaterThan(0);
    for (const path of users) expect(path, path).toMatch(MAY_USE_EVENING);
  });

  it('(AC-T39-9) (TC-8) a file that only looks like an evening page (not Evening*, or in another folder) is still rejected', () => {
    for (const path of ['../features/evening/evening-page.tsx', '../features/home/EveningCard.tsx', '../features/evening/sub/EveningX.tsx', '../App.tsx', '../main.tsx']) {
      expect(MAY_USE_EVENING.test(path), path).toBe(false);
    }
    expect(MAY_USE_EVENING.test('../features/evening/EveningPage.tsx')).toBe(true);
  });

  it('(AC-T37-28) (TC-12) new audio code imports only contracts and audio/storage, and uses no fetch or browser globals', () => {
    for (const path of NEW_FILES) {
      expect(TEST_FILE.test(path), path).toBe(false);
      const text = textOf(path);
      for (const spec of importSpecifiers(text)) {
        expect(spec, path).not.toMatch(/(^|\/)(api|features|pwa)(\/|$)|^@supabase\//);
        if (spec.startsWith('.')) expect(spec, path).toMatch(/^(\.\/|\.\.\/storage\/)/);
        else expect(spec, path).toBe('@english-coach/contracts');
      }
      const code = text.replace(/\/\/.*$/gm, ''); // 註解可以提到這些名字
      expect(code, path).not.toMatch(/\bfetch\s*\(/);
      expect(code, path).not.toMatch(/\bnavigator\b/);
      expect(code, path).not.toMatch(/new\s+MediaRecorder\b|\bnew\s+Date\b|Date\.now|crypto\.randomUUID/);
    }
  });

  it('(AC-T37-29) (AC-T37-34) (TC-12) the report states the library type, unverified items and the duplicate-path status codes', () => {
    const report = readFileSync(new URL('../../../../docs/reports/T-037b.md', import.meta.url), 'utf8');
    expect(report).toContain('library');
    expect(report).toContain('沒有畫面');
    expect(report).toContain('未驗證');
    expect(report).toContain('真 Chrome');
    expect(report).toContain('重複路徑');
    expect(report).toContain('Duplicate');
  });
});
