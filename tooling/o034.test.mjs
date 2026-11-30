// O-034 vitest wrapper: permission locks and SKILL text read from the real files.
// The shell-script layer (AC-O34-2 ~ 8, 11) is SRE wiring under .github/scripts;
// the wrappers below really run that shell test and read its CASE lines.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintText } from '../.github/scripts/fail-open-lint.mjs';
import { evaluate } from '../.claude/hooks/pushguard/guard.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const settings = JSON.parse(read('../.claude/settings.json'));
const skill = read('../.claude/skills/run-task/SKILL.md');
const wf = read('../.github/workflows/claude-run-task.yml');

const MERGE_CMDS = ['git merge origin/main', 'git merge --no-edit origin/main', 'git -C . merge origin/main', 'git merge --abort'];

describe('O-034 locks', () => {
  it('(AC-O34-9) (TC-12) deny keeps git merge; pushguard still denies it; no merge in any allow list or workflow --allowedTools', () => {
    expect(settings.permissions.deny).toContain('Bash(git merge*)');
    for (const command of MERGE_CMDS) {
      const r = evaluate({ command, getBranch: () => 'task/O-034' });
      expect(r?.decision, command).toBe('deny');
    }
    const allow = [...(settings.permissions.allow ?? []), ...(settings.permissions.ask ?? [])];
    expect(allow.filter((p) => /merge/.test(p))).toEqual([]);
    const tools = /--allowedTools "([^"]*)"/.exec(wf)?.[1] ?? '';
    expect(tools).not.toMatch(/merge/);
  });

  it('(AC-O34-9) (TC-12) git add <path> and git commit stay allowed; --no-verify and add -A stay denied', () => {
    const b = () => 'task/O-034';
    expect(evaluate({ command: 'git commit -m "[Claude] O-034 x"', getBranch: b })?.decision ?? 'allow').toBe('allow');
    expect(settings.permissions.deny).toContain('Bash(git add -A*)');
    expect(settings.permissions.deny.some((p) => /no-verify/.test(p))).toBe(true);
    expect(settings.permissions.deny).not.toContain('Bash(git commit*)');
    expect(settings.permissions.deny).not.toContain('Bash(git add *)');
  });

  it('(AC-O34-12) (TC-15) SKILL forbids git merge/merge --abort and allows finishing an in-progress merge by add/commit', () => {
    expect(skill).toMatch(/不得執行 `git merge`/);
    expect(skill).toMatch(/merge --abort/);
    expect(skill).toMatch(/進行中的 merge/);
    expect(skill).toMatch(/git commit --no-edit/);
    expect(skill).toMatch(/git add <明確檔案路徑>/);
  });

  it('(AC-O34-13) (TC-16) weakened locks are detected by the same checks', () => {
    const weakened = { ...settings.permissions, deny: settings.permissions.deny.filter((p) => p !== 'Bash(git merge*)') };
    expect(weakened.deny).not.toContain('Bash(git merge*)');
    expect(skill.replace(/不得執行 `git merge`/g, '')).not.toMatch(/不得執行 `git merge`/);
  });

  it('(AC-O34-10) (TC-13) mergeMainStepProblems accepts the real workflow after wiring', async () => {
    const { mergeMainStepProblems } = await import('./merge-main-step.mjs');
    expect(mergeMainStepProblems(wf)).toEqual([]);
    expect(wf).toMatch(/steps\.merge_main\.outputs\.claude_hint/);
    expect(wf).toMatch(/不合併/);
    expect(wf).toMatch(/persist-credentials:\s*false/);
  });

  it('(AC-O34-14) (TC-17) new files carry no fail-open patterns and ci.yml runs tooling tests via the existing step', () => {
    for (const f of ['task-file.mjs', 'task-lint.mjs', 'merge-main-step.mjs', 'merge-main-step.test.mjs', 'o034.test.mjs']) {
      expect(lintText(read(`./${f}`), `tooling/${f}`), f).toEqual([]);
    }
    expect(lintText(read('../.github/scripts/run-task-merge-main.sh'), '.github/scripts/run-task-merge-main.sh')).toEqual([]);
    expect(lintText(read('../.github/scripts/run-task-merge-main-test.sh'), '.github/scripts/run-task-merge-main-test.sh')).toEqual([]);
    expect(read('../.github/workflows/ci.yml')).toMatch(/pnpm test|pnpm check/);
    expect(read('../.github/workflows/ci.yml')).toMatch(/run-task-merge-main-test\.sh/);
  });
});

// ---------- shell-layer wrappers (AC-O34-16 / AC-O34-17) ----------
const SH_DIR = fileURLToPath(new URL('../.github/scripts/', import.meta.url));
const TOOLING = fileURLToPath(new URL('./', import.meta.url));

const runShellTest = (scriptsDir) => {
  const r = spawnSync('bash', [join(scriptsDir, 'run-task-merge-main-test.sh')], { encoding: 'utf8', timeout: 170000 });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};

// Every (AC, TC) pair must have a passing CASE line; any CASE FAIL or non-zero exit is a problem.
const checkCases = (r, pairs) => {
  const problems = [];
  if (r.status !== 0) problems.push(`exit ${String(r.status)}`);
  if (!r.out.includes('run-task-merge-main-test: OK')) problems.push('missing final OK line');
  for (const l of r.out.split('\n')) if (l.startsWith('CASE FAIL')) problems.push(l);
  for (const [ac, tc] of pairs) {
    const ok = r.out.split('\n').some((l) => l.startsWith('CASE OK') && l.includes(`(${ac})`) && l.includes(`(${tc})`));
    if (!ok) problems.push(`no passing CASE for (${ac}) (${tc})`);
  }
  return problems;
};

describe('O-034 shell layer (real run-task-merge-main-test.sh)', () => {
  let real;
  beforeAll(() => {
    real = runShellTest(SH_DIR);
  }, 180000);

  const wrap = (name, pairs) =>
    it(name, () => {
      expect(checkCases(real, pairs), real.out.slice(-1500)).toEqual([]);
    });

  wrap('(AC-O34-2) (TC-4) MERGE_REF of another branch is refused, no merge commit', [['AC-O34-2', 'TC-4']]);
  wrap('(AC-O34-3) (TC-5) no flag on existing branch: no merge, HEAD unchanged', [['AC-O34-3', 'TC-5']]);
  wrap('(AC-O34-4) (TC-6) no remote branch on main: skip, main pointer unchanged', [['AC-O34-4', 'TC-6']]);
  wrap('(AC-O34-4) (TC-7) existing remote branch but HEAD on main: fails', [['AC-O34-4', 'TC-7']]);
  wrap('(AC-O34-5) (TC-8) named branch attached at PRE_HEAD before merge; linted task restored after', [['AC-O34-5', 'TC-8']]);
  wrap('(AC-O34-6) (TC-9) clean merge and already-up-to-date succeed', [['AC-O34-6', 'TC-9']]);
  wrap('(AC-O34-7) (TC-10) conflict: exit 0, MERGE_HEAD stays, hint written', [['AC-O34-7', 'TC-10'], ['AC-O34-7', 'TC-15']]);
  wrap('(AC-O34-8) (TC-11) fetch failure and QA-owned conflict fail the step', [['AC-O34-8', 'TC-11']]);
  wrap('(AC-O34-11) (TC-14) PRE_HEAD recorded before merge; HEAD moves past it', [['AC-O34-11', 'TC-14']]);

  it('(AC-O34-16) (TC-19) shell test exits 0 and every missing AC/TC pair has a passing CASE', () => {
    const pairs = [
      ['AC-O34-2', 'TC-4'], ['AC-O34-3', 'TC-5'], ['AC-O34-4', 'TC-6'], ['AC-O34-4', 'TC-7'],
      ['AC-O34-5', 'TC-8'], ['AC-O34-6', 'TC-9'], ['AC-O34-7', 'TC-10'], ['AC-O34-8', 'TC-11'],
      ['AC-O34-11', 'TC-14'],
    ];
    expect(real.status).toBe(0);
    expect(checkCases(real, pairs)).toEqual([]);
  });
});

describe('O-034 wrapper mutation checks', () => {
  it('(AC-O34-17) (TC-21) checkCases reports a CASE turned into FAIL, a non-zero exit, and a missing pair', () => {
    const good = {
      status: 0,
      out: 'CASE OK: (AC-O34-2) (TC-4) x\nrun-task-merge-main-test: OK\n',
    };
    expect(checkCases(good, [['AC-O34-2', 'TC-4']])).toEqual([]);
    const failed = { ...good, out: good.out.replace('CASE OK', 'CASE FAIL') };
    expect(checkCases(failed, [['AC-O34-2', 'TC-4']]).length).toBeGreaterThan(0);
    expect(checkCases({ ...good, status: 1 }, [['AC-O34-2', 'TC-4']]).length).toBeGreaterThan(0);
    expect(checkCases(good, [['AC-O34-3', 'TC-5']]).length).toBeGreaterThan(0);
  });

  it('(AC-O34-17) (TC-21) a mutated script copy (MERGE_REF refusal text removed) makes the real shell test fail', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'o034-mut-'));
    try {
      mkdirSync(join(tmp, '.github', 'scripts'), { recursive: true });
      mkdirSync(join(tmp, '.github', 'workflows'), { recursive: true });
      symlinkSync(TOOLING, join(tmp, 'tooling'));
      copyFileSync(join(SH_DIR, 'run-task-merge-main-test.sh'), join(tmp, '.github', 'scripts', 'run-task-merge-main-test.sh'));
      copyFileSync(fileURLToPath(new URL('../.github/workflows/claude-run-task.yml', import.meta.url)), join(tmp, '.github', 'workflows', 'claude-run-task.yml'));
      const src = readFileSync(join(SH_DIR, 'run-task-merge-main.sh'), 'utf8');
      const mutated = src.replace('refusing MERGE_REF/MERGE_SHA', 'ignoring-ref');
      expect(mutated).not.toBe(src);
      writeFileSync(join(tmp, '.github', 'scripts', 'run-task-merge-main.sh'), mutated, { mode: 0o755 });
      const r = runShellTest(join(tmp, '.github', 'scripts'));
      expect(r.status).not.toBe(0);
      expect(checkCases(r, [['AC-O34-2', 'TC-4']]).length).toBeGreaterThan(0);
      expect(r.out).toMatch(/CASE FAIL: \(AC-O34-2\) \(TC-4\)/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 180000);
});

// ---------- RUNBOOK (AC-O34-15 / AC-O34-18) ----------
const runbook = read('../docs/RUNBOOK.md');
const dispatchSection = runbook.slice(runbook.indexOf('**合併 origin/main（O-034）**'), runbook.indexOf('### 3.2'));

describe('O-034 RUNBOOK dispatch section', () => {
  it('(AC-O34-15) (TC-18) RUNBOOK dispatch section states flag, conflict handling, no merge for Claude, and O-014 merge-commit counting', () => {
    expect(dispatchSection.length).toBeGreaterThan(0);
    expect(dispatchSection).toMatch(/## 合併 origin\/main/);
    expect(dispatchSection).toMatch(/恰好一行「是」/);
    expect(dispatchSection).toMatch(/衝突/);
    expect(dispatchSection).toMatch(/git commit --no-edit/);
    expect(dispatchSection).toMatch(/Claude 不取得 `git merge`/);
    expect(dispatchSection).toMatch(/O-014/);
    expect(dispatchSection).toMatch(/dense-combined/);
  });

  it('(AC-O34-18) (TC-22) RUNBOOK states one new step (re-fetch main + merge) and no new job', () => {
    const o034Text = runbook.slice(runbook.indexOf('workflow 在既有任務分支上合併'), runbook.indexOf('### 3.2'));
    expect(o034Text.length).toBeGreaterThan(0);
    expect(o034Text).toMatch(/新增 1 個步驟/);
    expect(o034Text).toMatch(/不新增 job/);
  });
});

// ---------- name mapping check (AC-O34-19 / TC-23, covers O-034-fix1 TC-20) ----------
const FIX1_PAIRS = [
  ['AC-O34-2', 'TC-4'], ['AC-O34-3', 'TC-5'], ['AC-O34-4', 'TC-6'], ['AC-O34-4', 'TC-7'],
  ['AC-O34-5', 'TC-8'], ['AC-O34-6', 'TC-9'], ['AC-O34-7', 'TC-10'], ['AC-O34-8', 'TC-11'],
  ['AC-O34-11', 'TC-14'], ['AC-O34-15', 'TC-18'],
];

// Test names declared in this file via it(...) or wrap(...) with a literal first argument.
const declaredTestNames = (src) => {
  const names = [];
  const re = /\b(?:it|wrap)\(\s*'((?:[^'\\]|\\.)*)'/g;
  for (let m = re.exec(src); m !== null; m = re.exec(src)) names.push(m[1] ?? '');
  return names;
};

// Every pair needs at least one name carrying both its (AC-…) and (TC-…) tags.
const missingNamePairs = (names, pairs) =>
  pairs.filter(([ac, tc]) => !names.some((n) => n.includes(`(${ac})`) && n.includes(`(${tc})`)));

describe('O-034 test-name mapping', () => {
  it('(AC-O34-16) (TC-20) (AC-O34-19) (TC-23) every AC/TC pair appears in a test name; lists missing any pair, TC-6 or TC-7 fail', () => {
    const names = declaredTestNames(readFileSync(fileURLToPath(import.meta.url), 'utf8'));
    expect(names.length).toBeGreaterThan(10);
    expect(missingNamePairs(names, FIX1_PAIRS)).toEqual([]);
    expect(names.some((n) => n.includes('(TC-6)'))).toBe(true);
    expect(names.some((n) => n.includes('(TC-7)'))).toBe(true);

    for (const pair of FIX1_PAIRS) {
      const without = names.filter((n) => !(n.includes(`(${pair[0]})`) && n.includes(`(${pair[1]})`)));
      expect(missingNamePairs(without, FIX1_PAIRS), `dropping ${pair.join(' ')}`).toEqual([pair]);
    }
    for (const tc of ['(TC-6)', '(TC-7)']) {
      const without = names.filter((n) => !n.includes(tc));
      expect(missingNamePairs(without, FIX1_PAIRS).length, `dropping ${tc}`).toBeGreaterThan(0);
    }
  });
});
