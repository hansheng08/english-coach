// O-040 vitest wrapper (SRE): the post-check ac-coverage tests are a bash script and a
// node:test file under .github/scripts, which vitest does not collect, so ac-coverage would
// never see AC-O40-1 ~ AC-O40-10 / TC-1 ~ TC-10. This file runs those suites and asserts on
// their real output (it never just names the ids).
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintText } from '../.github/scripts/fail-open-lint.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const scripts = join(repo, '.github', 'scripts');
const read = (p) => readFileSync(join(repo, p), 'utf8');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: repo, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}


// The inputs claude-permission-check.mjs reads (same list as its own test file).
const PERM_FILES = [
  '.claude/settings.json',
  '.claude/skills/run-task/SKILL.md',
  '.github/workflows/claude-run-task.yml',
  '.github/scripts/verify-push.sh',
  '.github/scripts/run-task-post-check.sh',
  '.github/scripts/run-task-validate-id.sh',
  '.github/scripts/run-task-pre-head.sh',
  '.github/scripts/run-task-usage-limit.sh',
  '.github/scripts/run-task-merge-main.sh',
  '.github/scripts/taskcheck.sh',
];
const YML = '.github/workflows/claude-run-task.yml';
const SETTINGS = '.claude/settings.json';

// Copy the real inputs to a temp root, apply `mutate(files)`, run the real CLI there.
function runMutated(mutate) {
  const root = mkdtempSync(join(tmpdir(), 'o040-perm-'));
  try {
    const files = {};
    for (const f of PERM_FILES) files[f] = read(f);
    mutate(files);
    for (const f of PERM_FILES) {
      mkdirSync(join(root, f, '..'), { recursive: true });
      writeFileSync(join(root, f), files[f]);
    }
    return run(process.execPath, [join(scripts, 'claude-permission-check.mjs'), root]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function editSettings(files, fn) {
  const j = JSON.parse(files[SETTINGS]);
  fn(j.permissions);
  files[SETTINGS] = JSON.stringify(j, null, 2);
}

const suites = {};

beforeAll(() => {
  suites.postCheck = run('bash', [join(scripts, 'run-task-post-check-test.sh')]);
  suites.permTests = run(process.execPath, ['--test', join(scripts, 'claude-permission-check.test.mjs')]);
  suites.permCheck = run(process.execPath, [join(scripts, 'claude-permission-check.mjs'), repo]);
  suites.failOpen = run(process.execPath, [join(scripts, 'fail-open-lint.mjs'), repo]);
  suites.wfCheck = run(process.execPath, [join(scripts, 'ci-workflow-check.mjs'), repo]);
}, 300_000);

const lines = (out, tag) => out.split('\n').filter((l) => l.startsWith('CASE OK') && l.includes(tag));

describe('O-040 vitest wrapper (ac-coverage)', () => {
  it('script suites used by AC/TC all exit 0', () => {
    for (const [name, r] of Object.entries(suites)) expect(r.code, `${name}:\n${r.out}`).toBe(0);
    expect(suites.postCheck.out).not.toMatch(/CASE FAIL/);
  });

  it('(AC-O40-1) (AC-O40-2) (TC-1) one ac-coverage call after Vitest and before the summary, taskcheck push-mode flags, no --tap or --playwright', () => {
    const [l] = lines(suites.postCheck.out, '(TC-1)');
    expect(l).toBeDefined();
    expect(l).toContain('ac-coverage --branch task/O-908 --results RESULTS --tasks-dir TASKS --e2e-skipped --event push');
    const calls = l.slice(l.indexOf('calls='));
    expect(calls).not.toContain('--tap');
    expect(calls).not.toContain('--playwright');
    const src = read('.github/scripts/run-task-post-check.sh');
    expect(src).toContain('--results "$RESULTS"');
    expect(src).toContain('--vitest "$RESULTS"');
    expect(src.indexOf('ac-coverage.mjs" "${ac_args[@]}"')).toBeGreaterThan(src.indexOf('[[ -s "$RESULTS" ]]'));
    expect(src.indexOf('ac-coverage.mjs" "${ac_args[@]}"')).toBeLessThan(src.indexOf('verify-summary.mjs" --task'));
  });

  it('(AC-O40-2) (TC-2) a .tap per pgTAP file, sorted, before --e2e-skipped, when supabase/config.toml exists', () => {
    const [l] = lines(suites.postCheck.out, '(TC-2)');
    expect(l).toContain('--tasks-dir TASKS --tap TAP/a.tap --tap TAP/b.tap --e2e-skipped --event push');
  });

  it('(AC-O40-3) (TC-3) ac-coverage failure is red and named, other failures stay on the list, the summary is still written', () => {
    expect(lines(suites.postCheck.out, '(AC-O40-3) (TC-3)').length).toBeGreaterThanOrEqual(2);
  });

  it('(AC-O40-4) (TC-4) missing or unusable input is red (ac-coverage-input / ac-coverage / db-test), never skipped', () => {
    const l = lines(suites.postCheck.out, '(AC-O40-4) (TC-4)');
    expect(l.length).toBeGreaterThanOrEqual(5);
    expect(l.some((x) => x.includes('BRANCH invalid') && x.includes('calls=none'))).toBe(true);
    expect(l.some((x) => x.includes('BASE_REF without docs/tasks') && x.includes('calls=none'))).toBe(true);
    expect(l.some((x) => x.includes('no .tap') || x.includes('wrote no .tap'))).toBe(true);
    const src = read('.github/scripts/run-task-post-check.sh');
    expect(src).toContain('FAILED+=(ac-coverage-input)');
    expect(src).toContain('FAILED+=(ac-coverage)');
  });

  it('(AC-O40-5) (TC-5) taskcheck.sh (push) and the post-check hand ac-coverage the same arguments, with and without TAP', () => {
    const l = lines(suites.postCheck.out, '(AC-O40-5) (TC-5)').filter((x) => x.includes('pass ac-coverage the same arguments'));
    expect(l).toHaveLength(2);
    expect(l.some((x) => x.includes('no pgTAP'))).toBe(true);
    expect(l.some((x) => x.includes('with pgTAP'))).toBe(true);
  });

  it('(AC-O40-6) (TC-6) pnpm check:ac allowed by settings and workflow, listed in --allowedTools, pnpm add unapproved, existing checks pass', () => {
    expect(suites.permCheck.code).toBe(0);
    expect(suites.permCheck.out).toMatch(/Bash "pnpm check:ac": settings=allow actions=allow workflow=listed/);
    expect(suites.permCheck.out).toMatch(/Bash "pnpm check:ac --results x\.json": settings=allow actions=allow workflow=listed/);
    expect(suites.permCheck.out).not.toMatch(/Bash "pnpm add zod": settings=allow/);
    expect(suites.permCheck.out).not.toMatch(/Bash "pnpm add zod": settings=\w+ actions=allow/);
    expect(read(YML)).toContain('Bash(pnpm check:ac*)');
    expect(JSON.parse(read(SETTINGS)).permissions.allow).toContain('Bash(pnpm check*)');
    expect(suites.permTests.code).toBe(0);
    // Negative: settings no longer allow it, or it moves to ask / deny -> the checker exits 1.
    const noAllow = runMutated((f) => editSettings(f, (p) => {
      const n = p.allow.length;
      p.allow = p.allow.filter((x) => x !== 'Bash(pnpm check*)');
      expect(p.allow).toHaveLength(n - 1);
    }));
    expect(noAllow.code, noAllow.out).toBe(1);
    expect(noAllow.out).toMatch(/settings\.json does not allow "pnpm check:ac" \(got none\) \(O-040\)/);
    const ask = runMutated((f) => editSettings(f, (p) => { p.ask.push('Bash(pnpm check:ac*)'); }));
    expect(ask.code, ask.out).toBe(1);
    expect(ask.out).toMatch(/settings\.json does not allow "pnpm check:ac" \(got ask\) \(O-040\)/);
    const deny = runMutated((f) => editSettings(f, (p) => { p.deny.push('Bash(pnpm check:ac*)'); }));
    expect(deny.code, deny.out).toBe(1);
    expect(deny.out).toMatch(/settings\.json does not allow "pnpm check:ac" \(got deny\) \(O-040\)/);
  });

  it('(AC-O40-7) (TC-7) no new fail-open, job budget unchanged, other checks still pass', () => {
    expect(suites.failOpen.code).toBe(0);
    expect(suites.wfCheck.code).toBe(0);
    for (const f of ['.github/scripts/run-task-post-check.sh', '.github/scripts/run-task-post-check-test.sh', '.github/scripts/claude-permission-check.mjs']) {
      expect(lintText(read(f), f), f).toEqual([]);
    }
    const budget = JSON.parse(read('.github/ci-budget.json')).max_jobs;
    expect(budget['claude-run-task.yml']).toBe(2);
    expect(budget['ci.yml']).toBe(7);
    // O-047 (2026-12-05 23:13 Hansheng 核准): no longer freeze
    // .github/scripts/taskcheck.sh or .github/workflows/ci.yml. The other four stay frozen.
    const frozen = [
      '.github/scripts/run-task-outcome.sh',
      'tooling/verify-summary.mjs',
      'tooling/ac-coverage.mjs',
      '.github/ci-budget.json',
    ];
    expect(frozen).toEqual([
      '.github/scripts/run-task-outcome.sh',
      'tooling/verify-summary.mjs',
      'tooling/ac-coverage.mjs',
      '.github/ci-budget.json',
    ]);
    expect(frozen).not.toContain('.github/scripts/taskcheck.sh');
    expect(frozen).not.toContain('.github/workflows/ci.yml');
    const base = run('git', ['rev-parse', '--verify', '--quiet', 'origin/main^{commit}']);
    if (base.code === 0) {
      const d = run('git', ['diff', '--no-renames', '--name-only', 'origin/main...HEAD']);
      const changed = d.out.split('\n').filter(Boolean);
      for (const f of frozen) {
        expect(changed, f).not.toContain(f);
      }
    }
  });

  it('(AC-O40-8) (TC-8) every post-check mutant m1~m9 is killed, and the --allowedTools mutant m10', () => {
    const killed = suites.postCheck.out.split('\n').filter((l) => l.startsWith('MUTANT KILLED: (AC-O40-8) (TC-8)'));
    expect(killed.map((l) => /\) (m\d):/.exec(l)?.[1])).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9']);
    expect(suites.postCheck.out).not.toMatch(/survived/);
    // m10: the --allowedTools entry is dropped -> the permission checker must fail.
    const m10 = runMutated((f) => {
      const before = f[YML];
      f[YML] = f[YML].replace(' Bash(pnpm check:ac*),', '');
      expect(f[YML]).not.toBe(before);
    });
    expect(m10.code, m10.out).toBe(1);
    expect(m10.out).toMatch(/--allowedTools does not list "pnpm check:ac" \(O-040\)/);
  });

  it('(AC-O40-9) (TC-9) RUNBOOK 6.10 has the six required items and no secrets, local paths or tokens', () => {
    const md = read('docs/RUNBOOK.md');
    const start = md.indexOf('### 6.10 O-040');
    // O-048: the slice covers only section 6.10, ending at the next ### or ## heading.
    const next = /\n#{2,3} /g;
    next.lastIndex = start + 1;
    const m = next.exec(md);
    const end = m ? m.index : -1;
    expect(end).toBeGreaterThan(start);
    expect(start).toBeGreaterThan(0);
    const sec = md.slice(start, end);
    for (const id of ['45866298797', '46105189589', 'QA-35', '46871668344']) expect(sec).toContain(id);
    expect(sec).toContain('擋不住那次推送');
    expect(sec).toContain('輸入一致規則');
    for (const n of ['`ac-coverage`', '`ac-coverage-input`', '`db-test`']) expect(sec).toContain(n);
    expect(sec).toContain('成本（private repo）');
    expect(sec).toContain('未驗證');
    expect(sec).not.toMatch(/\/home\/|\/workspace|\/tmp\/|ghp_|Bearer |https?:\/\//);
  });

  it('(AC-O40-10) (TC-10) every AC and TC id of the O-040 ticket is in a test name of this file or its shell and node:test suites', () => {
    const ticket = read('docs/tasks/O-040.md');
    const acs = [...new Set(ticket.match(/AC-O40-\d+/g))];
    const tcs = [...ticket.matchAll(/^\| (TC-\d+) \|/gm)].map((m) => m[1]);
    expect(acs).toHaveLength(10);
    expect(tcs).toHaveLength(10);
    const own = read('tooling/o040.test.mjs');
    const names = [...own.matchAll(/^\s*it\('([^']*)'/gm)].map((m) => m[1]).join('\n');
    for (const a of acs) expect(names, a).toContain(`(${a})`);
    for (const t of tcs) expect(names, t).toContain(`(${t})`);
  });
});
