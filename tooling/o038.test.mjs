// O-038 vitest wrapper (SRE): the wiring tests live under .github/scripts, which vitest does
// not collect, so ac-coverage would never see AC-O38-5..10 / TC-13..19. This file runs those
// suites and asserts on their real output and on the real files.
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWorkflow, AUTORERUN_IF } from '../.github/scripts/ci-workflow-check.mjs';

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
  suites.script = run('bash', [join(scripts, 'ci-autorerun-test.sh')]);
  suites.workflow = run(process.execPath, [join(scripts, 'ci-workflow-check.mjs'), repo]);
  suites.workflowTests = run(process.execPath, ['--test', join(scripts, 'ci-workflow-check.test.mjs')]);
  suites.failOpen = run(process.execPath, [join(scripts, 'fail-open-lint.mjs'), repo]);
}, 180_000);

const okLines = (label) => suites.script.out.split('\n').filter((l) => l.startsWith(`ok   ${label} `));
const passed = (name) => new RegExp(`^✔ mutation ${name} `, 'm').test(suites.workflowTests.out);
const arPassed = (...ns) => { for (const n of ns) expect(passed(`AR-M${String(n)}`), `AR-M${String(n)}`).toBe(true); };

describe('O-038 vitest wrapper (ac-coverage)', () => {
  it('script suites used by AC/TC all exit 0', () => {
    for (const [name, r] of Object.entries(suites)) expect(r.code, `${name}:\n${r.out}`).toBe(0);
    expect(suites.script.out).toMatch(/^ci-autorerun-test: OK \(18 cases, 9 mutants killed\)$/m);
    expect(suites.workflow.out).toMatch(/ci-workflow-check: OK/);
  });

  it('(AC-O38-5) (TC-16) ci-autorerun.yml: workflow_run on ci, guards, least privilege, no PR checkout, script only', () => {
    const text = read('.github/workflows/ci-autorerun.yml');
    const wf = parseWorkflow(text);
    expect(wf.events).toEqual(['workflow_run']);
    expect(text).toMatch(/^permissions: \{\}$/m);
    expect([...wf.jobs.keys()]).toEqual(['rerun']);
    const job = wf.jobs.get('rerun');
    expect(job.if).toBe(AUTORERUN_IF);
    expect(job.if).toContain('github.event.workflow_run.run_attempt == 1');
    expect(job.permissions).toEqual({ contents: 'read', actions: 'write' });
    expect(Number(job.timeout)).toBeLessThanOrEqual(5);
    expect(job.steps.filter((s) => s.run !== '').map((s) => s.run)).toEqual(['bash .github/scripts/ci-autorerun.sh']);
    expect(text).not.toMatch(/^\s+ref\s*:|secrets\.|pull_request_target/m);
    expect(text).toMatch(/persist-credentials: false/);
    arPassed(1, 2, 4, 7, 8, 9, 10, 11, 12, 13, 14, 21, 24);
  });

  it('(AC-O38-6) (TC-13) rerun: exactly one rerun-failed-jobs and the rerun evidence line', () => {
    for (const l of ['A1', 'A2', 'A3', 'A4', 'A18']) expect(okLines(l), l).toHaveLength(1);
    expect(suites.script.out).not.toMatch(/^FAIL /m);
  });

  it('(AC-O38-6) (TC-14) skip: no POST, skip evidence line with the reason', () => {
    for (const l of ['A5', 'A6', 'A7', 'A8', 'A9']) expect(okLines(l), l).toHaveLength(1);
  });

  it('(AC-O38-6) (TC-15) API / JSON / policy failures exit non-zero and never re-run', () => {
    for (const l of ['A10', 'A11', 'A12', 'A13', 'A14', 'A15', 'A16', 'A17']) expect(okLines(l), l).toHaveLength(1);
    arPassed(22);
  });

  it('(AC-O38-7) (TC-16) budget 1 for ci-autorerun.yml; ci.yml budget, jobs and timeouts unchanged; test wired', () => {
    const budget = JSON.parse(read('.github/ci-budget.json')).max_jobs;
    expect(budget['ci-autorerun.yml']).toBe(1);
    expect(budget['ci.yml']).toBe(7);
    const ci = read('.github/workflows/ci.yml');
    const wf = parseWorkflow(ci);
    expect([...wf.jobs.keys()]).toEqual(['ci-guard', 'check', 'taskcheck', 'bundle', 'db', 'e2e', 'ci-ok']);
    expect([...wf.jobs.values()].map((j) => j.timeout)).toEqual(['10', '10', '40', '10', '20', '20', '10']);
    const pg = wf.jobs.get('ci-guard').steps.find((s) => s.name === 'pushguard tests').run;
    expect(pg.split('\n').filter((l) => l.trim() === 'bash .github/scripts/ci-autorerun-test.sh')).toHaveLength(1);
    arPassed(15, 16);
  });

  it('(AC-O38-8) (TC-17) RUNBOOK §2.5: corrected root cause with raw lines, auto re-run rules, evidence, manual re-run', () => {
    const rb = read('docs/RUNBOOK.md');
    const at = rb.indexOf('### 2.5 `supabase start` 重試與診斷（O-031）');
    expect(at).toBeGreaterThan(0);
    const sec = rb.slice(at, rb.indexOf('\n## 3. ', at));
    for (const s of ['**更正（O-038', '46677906196', '142754451214', 'Runner.Worker', ':443', 'supabase-start: reserved ports now: 54320-54329',
      'supabase-start: FAILED: after 3 attempt(s), kind=port-bind: attempts exhausted', '**自動重跑（O-038', 'run_attempt == 1',
      'ci-autorerun: run <id> attempt 1: rerun (taskcheck)', 'Re-run failed jobs', '不要只重跑 `ci-ok`', '**未驗證**', 'rerun-failed-jobs']) {
      expect(sec, s).toContain(s);
    }
    // O-031 strings stay (tooling/o031.test.mjs checks them too).
    for (const s of ['**根因判斷', '**重試規則**', '**證據行與診斷怎麼讀**', '**CLI 仍釘 3.2.0']) expect(sec, s).toContain(s);
  });

  it('(AC-O38-9) (TC-18) weakened wiring is caught (script and workflow mutants)', () => {
    expect(suites.script.out.match(/^ok {3}mutant '.+' killed$/gm)).toHaveLength(9);
    expect(suites.script.out).not.toMatch(/survived/);
    for (const n of ['skip still POSTs rerun', 'API errors exit 0', 'POST failure only echoed', 'POST twice']) expect(suites.script.out).toContain(`ok   mutant '${n}' killed`);
    arPassed(3, 5, 6, 17, 18, 19, 20);
  });

  it('(AC-O38-10) (TC-19) no unallowed || true / continue-on-error in the new files', () => {
    expect(suites.failOpen.code).toBe(0);
    for (const rel of ['.github/workflows/ci-autorerun.yml', '.github/scripts/ci-autorerun.sh', '.github/scripts/ci-autorerun-test.sh', 'tooling/ci-autorerun.mjs']) {
      expect(read(rel), rel).not.toMatch(/\|\|\s*(true|:)(\s|$)|continue-on-error/);
    }
    arPassed(23);
  });
});
