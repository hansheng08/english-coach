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

  // T-031 (AC-T31-17)：只有 features/morning/Challenge* 這幾個新檔可以 import T-029 的 recorder、wav、worklet-url。
  const MAY_USE_RECORDER = /^\.\.\/features\/morning\/Challenge[A-Za-z]*\.tsx?$/;
  const RECORDER_MODULES = ['recorder', 'wav', 'worklet-url'];

  // T-039 (AC-T39-9)：features/evening/Evening* 的非測試檔另外可以 import `pending-recordings`（晚上錄音先存進 IndexedDB），其他 T-029 的檔仍不行。
  const MAY_USE_PENDING = /^\.\.\/features\/evening\/Evening[A-Za-z]*\.tsx?$/;

  it('(AC-T29-16) (AC-T31-17) (AC-T39-9) (TC-31) (TC-10) (TC-8) main, App and features import none of the new files, except Challenge* (recorder, wav, worklet-url) and Evening* (pending-recordings)', () => {
    const consumers = Object.entries(sources).filter(
      ([path]) => !TEST_FILE.test(path) && (path === '../main.tsx' || path === '../App.tsx' || path.startsWith('../features/')),
    );
    expect(consumers.length).toBeGreaterThan(2);
    for (const [path, text] of consumers) {
      for (const spec of importSpecifiers(text)) {
        const toNewFile = /(^|\/)(audio|storage)\//.test(spec) && NEW_MODULES.includes(baseName(spec));
        const allowed =
          (MAY_USE_RECORDER.test(path) && RECORDER_MODULES.includes(baseName(spec))) ||
          (MAY_USE_PENDING.test(path) && baseName(spec) === 'pending-recordings');
        expect(toNewFile && !allowed, `${path} imports ${spec}`).toBe(false);
      }
    }
  });

  it('(AC-T39-9) (TC-8) Evening* files import neither the T-029 recorder, wav nor worklet-url, and other features still cannot import pending-recordings', () => {
    for (const [path, text] of Object.entries(sources)) {
      if (TEST_FILE.test(path) || !path.startsWith('../features/')) continue;
      for (const spec of importSpecifiers(text)) {
        if (!/(^|\/)(audio|storage)\//.test(spec)) continue;
        if (MAY_USE_PENDING.test(path)) expect(RECORDER_MODULES.includes(baseName(spec)), `${path} imports ${spec}`).toBe(false);
        else expect(baseName(spec) === 'pending-recordings', `${path} imports ${spec}`).toBe(false);
      }
    }
    expect(MAY_USE_PENDING.test('../features/evening/sub/EveningX.tsx')).toBe(false);
    expect(MAY_USE_PENDING.test('../features/morning/ChallengePage.tsx')).toBe(false);
  });

  it('(AC-T31-17) (TC-10) only Challenge* files import recorder, wav or worklet-url, and at least one does', () => {
    const users = Object.entries(sources)
      .filter(([path]) => !TEST_FILE.test(path) && path.startsWith('../features/'))
      .filter(([, text]) => importSpecifiers(text).some((spec) => /(^|\/)audio\//.test(spec) && RECORDER_MODULES.includes(baseName(spec))))
      .map(([path]) => path);
    expect(users.length).toBeGreaterThan(0);
    for (const path of users) expect(path, path).toMatch(MAY_USE_RECORDER);
  });

  it('(AC-T31-17) (TC-10) the existing say bar, shadow-session and MicHelp do not import the recorder', () => {
    for (const path of ['../features/morning/SayBar.tsx', '../features/morning/shadow-session.ts', '../ui/MicHelp.tsx']) {
      for (const spec of importSpecifiers(textOf(path))) {
        expect(/(^|\/)audio\//.test(spec) && RECORDER_MODULES.includes(baseName(spec)), `${path} imports ${spec}`).toBe(false);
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
