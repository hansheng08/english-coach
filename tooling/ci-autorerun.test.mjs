import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decideAutoRerun, isMarkedJob, START_STEPS } from './ci-autorerun.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, 'ci-autorerun.mjs');
const SRC = readFileSync(cli, 'utf8');

const LOG_PORT = [
  'supabase-start: attempt 3 failed',
  'supabase-start: FAILED: after 3 attempt(s), kind=port-bind: attempts exhausted',
].join('\n');
const STEP_TC = 'Start local Supabase for pnpm db:test';

const job = (name, over = {}) => ({ name, conclusion: 'success', failedSteps: [], log: null, ...over });
const markedTc = (over = {}) => job('taskcheck', { conclusion: 'failure', failedSteps: [STEP_TC], log: LOG_PORT, ...over });
const ciOk = (over = {}) => job('ci-ok', { conclusion: 'failure', failedSteps: ['Gate'], log: 'needs failed', ...over });
const run = (over = {}) => ({
  id: 46677906196,
  event: 'pull_request',
  sameRepo: true,
  conclusion: 'failure',
  runAttempt: 1,
  jobs: [job('check'), job('db'), job('e2e'), markedTc(), ciOk()],
  ...over,
});

describe('isMarkedJob', () => {
  it('(AC-O38-1) (TC-1) marks the port-bind taskcheck failure', () => {
    expect(isMarkedJob(markedTc())).toBe(true);
    expect(START_STEPS).toContain('Start local Supabase');
  });

  it('(AC-O38-1) (TC-1) marks e2e and db start steps', () => {
    expect(isMarkedJob(job('e2e', { conclusion: 'failure', failedSteps: ['Start local Supabase'], log: LOG_PORT }))).toBe(true);
    const dbStep = 'Verify local Supabase, Auth (signup off), functions health, ADR-009 (1)(2), ADR-010 keys';
    expect(isMarkedJob(job('db', { conclusion: 'failure', failedSteps: [dbStep], log: LOG_PORT }))).toBe(true);
  });

  it('(AC-O38-1) (TC-2) other kinds are not marked', () => {
    for (const kind of ['registry', 'fatal']) {
      const log = `supabase-start: FAILED: after 3 attempt(s), kind=${kind}: x`;
      expect(isMarkedJob(markedTc({ log }))).toBe(false);
    }
  });

  it('(AC-O38-1) (TC-2) both parts of the marker are required, case-sensitive', () => {
    expect(isMarkedJob(markedTc({ log: 'supabase-start: FAILED: after 3 attempt(s)' }))).toBe(false);
    expect(isMarkedJob(markedTc({ log: 'kind=port-bind' }))).toBe(false);
    expect(isMarkedJob(markedTc({ log: 'supabase-start: FAILED: after 3 attempt(s), kind=PORT-BIND' }))).toBe(false);
    expect(isMarkedJob(markedTc({ log: 'Supabase-Start: failed: after 3 kind=port-bind' }))).toBe(false);
    // 兩個片段分在不同行也不算
    expect(isMarkedJob(markedTc({ log: 'supabase-start: FAILED: after 3\nkind=port-bind' }))).toBe(false);
  });

  it('(AC-O38-1) (TC-3) a failure in a non-start step is not marked', () => {
    const other = 'Task lint / scope check / db-test / AC coverage / report lint / mutants / summary';
    expect(isMarkedJob(markedTc({ failedSteps: [other] }))).toBe(false);
    expect(isMarkedJob(markedTc({ failedSteps: ['start local supabase'] }))).toBe(false);
  });

  it('(AC-O38-1) (TC-4) missing conditions are false', () => {
    expect(isMarkedJob(markedTc({ conclusion: 'success' }))).toBe(false);
    expect(isMarkedJob(markedTc({ failedSteps: [] }))).toBe(false);
    expect(isMarkedJob(markedTc({ log: null }))).toBe(false);
    expect(isMarkedJob(null)).toBe(false);
  });
});

describe('decideAutoRerun', () => {
  it('(AC-O38-2) (TC-5) reruns the real case', () => {
    expect(decideAutoRerun(run())).toEqual({ rerun: true, markedJobs: ['taskcheck'] });
  });

  it('(AC-O38-2) (TC-6) e2e marked drags taskcheck along', () => {
    const e2e = job('e2e', { conclusion: 'failure', failedSteps: ['Start local Supabase'], log: LOG_PORT });
    const tc = job('taskcheck', { conclusion: 'failure', failedSteps: ['Download e2e result'], log: 'missing file' });
    expect(decideAutoRerun(run({ jobs: [job('check'), e2e, tc, ciOk()] }))).toEqual({ rerun: true, markedJobs: ['e2e'] });
  });

  it('(AC-O38-2) (TC-6) taskcheck unmarked failure without e2e marked is a real failure', () => {
    const tc = job('taskcheck', { conclusion: 'failure', failedSteps: ['Lint'], log: 'x' });
    const d = decideAutoRerun(run({ jobs: [markedTc({ name: 'db' }), tc, ciOk()] }));
    expect(d.rerun).toBe(false);
    expect(d.reason).toContain('taskcheck');
  });

  it('(AC-O38-2) (TC-2) marked names are sorted', () => {
    const mk = (name, step) => job(name, { conclusion: 'failure', failedSteps: [step], log: LOG_PORT });
    const jobs = [mk('taskcheck', STEP_TC), mk('e2e', 'Start local Supabase'), ciOk()];
    expect(decideAutoRerun(run({ jobs }))).toEqual({ rerun: true, markedJobs: ['e2e', 'taskcheck'] });
  });

  it('(AC-O38-2) (TC-7) a real failure alongside skips with its name', () => {
    const jobs = [job('check', { conclusion: 'failure', failedSteps: ['Test'], log: 'boom' }), markedTc({ name: 'db' }), ciOk()];
    const d = decideAutoRerun(run({ jobs }));
    expect(d.rerun).toBe(false);
    expect(d.reason).toContain('check');
  });

  it('(AC-O38-2) (TC-7) cancelled and timed_out jobs also block', () => {
    for (const conclusion of ['cancelled', 'timed_out']) {
      const jobs = [job('check', { conclusion, log: 'x' }), markedTc(), ciOk()];
      expect(decideAutoRerun(run({ jobs })).rerun).toBe(false);
    }
  });

  it('(AC-O38-2) (TC-8) not the first attempt skips', () => {
    for (const runAttempt of [2, 3]) {
      const d = decideAutoRerun(run({ runAttempt }));
      expect(d.rerun).toBe(false);
      expect(d.reason).toContain(String(runAttempt));
    }
  });

  it('(AC-O38-2) (TC-9) other conditions each skip with a reason', () => {
    const cases = [
      run({ event: 'push' }),
      run({ sameRepo: false }),
      run({ conclusion: 'success' }),
      run({ conclusion: 'cancelled' }),
      run({ jobs: [job('check'), ciOk()] }),
      run({ jobs: [markedTc(), ciOk({ log: null })] }),
      run({ jobs: [markedTc(), job('check', { conclusion: 'failure', log: null }), ciOk()] }),
    ];
    for (const c of cases) {
      const d = decideAutoRerun(c);
      expect(d.rerun).toBe(false);
      expect(d.reason.length).toBeGreaterThan(0);
    }
  });

  it('(AC-O38-2) (TC-9) skipped jobs do not block', () => {
    const jobs = [job('e2e', { conclusion: 'skipped' }), markedTc(), ciOk()];
    expect(decideAutoRerun(run({ jobs })).rerun).toBe(true);
  });
});

describe('fail-closed input', () => {
  it('(AC-O38-3) (TC-10) bad input never reruns', () => {
    const { jobs: _jobs, ...noJobs } = run();
    const bad = [
      noJobs,
      run({ jobs: 'x' }),
      run({ jobs: {} }),
      run({ runAttempt: 0 }),
      run({ runAttempt: 1.5 }),
      run({ runAttempt: '1' }),
      run({ id: 'x' }),
      run({ sameRepo: 'true' }),
      run({ jobs: [{ name: 'taskcheck' }] }),
      run({ jobs: [markedTc({ failedSteps: 'x' })] }),
      run({ jobs: [markedTc({ log: 5 })] }),
      null,
      undefined,
      'run',
      [],
    ];
    for (const b of bad) {
      let d;
      try {
        d = decideAutoRerun(b);
      } catch {
        continue;
      }
      expect(d.rerun).toBe(false);
    }
  });
});

describe('command line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'o038-'));
  const file = (name, content) => {
    const p = join(dir, name);
    writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content));
    return p;
  };
  const exec = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

  it('(AC-O38-4) (TC-11) prints rerun / skip with exit 0', () => {
    const a = exec('decide', file('tc5.json', run()));
    expect(a.status).toBe(0);
    expect(a.stdout).toBe('rerun taskcheck\n');
    const jobs = [job('check', { conclusion: 'failure', failedSteps: ['Test'], log: 'boom' }), markedTc({ name: 'db' }), ciOk()];
    const b = exec('decide', file('tc7.json', run({ jobs })));
    expect(b.status).toBe(0);
    expect(b.stdout).toMatch(/^skip .*check/);
  });

  it('(AC-O38-4) (TC-12) input errors exit 2 and never print rerun', () => {
    const results = [
      exec(),
      exec('decide'),
      exec('decide', file('ok.json', run()), 'extra'),
      exec('decide', join(dir, 'missing.json')),
      exec('decide', file('bad.json', 'not json')),
      exec('decide', file('shape.json', { id: 1 })),
      exec('decide', file('attempt0.json', run({ runAttempt: 0 }))),
      exec('other', file('ok2.json', run())),
    ];
    for (const r of results) {
      expect(r.status).toBe(2);
      expect(r.stdout).not.toContain('rerun');
    }
  });
});

describe('mutants', () => {
  const dir = mkdtempSync(join(tmpdir(), 'o038-mut-'));
  let n = 0;
  async function mutate(from, to) {
    expect(SRC.split(from).length - 1).toBe(1);
    const p = join(dir, `m${String(n++)}.mjs`);
    writeFileSync(p, SRC.replace(from, to));
    return import(pathToFileURL(p).href);
  }
  const otherFailure = () => run({ jobs: [job('check', { conclusion: 'failure', failedSteps: ['Test'], log: 'x' }), markedTc(), ciOk()] });

  it('(AC-O38-9) (TC-18) dropping the run_attempt condition is caught', async () => {
    const m = await mutate('if (run.runAttempt !== 1)', 'if (false)');
    expect(m.decideAutoRerun(run({ runAttempt: 2 })).rerun).toBe(true); // 突變確實生效
    expect(decideAutoRerun(run({ runAttempt: 2 })).rerun).toBe(false);
  });

  it('(AC-O38-9) (TC-18) counting kind=registry as marked is caught', async () => {
    const m = await mutate("const MARK_KIND = 'kind=port-bind'", "const MARK_KIND = 'kind='");
    const reg = markedTc({ log: 'supabase-start: FAILED: after 3 attempt(s), kind=registry: x' });
    expect(m.isMarkedJob(reg)).toBe(true);
    expect(isMarkedJob(reg)).toBe(false);
  });

  it('(AC-O38-9) (TC-18) not checking the failed step name is caught', async () => {
    const m = await mutate('job.failedSteps.some((s) => START_STEPS.includes(s))', 'true');
    const wrongStep = markedTc({ failedSteps: ['Lint'] });
    expect(m.isMarkedJob(wrongStep)).toBe(true);
    expect(isMarkedJob(wrongStep)).toBe(false);
  });

  it('(AC-O38-9) (TC-18) loosening condition 6 to any job is caught', async () => {
    const m = await mutate("if (markedNames.has(j.name) || j.name === 'ci-ok') continue;", 'continue;');
    expect(m.decideAutoRerun(otherFailure()).rerun).toBe(true);
    expect(decideAutoRerun(otherFailure()).rerun).toBe(false);
  });

  it('(AC-O38-9) (TC-18) rerunning when a log is unreadable is caught', async () => {
    const m = await mutate('if (j.log === null) return skip(', 'if (false) return skip(');
    const noLog = run({ jobs: [markedTc(), ciOk({ log: null })] });
    expect(m.decideAutoRerun(noLog).rerun).toBe(true);
    expect(decideAutoRerun(noLog).rerun).toBe(false);
  });

  it('(AC-O38-9) (TC-18) dropping the fork or event condition is caught', async () => {
    const f = await mutate('if (!run.sameRepo)', 'if (false)');
    expect(f.decideAutoRerun(run({ sameRepo: false })).rerun).toBe(true);
    const e = await mutate("if (run.event !== 'pull_request')", 'if (false)');
    expect(e.decideAutoRerun(run({ event: 'push' })).rerun).toBe(true);
    expect(decideAutoRerun(run({ sameRepo: false })).rerun).toBe(false);
    expect(decideAutoRerun(run({ event: 'push' })).rerun).toBe(false);
  });

  it('(AC-O38-9) (TC-18) skipping input validation is caught', async () => {
    const m = await mutate('if (!validRun(run)) return skip', 'if (false) return skip');
    expect(() => m.decideAutoRerun(run({ jobs: 'x' }))).toThrow();
    expect(decideAutoRerun(run({ jobs: 'x' })).rerun).toBe(false);
  });
});
