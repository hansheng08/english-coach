// O-039 vitest wrapper (SRE): the wiring tests live under .github/scripts, which vitest does not
// collect, so ac-coverage would never see AC-O39-1..12 / TC-1..15. This file runs those suites
// and asserts on their real output and on the real files.
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWorkflow, NOTIFY_STEP, NOTIFY_IF, NOTIFY_ENV } from '../.github/scripts/ci-workflow-check.mjs';
import { lintText } from '../.github/scripts/fail-open-lint.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const scripts = join(repo, '.github', 'scripts');
const read = (rel) => readFileSync(join(repo, rel), 'utf8');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: repo });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const suites = {};

beforeAll(() => {
  suites.script = run('bash', [join(scripts, 'ci-finished-test.sh')]);
  suites.workflow = run(process.execPath, [join(scripts, 'ci-workflow-check.mjs'), repo]);
  suites.workflowTests = run(process.execPath, ['--test', join(scripts, 'ci-workflow-check.test.mjs')]);
  suites.failOpen = run(process.execPath, [join(scripts, 'fail-open-lint.mjs'), repo]);
}, 180_000);

const okLines = (label) => suites.script.out.split('\n').filter((l) => l.startsWith(`ok   ${label} `));
const passed = (name) => new RegExp(`^✔ mutation ${name} `, 'm').test(suites.workflowTests.out);
const nfPassed = (...ns) => { for (const n of ns) expect(passed(`NF-M${String(n)}`), `NF-M${String(n)}`).toBe(true); };

describe('O-039 vitest wrapper (ac-coverage)', () => {
  it('script suites used by AC/TC all exit 0', () => {
    for (const [name, r] of Object.entries(suites)) expect(r.code, `${name}:\n${r.out}`).toBe(0);
    expect(suites.script.out).toMatch(/^ci-finished-test: OK \(\d+ cases, 13 mutants killed\)$/m);
    expect(suites.script.out).not.toMatch(/^FAIL /m);
    expect(suites.workflow.out).toMatch(/ci-workflow-check: OK/);
  });

  it('(AC-O39-2) (AC-O39-5) (TC-1) one POST with the 9 fields and types, and the evidence line', () => {
    expect(okLines('A1')).toHaveLength(1);
  });

  it('(AC-O39-2) (AC-O39-3) (TC-2) (TC-3) (TC-4) conclusion and ci_ok_result for failure, cancelled and a Decide that did not run', () => {
    for (const l of ['A2', 'A3', 'A4a', 'A4b', 'A4c', 'A4d', 'A4e']) expect(okLines(l), l).toHaveLength(1);
  });

  it('(AC-O39-2) (TC-5) re-run attempts 2 and 3 send the integer run_attempt', () => {
    for (const l of ['A5-2', 'A5-3']) expect(okLines(l), l).toHaveLength(1);
  });

  it('(AC-O39-4) (TC-6) bad inputs exit 1 with no curl and no gh call', () => {
    expect(okLines('A6').length).toBeGreaterThanOrEqual(13);
  });

  it('(AC-O39-5) (TC-7) (TC-8) failures warn and exit 1 without leaking; one transient failure is retried once', () => {
    for (const l of ['A7a', 'A7b', 'A7c', 'A7d', 'A7e', 'A8']) expect(okLines(l), l).toHaveLength(1);
  });

  it('(AC-O39-2) (TC-9) a hostile branch name stays data', () => {
    expect(okLines('A9')).toHaveLength(1);
  });

  it('(AC-O39-1) (AC-O39-6) (AC-O39-7) (AC-O39-8) (TC-10) (TC-11) ci-ok: Decide id, notify step last, the only continue-on-error, secrets only there', () => {
    const text = read('.github/workflows/ci.yml');
    const ok = parseWorkflow(text).jobs.get('ci-ok');
    expect(ok.steps.at(-1).name).toBe(NOTIFY_STEP);
    expect(ok.steps.at(-1).if).toBe(NOTIFY_IF);
    expect(ok.steps.at(-1).env).toEqual(NOTIFY_ENV);
    expect(ok.steps.find((s) => s.name === 'Decide').id).toBe('decide');
    expect(text.match(/^\s*continue-on-error\s*:/gm)).toHaveLength(1);
    expect(text.match(/secrets\./g)).toHaveLength(2);
    expect(text).not.toMatch(/pull_request_target/);
    nfPassed(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25);
  });

  it('(AC-O39-6) (AC-O39-12) (TC-12) fail-open-lint passes on the real ci.yml and catches it without the o004-allow reason', () => {
    expect(suites.failOpen.code).toBe(0);
    const text = read('.github/workflows/ci.yml');
    expect(lintText(text, 'ci.yml')).toHaveLength(0);
    const without = text.replace(/ {8}# o004-allow:[^\n]*\n/, '');
    expect(without).not.toBe(text);
    expect(lintText(without, 'ci.yml').map((h) => h.kind)).toEqual(['continue-on-error']);
    for (const rel of ['.github/scripts/ci-finished.sh', '.github/scripts/ci-finished-test.sh']) {
      expect(read(rel), rel).not.toMatch(/\|\|\s*(true|:)(\s|$)|\|\|\s*exit\s+0\b|^\s*continue-on-error/m);
    }
  });

  it('(AC-O39-9) (TC-13) no new workflow, ci-budget unchanged, 7 ci.yml jobs, timeouts, pushguard tests runs the new test', () => {
    const budget = JSON.parse(read('.github/ci-budget.json')).max_jobs;
    expect(budget['ci.yml']).toBe(7);
    expect(Object.keys(budget).sort()).toEqual(['ci-autorerun.yml', 'ci-supersede.yml', 'ci.yml', 'claude-run-task.yml', 'claude.yml', 'g3-comment-guard.yml', 'notify-grok.yml', 'poc-spike.yml']);
    expect(existsSync(join(repo, '.github/workflows/notify-ci-finished.yml'))).toBe(false);
    expect(readdirSync(join(repo, '.github/workflows')).filter((n) => /\.ya?ml$/.test(n)).sort()).toEqual(Object.keys(budget).sort());
    const wf = parseWorkflow(read('.github/workflows/ci.yml'));
    expect([...wf.jobs.keys()]).toEqual(['ci-guard', 'check', 'taskcheck', 'bundle', 'db', 'e2e', 'ci-ok']);
    expect([...wf.jobs.values()].map((j) => j.timeout)).toEqual(['10', '10', '40', '10', '20', '20', '10']);
    const pg = wf.jobs.get('ci-guard').steps.find((s) => s.name === 'pushguard tests').run;
    expect(pg.split('\n').filter((l) => l.trim() === 'bash .github/scripts/ci-finished-test.sh')).toHaveLength(1);
    nfPassed(26);
  });

  it('(AC-O39-10) (TC-14) RUNBOOK §6.9: payload table, conclusion, missing, trade-off and exception, how to read a failure, O-038, cost, unverified', () => {
    const rb = read('docs/RUNBOOK.md');
    const at = rb.indexOf('### 6.9 O-039');
    expect(at).toBeGreaterThan(0);
    const sec = rb.slice(at, rb.indexOf('\n## 7. ', at));
    for (const s of ['`Notify Grok: ci-finished (best effort)`', '| `conclusion` |', '`missing`', 'continue-on-error: true', 'o004-allow', '::warning::ci-finished: not sent', 'NOT sent',
      '恰好一個 `continue-on-error`', '**secret 範圍**', 'private', '0／285', 'O-038', '`run_attempt`', '**未驗證**', 'GROK_CHIEF_WEBHOOK_URL', 'ci-budget.json']) {
      expect(sec, s).toContain(s);
    }
  });

  it('(AC-O39-11) (TC-15) weakened script and ci.yml are caught (13 script mutants, 26 ci.yml mutants)', () => {
    expect(suites.script.out.match(/^ok {3}mutant '.+' killed$/gm)).toHaveLength(13);
    expect(suites.script.out).not.toMatch(/survived/);
    for (const n of ['Decide skipped counted as success', 'send failure exits 0', 'missing secret still sends', 'three attempts', 'warning prints the URL', 'run_id sent as a string']) {
      expect(suites.script.out).toContain(`ok   mutant '${n}' killed`);
    }
    nfPassed(1, 2, 3, 5, 6, 8, 9, 10, 13, 16, 18, 19, 26);
  });
});
