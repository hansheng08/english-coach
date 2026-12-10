import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as real from './vitest-fail-summary.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, 'vitest-fail-summary.mjs');
const P = 'vitest-fail-summary:';
const ROOT = '/work/repo';

const tmps = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'o046-'));
  tmps.push(d);
  return d;
};
afterAll(() => {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
});

const passedFile = { name: `${ROOT}/tooling/ok.test.mjs`, status: 'passed', message: '', assertionResults: [{ status: 'passed', title: 't', ancestorTitles: ['d'], failureMessages: [] }] };
const failedAssert = (title, msg, file = 'a') => ({
  name: `${ROOT}/tooling/${file}.test.mjs`,
  status: 'failed',
  message: '',
  assertionResults: [{ status: 'failed', title, ancestorTitles: ['d'], failureMessages: [msg] }],
});
const mkReport = (over = {}) => ({ success: true, numFailedTests: 0, numFailedTestSuites: 0, testResults: [passedFile], ...over });
const okReport = () => mkReport();
const assertReport = (msg = 'boom\n  at x') => mkReport({ success: false, numFailedTests: 1, testResults: [failedAssert('t', msg)] });
const hookReport = () =>
  mkReport({
    numFailedTestSuites: 1,
    testResults: [{ name: `${ROOT}/tooling/o027.test.mjs`, status: 'failed', message: 'Hook timed out in 10000ms.\nIf this is a long-running hook...', assertionResults: [] }],
  });
const manyReport = (n) =>
  mkReport({
    success: false,
    numFailedTests: n,
    testResults: Array.from({ length: n }, (_, i) => failedAssert(`t${i}`, `m${i}`, `f${i}`)),
  });
const cls = (mod, o) => mod.classify({ root: ROOT, ...o });

// Runs the in-process run() with a fake file system.
function runWith(mod, args, files) {
  const out = [];
  const err = [];
  const code = mod.run(args, {
    root: ROOT,
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    readFile: (p) => {
      if (!(p in files)) throw new Error('ENOENT');
      return files[p];
    },
  });
  return { code, out, err };
}

// Behaviour checks shared by the real module and the mutants; returns names of failed checks.
function failedChecks(mod) {
  const bad = [];
  const check = (name, fn) => {
    try {
      if (!fn()) bad.push(name);
    } catch {
      bad.push(name);
    }
  };
  check('ok', () => cls(mod, { exitCode: 0, report: okReport() }).category === 'OK');
  check('assert', () => cls(mod, { exitCode: 1, report: assertReport() }).category === 'TEST_FAILED');
  check('hook-shape', () => cls(mod, { exitCode: 1, report: hookReport() }).category === 'TEST_FAILED');
  check('unhandled', () => cls(mod, { exitCode: 1, report: okReport() }).category === 'UNHANDLED_ERROR');
  check('no-report', () => cls(mod, { exitCode: 1, report: null }).category === 'NO_REPORT');
  check('order', () => cls(mod, { exitCode: 1, report: assertReport(), logText: 'Unhandled Errors\nx' }).category === 'TEST_FAILED');
  check('exit0-failing', () => cls(mod, { exitCode: 0, report: assertReport() }).category === 'TEST_FAILED');
  check('test-name', () => cls(mod, { exitCode: 1, report: assertReport() }).lines[0] === `${P} TEST_FAILED tooling/a.test.mjs > d > t`);
  const exits = (files, args) => runWith(mod, args, files).code;
  const args = ['--results', 'r.json', '--exit', '1'];
  check('run-ok', () => {
    const r = runWith(mod, ['--results', 'r.json', '--exit', '0'], { 'r.json': JSON.stringify(okReport()) });
    return r.code === 0 && r.out.length === 0 && r.err.length === 0;
  });
  check('run-fail-1', () => exits({ 'r.json': JSON.stringify(assertReport()) }, args) === 1);
  check('run-hook-1', () => exits({ 'r.json': JSON.stringify(hookReport()) }, args) === 1);
  check('run-unhandled-1', () => exits({ 'r.json': JSON.stringify(okReport()) }, args) === 1);
  check('run-missing-1', () => exits({}, args) === 1);
  check('run-exit0-failing-1', () => exits({ 'r.json': JSON.stringify(assertReport()) }, ['--results', 'r.json', '--exit', '0']) === 1);
  return bad;
}

const MUTANTS = [
  ['M1', "return result.category === 'OK' ? 0 : 1;", 'return 0;'],
  ['M2', "category: 'UNHANDLED_ERROR',", "category: 'OK',"],
  ['M3', "category: 'NO_REPORT',", "category: 'OK',"],
  [
    'M4',
    "const suiteFailed = count(report.numFailedTestSuites) > 0 || report.testResults.some((f) => f?.status === 'failed');",
    'const suiteFailed = false;',
  ],
  ['M5', 'const failed = hasFailure();', 'const failed = exitCode === 0 ? false : hasFailure();'],
  ['M6', '${rel} > ${name}`', '${rel}`'],
];

function mutate(src, from, to) {
  if (!src.includes(from)) throw new Error(`anchor not found: ${from}`);
  return src.replace(from, to);
}

let seq = 0;
async function load(path) {
  seq += 1;
  return import(`${pathToFileURL(path).href}?v=${seq}`);
}

function cli(args, env = {}) {
  const r = spawnSync(process.execPath, [SRC, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function writeFiles(dir, report, log) {
  const results = join(dir, 'r.json');
  writeFileSync(results, typeof report === 'string' ? report : JSON.stringify(report));
  const logFile = join(dir, 'l.log');
  if (log !== undefined) writeFileSync(logFile, log);
  return { results, logFile };
}

describe('O-046 vitest-fail-summary', () => {
  it('(AC-O46-1) (TC-1) the four categories', () => {
    expect(cls(real, { exitCode: 0, report: okReport() }).category).toBe('OK');
    expect(cls(real, { exitCode: 1, report: assertReport() }).category).toBe('TEST_FAILED');
    expect(cls(real, { exitCode: 1, report: hookReport() }).category).toBe('TEST_FAILED');
    expect(cls(real, { exitCode: 1, report: okReport() }).category).toBe('UNHANDLED_ERROR');
  });

  it('(AC-O46-1) (TC-2) order: no report wins, then failures beat an Unhandled Errors log', () => {
    expect(cls(real, { exitCode: 1, report: null }).category).toBe('NO_REPORT');
    const r = cls(real, { exitCode: 1, report: assertReport(), logText: 'Unhandled Errors\nboom' });
    expect(r.category).toBe('TEST_FAILED');
  });

  it('(AC-O46-2) (TC-3) failure line has file and full name; message is de-ANSI-ed and cut at 300', () => {
    const msg = `\u001b[31mAssertionError: ${'x'.repeat(400)}\u001b[39m\nsecond line`;
    const r = cls(real, { exitCode: 1, report: assertReport(msg) });
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]).toBe(`${P} TEST_FAILED tooling/a.test.mjs > d > t`);
    expect(r.lines[1].startsWith('  AssertionError: xxx')).toBe(true);
    expect(r.lines[1]).toBe(`  ${`AssertionError: ${'x'.repeat(400)}`.slice(0, 300)}`);
    expect(r.lines[1]).not.toContain('\u001b');
    expect(r.lines.join('\n')).not.toContain('second line');
  });

  it('(AC-O46-2) (TC-4) file-level failure prints one (suite) line with Hook timed out', () => {
    const r = cls(real, { exitCode: 1, report: hookReport() });
    expect(r.lines).toEqual([`${P} TEST_FAILED tooling/o027.test.mjs (suite) Hook timed out in 10000ms.`]);
  });

  it('(AC-O46-2) (TC-5) at most 20 entries then "... and N more"', () => {
    const r = cls(real, { exitCode: 1, report: manyReport(25) });
    expect(r.lines.filter((l) => l.startsWith(`${P} TEST_FAILED`))).toHaveLength(20);
    expect(r.lines.at(-1)).toBe(`${P} ... and 5 more`);
    const exactly20 = cls(real, { exitCode: 1, report: manyReport(20) });
    expect(exactly20.lines.some((l) => l.includes('more'))).toBe(false);
  });

  it('(AC-O46-3) (TC-6) log excerpts: marker +25, last 20, or (no log provided)', () => {
    const numbered = Array.from({ length: 60 }, (_, i) => `line${i}`);
    const withMarker = [...numbered.slice(0, 10), '\u001b[31m Unhandled Errors \u001b[0m', ...numbered.slice(10)].join('\n');
    const a = cls(real, { exitCode: 1, report: okReport(), logText: withMarker });
    expect(a.lines[0]).toBe(`${P} UNHANDLED_ERROR vitest exit 1, report shows no failed test`);
    expect(a.lines.slice(1)).toHaveLength(25);
    expect(a.lines[1]).toBe(' Unhandled Errors ');
    expect(a.lines[2]).toBe('line10');
    const b = cls(real, { exitCode: 1, report: okReport(), logText: `${numbered.join('\n')}\n` });
    expect(b.lines.slice(1)).toEqual(numbered.slice(-20));
    const c = cls(real, { exitCode: 1, report: okReport() });
    expect(c.lines).toEqual([`${P} UNHANDLED_ERROR vitest exit 1, report shows no failed test`, '(no log provided)']);
  });

  it('(AC-O46-4) (TC-7) four bad reports are NO_REPORT with different reasons', () => {
    const d = tmp();
    const bad = {
      missing: join(d, 'nope.json'),
      empty: writeFiles(d, '').results,
      notjson: writeFiles(join(tmp()), '{oops').results,
      notreport: writeFiles(join(tmp()), { foo: 1 }).results,
    };
    const reasons = new Set();
    for (const [name, path] of Object.entries(bad)) {
      const r = cli(['--results', path, '--exit', '1']);
      expect(r.code, name).toBe(1);
      const line = r.out.split('\n')[0];
      expect(line.startsWith(`${P} NO_REPORT `), name).toBe(true);
      reasons.add(line);
    }
    expect(reasons.size).toBe(4);
    const dir = tmp();
    const { results, logFile } = writeFiles(dir, '', Array.from({ length: 30 }, (_, i) => `L${i}`).join('\n'));
    const withLog = cli(['--results', results, '--exit', '1', '--log', logFile]);
    expect(withLog.out.trim().split('\n').slice(1)).toEqual(Array.from({ length: 20 }, (_, i) => `L${i + 10}`));
  });

  it('(AC-O46-5) (TC-8) real CLI: OK exits 0 silently, the other four exit 1', () => {
    const dir = tmp();
    const run = (report, exit, log) => {
      const { results, logFile } = writeFiles(dir, report, log);
      return cli(['--results', results, '--exit', String(exit), ...(log === undefined ? [] : ['--log', logFile])]);
    };
    const ok = run(okReport(), 0);
    expect(ok).toEqual({ code: 0, out: '', err: '' });
    const failing = [run(assertReport(), 1), run(hookReport(), 1), run(okReport(), 1, 'Unhandled Errors\nx'), run('', 1)];
    for (const r of failing) {
      expect(r.code).toBe(1);
      expect(r.out).toContain(P);
    }
    expect(failing.map((r) => r.out.split(' ')[1])).toEqual(['TEST_FAILED', 'TEST_FAILED', 'UNHANDLED_ERROR', 'NO_REPORT']);
  });

  it('(AC-O46-5) (TC-9) bad arguments exit 1 with ERROR and never 0', () => {
    const { results } = writeFiles(tmp(), okReport());
    const cases = [
      ['--exit', '0'],
      ['--results', results, '--exit', 'abc'],
      ['--results', results, '--exit', '-1'],
      ['--results', results, '--exit', '0', '--bogus', 'x'],
      ['--results', results],
      ['--results'],
    ];
    for (const args of cases) {
      const r = cli(args);
      expect(r.code, args.join(' ')).toBe(1);
      expect(`${r.out}${r.err}`).toContain(`${P} ERROR`);
    }
  });

  it('(AC-O46-5) (TC-10) --exit 0 with a failing report is TEST_FAILED and exit 1', () => {
    const { results } = writeFiles(tmp(), assertReport());
    const r = cli(['--results', results, '--exit', '0']);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${P} TEST_FAILED`);
    expect(cls(real, { exitCode: 0, report: assertReport() }).category).toBe('TEST_FAILED');
  });

  it('(AC-O46-5) (TC-9) an internal exception becomes ERROR and exit 1', () => {
    const errs = [];
    const code = real.run(['--results', 'r', '--exit', '1'], {
      out: () => {
        throw new Error('out broke');
      },
      err: (s) => errs.push(s),
      readFile: () => JSON.stringify(assertReport()),
    });
    expect(code).toBe(1);
    expect(errs[0]).toContain(`${P} ERROR`);
  });

  it('(AC-O46-6) (TC-11) does not leak env values and writes no files', () => {
    const dir = tmp();
    const { results, logFile } = writeFiles(dir, assertReport(), 'some log line');
    const before = readdirSync(dir).sort();
    const canary = 'CANARY-o046-secret-value';
    const runs = [
      cli(['--results', results, '--exit', '1', '--log', logFile], { O46_CANARY: canary, GITHUB_TOKEN: canary }),
      cli(['--results', join(dir, 'missing.json'), '--exit', '1'], { O46_CANARY: canary }),
      cli(['--results', results, '--exit', 'x'], { O46_CANARY: canary }),
    ];
    for (const r of runs) expect(`${r.out}${r.err}`).not.toContain(canary);
    expect(readdirSync(dir).sort()).toEqual(before);
    const text = readFileSync(SRC, 'utf8');
    expect(text).not.toMatch(/process\.env|fetch\(|writeFile|appendFile|node:https?|node:net/);
    const imports = [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.every((m) => m.startsWith('node:'))).toBe(true);
  });

  it('(AC-O46-7) (TC-12) the real module passes every behaviour check', () => {
    expect(failedChecks(real)).toEqual([]);
  });

  it.each(MUTANTS)('(AC-O46-7) (TC-12) mutant %s makes at least one check fail', async (_id, from, to) => {
    const dir = tmp();
    const file = join(dir, 'vitest-fail-summary.mjs');
    writeFileSync(file, mutate(readFileSync(SRC, 'utf8'), from, to));
    const mod = await load(file);
    expect(failedChecks(mod).length).toBeGreaterThan(0);
  });

  it('(AC-O46-7) (TC-13) a missing mutation anchor fails instead of being skipped', () => {
    const src = readFileSync(SRC, 'utf8');
    for (const [, from, to] of MUTANTS) expect(() => mutate(src, from, to)).not.toThrow();
    expect(() => mutate(src, `${MUTANTS[0][1]}-not-there`, 'x')).toThrow(/anchor not found/);
  });
});
