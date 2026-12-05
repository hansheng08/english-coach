import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintText } from '../.github/scripts/fail-open-lint.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');

const SEVEN = [
  'o027.test.mjs',
  'o026.test.mjs',
  'g3-comment-guard.test.mjs',
  'o013.test.mjs',
  'usage-limit.test.mjs',
  'bundle-name-scan.test.mjs',
  'actions-usage.test.mjs',
];
const read = (name) => readFileSync(join(here, name), 'utf8');

const tmps = [];
afterAll(() => {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
});

const SET_CONFIG = /vi\.setConfig\(\s*\{([^}]*)\}\s*\)/;
const HOOK = /\b(?:beforeAll|afterAll|beforeEach|afterEach)\s*\(/;

function configValue(text, key) {
  const body = SET_CONFIG.exec(text)?.[1] ?? '';
  const m = new RegExp(`\\b${key}\\s*:\\s*([0-9][0-9_]*)`).exec(body);
  return m ? Number(m[1].replaceAll('_', '')) : null;
}

// Returns a list of violations; empty means the file is fine.
function checkTimeout(text, key, min) {
  const bad = [];
  const cfg = SET_CONFIG.exec(text);
  if (!cfg) return ['no vi.setConfig'];
  const value = configValue(text, key);
  if (value === null) bad.push(`no ${key}`);
  else if (value < min) bad.push(`${key} ${value} < ${min}`);
  const hook = HOOK.exec(text);
  if (hook && hook.index < cfg.index) bad.push('vi.setConfig is after the first hook');
  if (!/import\s*\{[^}]*\bvi\b[^}]*\}\s*from\s*'vitest'/.test(text)) bad.push('vi is not imported');
  return bad;
}
const checkHook = (text) => checkTimeout(text, 'hookTimeout', 120000);
const checkTest = (text) => checkTimeout(text, 'testTimeout', 60000);

const removeConfig = (t) => t.replace(/^vi\.setConfig\(.*\);\n/m, '');
const lowerTo1000 = (t, key) => t.replace(new RegExp(`${key}:\\s*[0-9_]+`), `${key}: 1000`);
const moveAfterHooks = (t) => `${removeConfig(t)}\nvi.setConfig({ hookTimeout: 120000, testTimeout: 60000 });\n`;

function writeFixture(dir, name, text) {
  writeFileSync(join(dir, name), text);
}

describe('O-046 timeouts on the seven heavy test files', () => {
  it('(AC-O46-8) (TC-14) every real file sets hookTimeout >= 120000 before its first hook', () => {
    for (const f of SEVEN) expect(checkHook(read(f)), f).toEqual([]);
  });

  it('(AC-O46-8) (TC-15) per-file reverse cases are all flagged', () => {
    for (const f of SEVEN) {
      const text = read(f);
      expect(checkHook(removeConfig(text)), `${f} removed`).not.toEqual([]);
      expect(checkHook(lowerTo1000(text, 'hookTimeout')), `${f} 1000`).not.toEqual([]);
      expect(checkHook(moveAfterHooks(text)), `${f} moved`).not.toEqual([]);
    }
  });

  it('(AC-O46-9) (TC-16) every real file sets testTimeout >= 60000; weakened copies are flagged', () => {
    for (const f of SEVEN) {
      const text = read(f);
      expect(checkTest(text), f).toEqual([]);
      expect(checkTest(removeConfig(text)), `${f} removed`).not.toEqual([]);
      expect(checkTest(lowerTo1000(text, 'testTimeout')), `${f} 1000`).not.toEqual([]);
    }
  });

  it('(AC-O46-10) (TC-17) vi.setConfig hookTimeout really applies to hooks (real vitest in a child process)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'o046-'));
    tmps.push(dir);
    const body = (timeout) =>
      `vi.setConfig({ hookTimeout: ${timeout} });\n` +
      "beforeAll(async () => { await new Promise((r) => setTimeout(r, 1500)); });\n" +
      "it('runs', () => { expect(1).toBe(1); });\n";
    writeFixture(dir, 'short.test.mjs', body(500));
    writeFixture(dir, 'long.test.mjs', body(3000));
    const out = join(dir, 'out.json');
    const r = spawnSync(
      process.execPath,
      [join(repo, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--root', dir, '--globals', '--reporter=json', `--outputFile=${out}`],
      { encoding: 'utf8', timeout: 120_000 },
    );
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(1);
    const json = JSON.parse(readFileSync(out, 'utf8'));
    const byFile = Object.fromEntries(json.testResults.map((t) => [t.name.split(/[\\/]/).at(-1), t]));
    expect(byFile['short.test.mjs']?.status).toBe('failed');
    expect(byFile['short.test.mjs']?.message).toMatch(/Hook timed out in 500ms/);
    expect(byFile['long.test.mjs']?.status).toBe('passed');
  }, 150_000);

  it('(AC-O46-11) (TC-18) new test files name every AC and TC, and no new file is fail-open', () => {
    const files = {
      'vitest-fail-summary.test.mjs': { ac: [1, 2, 3, 4, 5, 6, 7], tc: Array.from({ length: 13 }, (_, i) => i + 1) },
      'o046.test.mjs': { ac: [8, 9, 10, 11], tc: [14, 15, 16, 17, 18] },
    };
    for (const [file, want] of Object.entries(files)) {
      const text = read(file);
      for (const n of want.ac) expect(text, `${file} AC-O46-${n}`).toContain(`(AC-O46-${n})`);
      for (const n of want.tc) expect(text, `${file} TC-${n}`).toMatch(new RegExp(`\\(TC-${n}\\)`));
    }
    for (const file of [...Object.keys(files), 'vitest-fail-summary.mjs', ...SEVEN]) {
      expect(lintText(read(file), file), file).toEqual([]);
    }
  });
});
