import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ?raw 讀 src 底下的檔（照 project-rules.test.ts 的做法）。
const sources = import.meta.glob<string>('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
const TEST_FILE = /(^|\/)test\/|\.test\.tsx?$|\.test-d\.ts$/;

const NEW_FILES = [
  './wav.ts', // 這個測試檔所在的 audio/；glob 的鍵相對於本檔
  './pcm-capture.worklet.ts',
  './worklet-url.ts',
  './recorder.ts',
  '../storage/pending-recordings.ts',
] as const;
const NEW_MODULES = ['wav', 'pcm-capture.worklet', 'worklet-url', 'recorder', 'pending-recordings'];

function textOf(path: string): string {
  const text = sources[path];
  if (text === undefined) throw new Error(`missing source ${path}`);
  return text;
}

const importSpecifiers = (text: string): string[] =>
  [...text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"?]+)[^'"]*['"]/g)].map((m) => m[1] ?? '');

const baseName = (spec: string): string => (spec.split('/').pop() ?? '').replace(/\.(ts|tsx)$/, '');

describe('T-029 boundaries', () => {
  it('(AC-T29-17) (TC-32) the report states library type, no screen, and what is unverified', () => {
    const report = readFileSync(new URL('../../../../docs/reports/T-029.md', import.meta.url), 'utf8');
    expect(report).toContain('library');
    expect(report).toContain('沒有畫面');
    expect(report).toContain('未驗證');
    expect(report).toContain('worklet');
    expect(report).toContain('真 Chrome');
  });

  it('(AC-T29-16) (TC-31) main, App and features import none of the new files', () => {
    const consumers = Object.entries(sources).filter(
      ([path]) => !TEST_FILE.test(path) && (path === '../main.tsx' || path === '../App.tsx' || path.startsWith('../features/')),
    );
    expect(consumers.length).toBeGreaterThan(2);
    for (const [path, text] of consumers) {
      for (const spec of importSpecifiers(text)) {
        const toNewFile = /(^|\/)(audio|storage)\//.test(spec) && NEW_MODULES.includes(baseName(spec));
        expect(toNewFile, `${path} imports ${spec}`).toBe(false);
      }
    }
  });

  it('(AC-T29-16) (TC-31) new production code has no forbidden imports, no new packages and no fetch', () => {
    for (const path of NEW_FILES) {
      expect(TEST_FILE.test(path), path).toBe(false);
      const text = textOf(path);
      for (const spec of importSpecifiers(text)) {
        expect(spec, path).not.toMatch(/(^|\/)(api|features|pwa)(\/|$)|^@supabase\//);
        const bare = !spec.startsWith('.') && !spec.startsWith('/');
        if (bare) expect(spec, path).toBe('@english-coach/contracts');
      }
      expect(text, path).not.toMatch(/\bfetch\s*\(/);
    }
  });
});
