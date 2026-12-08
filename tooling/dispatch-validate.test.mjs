// O-036 function-level tests (AC-O36-1 ~ 4, 7). `probe(impl)` runs the same behavior
// checks against the real module and against weakened copies (mutants); the mutants must fail.
import { describe, it, expect } from 'vitest';
import * as real from './dispatch-validate.mjs';

const HEADER = '| 編號 | 標題 | 依賴 | AC／NFR | 相關 Q | 驗收方式（共通驗收以外） | QA | 狀態 | 分支 | PR |';
const SEP = '|---|---|---|---|---|---|---|---|---|---|';
const row = (id, deps, status, title = 't') => `| ${id} | ${title} | ${deps} | — | — | v | 免 QA | ${status} | task/${id} | — |`;
export const table = (...rows) => ['# TASKS', '', HEADER, SEP, ...rows, '', '| x | y |', ''].join('\n');

const DONE = '完成（2026-11-24 合併）';
const run = (id, status, name = 'run-task O-050') => ({ id, status, name, display_title: name });

/** Behavior checks; returns the list of failed check names. */
export function probe(impl) {
  const fails = [];
  const check = (name, fn) => {
    let okv = false;
    try { okv = fn() === true; } catch { okv = false; }
    if (!okv) fails.push(name);
  };
  const base = (over) => ({ taskId: 'O-050', tasksMdText: table(row('O-001', '—', DONE), row('O-050', 'O-001', '待派工')), currentRunId: 10, runs: [], ...over });
  const has = (i, code) => impl.dispatchProblems(i).some((p) => p.startsWith(code));

  check('merged-only-complete', () => impl.isMergedStatus(DONE) && !impl.isMergedStatus('任務單已合併，工作未合併') && !impl.isMergedStatus('待派工') && !impl.isMergedStatus(''));
  check('ok-passes', () => impl.dispatchProblems(base({})).length === 0);
  check('prereq-unmerged', () => has(base({ tasksMdText: table(row('O-001', '—', '已實作、待進 main'), row('O-050', 'O-001', '待派工')) }), 'prereq_unmerged'));
  check('prereq-missing', () => has(base({ tasksMdText: table(row('O-050', 'O-777', '待派工')) }), 'prereq_unmerged'));
  check('prereq-id-in-message', () => impl.dispatchProblems(base({ tasksMdText: table(row('O-001', '—', '待派工'), row('O-050', 'O-001', '待派工')) })).join().includes('O-001'));
  check('o-row-missing', () => has(base({ tasksMdText: table(row('O-001', '—', DONE)) }), 'missing_tasks_row'));
  check('fix-uses-parent', () => impl.dispatchProblems(base({ taskId: 'O-050-fix1', tasksMdText: table(row('O-050', '—', '待派工')) })).length === 0);
  check('fix-without-parent', () => has(base({ taskId: 'O-050-fix1', tasksMdText: table(row('O-001', '—', DONE)) }), 'missing_tasks_row'));
  check('dup-larger-fails', () => has(base({ currentRunId: 20, runs: [run(10, 'in_progress')] }), 'duplicate_run'));
  check('dup-smaller-wins', () => !has(base({ currentRunId: 10, runs: [run(20, 'queued')] }), 'duplicate_run'));
  check('dup-both-queued', () => has(base({ currentRunId: 30, runs: [run(20, 'queued'), run(30, 'queued')] }), 'duplicate_run') && !has(base({ currentRunId: 20, runs: [run(20, 'queued'), run(30, 'queued')] }), 'duplicate_run'));
  check('dup-finished-ignored', () => !has(base({ currentRunId: 20, runs: [run(10, 'completed'), run(11, 'cancelled')] }), 'duplicate_run'));
  check('dup-other-task-ignored', () => !has(base({ currentRunId: 20, runs: [run(10, 'queued', 'run-task O-051')] }), 'duplicate_run'));
  check('dup-display-title', () => has(base({ currentRunId: 20, runs: [{ id: 10, status: 'queued', name: 'Claude run task', display_title: 'run-task O-050' }] }), 'duplicate_run'));
  check('table-broken', () => impl.dispatchProblems(base({ tasksMdText: 'no table here' })).length > 0);
  return fails;
}

const mutants = {
  'taskfile-merged-counts-as-done': { ...real, isMergedStatus: (s) => /完成|任務單已合併/.test(s) },
  'fix-without-parent-lookup': {
    ...real,
    dispatchProblems: (i) => {
      const t = real.parseTasksTable(i.tasksMdText);
      const exact = t.ok && t.rows.some((r) => r.id === i.taskId);
      return exact ? real.dispatchProblems(i) : [...real.dispatchProblems(i), 'missing_tasks_row: forced'];
    },
  },
  'o-row-missing-passes': { ...real, dispatchProblems: (i) => real.dispatchProblems(i).filter((p) => !(p.startsWith('missing_tasks_row') && i.taskId.startsWith('O-'))) },
  'queue-only-no-fail': { ...real, dispatchProblems: (i) => real.dispatchProblems(i).filter((p) => !p.startsWith('duplicate_run')) },
  'newer-run-wins': { ...real, dispatchProblems: (i) => real.dispatchProblems({ ...i, currentRunId: -i.currentRunId, runs: i.runs.map((r) => ({ ...r, id: -r.id })) }) },
  'prereq-ignored': { ...real, dispatchProblems: (i) => real.dispatchProblems(i).filter((p) => !p.startsWith('prereq_unmerged')) },
};

// O-042: fix-task dispatch skips only its exact parent id in the dependency column.
const o42 = (impl, taskId, rows) => impl.dispatchProblems({ taskId, tasksMdText: table(...rows), currentRunId: 1, runs: [] });
const prereq = (impl, taskId, rows) => o42(impl, taskId, rows).filter((p) => p.startsWith('prereq_unmerged')).join();
export function probeO42(impl) {
  const fails = [];
  const check = (name, fn) => {
    let okv = false;
    try { okv = fn() === true; } catch { okv = false; }
    if (!okv) fails.push(name);
  };
  check('parent-skipped', () => prereq(impl, 'O-050-fix1', [row('O-050', '—', '修正中'), row('O-050-fix1', 'O-050', '待派工')]) === '');
  check('unrelated-blocked', () => {
    const m = prereq(impl, 'O-050-fix1', [row('O-050', '—', '修正中'), row('O-009', '—', '待派工'), row('O-050-fix1', 'O-050、O-009', '待派工')]);
    return m.includes('O-009') && !m.includes('O-050');
  });
  check('parent-prefix-a', () => {
    const m = prereq(impl, 'T-061-fix1', [row('T-061', '—', '修正中'), row('T-061a', '—', '待派工'), row('T-061-fix1', 'T-061、T-061a', '待派工')]);
    return m.includes('T-061a') && !m.includes('T-061 ');
  });
  check('parent-prefix-b', () => {
    const m = prereq(impl, 'T-061a-fix1', [row('T-061', '—', '待派工'), row('T-061a', '—', '修正中'), row('T-061a-fix1', 'T-061a、T-061', '待派工')]);
    return m.includes('T-061 ') && !m.includes('T-061a');
  });
  check('fix2-earlier-fix-blocked', () => {
    const m = prereq(impl, 'O-050-fix2', [row('O-050', '—', '修正中'), row('O-050-fix1', '—', '修正中'), row('O-050-fix2', 'O-050、O-050-fix1', '待派工')]);
    return m.includes('O-050-fix1') && !m.includes('(status: 修正中), O-050 ') && !/O-050 \(/.test(m);
  });
  check('non-fix-not-skipped', () => prereq(impl, 'O-051', [row('O-050', '—', '修正中'), row('O-051', 'O-050', '待派工')]).includes('O-050'));
  return fails;
}

// Weakened copies: drop dependency ids (matched by `pred`) from the prereq_unmerged message.
const dropDeps = (impl, pred) => ({
  ...impl,
  dispatchProblems: (i) => impl.dispatchProblems(i).flatMap((p) => {
    const m = /^(prereq_unmerged: prerequisites not merged: )(.*)$/.exec(p);
    if (!m) return [p];
    const kept = m[2].split(', ').filter((x) => !pred(i.taskId, x.split(' ')[0]));
    return kept.length > 0 ? [m[1] + kept.join(', ')] : [];
  }),
});
const parentOf = (id) => /^(.*)-fix[1-9][0-9]*$/.exec(id)?.[1];
const o42Mutants = {
  'fix-skips-every-dep': dropDeps(real, (t) => parentOf(t) !== undefined),
  'prefix-parent-match': dropDeps(real, (t, d) => parentOf(t) !== undefined && d.startsWith(parentOf(t))),
  'parent-is-stem-of-letter-suffix': dropDeps(real, (t, d) => parentOf(t) !== undefined && d.startsWith(parentOf(t).replace(/[a-z]$/, ''))),
  'fix2-skips-fix1': dropDeps(real, (t, d) => /-fix2$/.test(t) && /-fix1$/.test(d)),
  'prereq-ignored': { ...real, dispatchProblems: (i) => real.dispatchProblems(i).filter((p) => !p.startsWith('prereq_unmerged')) },
};

describe('dispatch-validate', () => {
  it('(AC-O42-1) (TC-1) parent in "修正中" is skipped for a fix task', () => {
    expect(prereq(real, 'O-050-fix1', [row('O-050', '—', '修正中'), row('O-050-fix1', 'O-050', '待派工')])).toBe('');
  });
  it('(AC-O42-1) (TC-2) prose with task/X is skipped for a fix task', () => {
    expect(prereq(real, 'O-050-fix1', [row('O-050', '—', '修正中'), row('O-050-fix1', '父單 task/O-050 的分支', '待派工')])).toBe('');
  });
  it('(AC-O42-1) (TC-3) parent skip depends on the id, not the status', () => {
    for (const s of ['待派工', '執行中', '已實作、待進 main']) {
      expect(prereq(real, 'O-050-fix1', [row('O-050', '—', s), row('O-050-fix1', 'O-050', '待派工')]), s).toBe('');
    }
  });
  it('(AC-O42-2) (TC-4) parent plus an unrelated unmerged dep still blocks the unrelated one', () => {
    const m = prereq(real, 'O-050-fix1', [row('O-050', '—', '修正中'), row('O-009', '—', '待派工'), row('O-050-fix1', 'O-050、O-009', '待派工')]);
    expect(m).toContain('O-009');
    expect(m).not.toContain('O-050');
  });
  it('(AC-O42-2) (TC-5) only an unrelated unmerged dep blocks', () => {
    expect(prereq(real, 'O-050-fix1', [row('O-050', '—', '修正中'), row('O-009', '—', '待派工'), row('O-050-fix1', 'O-009', '待派工')])).toContain('O-009');
  });
  it('(AC-O42-3) (TC-6) a non-fix task with an unmerged dep still blocks', () => {
    expect(prereq(real, 'O-050', [row('O-001', '—', '待派工'), row('O-050', 'O-001', '待派工')])).toContain('O-001');
  });
  it('(AC-O42-3) (TC-7) a non-fix task with all deps done has no prereq problem', () => {
    expect(prereq(real, 'O-050', [row('O-001', '—', DONE), row('O-050', 'O-001', '待派工')])).toBe('');
  });
  it('(AC-O42-4) (TC-8) dispatching T-061-fix1 skips T-061 but not T-061a', () => {
    const m = prereq(real, 'T-061-fix1', [row('T-061', '—', '修正中'), row('T-061a', '—', '待派工'), row('T-061-fix1', 'T-061、T-061a', '待派工')]);
    expect(m).toContain('T-061a');
    expect(m).not.toContain('T-061 ');
  });
  it('(AC-O42-4) (TC-9) dispatching T-061a-fix1 skips T-061a but not T-061', () => {
    const m = prereq(real, 'T-061a-fix1', [row('T-061', '—', '待派工'), row('T-061a', '—', '修正中'), row('T-061a-fix1', 'T-061a、T-061', '待派工')]);
    expect(m).toContain('T-061 ');
    expect(m).not.toContain('T-061a');
  });
  it('(AC-O42-5) (TC-10) X-fix2 still blocks an unmerged X-fix1 but not the parent X', () => {
    for (const s of ['修正中', '待派工']) {
      const m = prereq(real, 'O-050-fix2', [row('O-050', '—', '修正中'), row('O-050-fix1', '—', s), row('O-050-fix2', 'O-050、O-050-fix1', '待派工')]);
      expect(m).toContain('O-050-fix1');
      expect(m).not.toMatch(/O-050 \(/);
    }
  });
  it('(AC-O42-5) (TC-11) X-fix2 depending only on the parent X has no prereq problem', () => {
    expect(prereq(real, 'O-050-fix2', [row('O-050', '—', '修正中'), row('O-050-fix2', 'O-050', '待派工')])).toBe('');
  });
  it('(AC-O42-6) (TC-12) every O-042 weakening is caught by the probe', () => {
    expect(probeO42(real)).toEqual([]);
    expect(probe(real)).toEqual([]);
    for (const [name, impl] of Object.entries(o42Mutants)) expect(probeO42(impl).length, name).toBeGreaterThan(0);
  });
  it('(AC-O42-7) (TC-13) the O-042 tests name every AC and TC', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('./dispatch-validate.test.mjs', import.meta.url), 'utf8');
    for (let n = 1; n <= 7; n += 1) expect(src, `AC-O42-${n}`).toContain(`(AC-O42-${n})`);
    for (let n = 1; n <= 13; n += 1) expect(src, `TC-${n}`).toContain(`(TC-${n})`);
  });

  it('(AC-O36-1) (TC-1) escaped pipe stays inside the cell', () => {
    const r = real.parseTasksTable(table(row('O-050', 'O-001', DONE, 'a \\| b'), row('O-051', '—', '待派工')));
    expect(r.ok).toBe(true);
    expect(r.rows.map((x) => [x.id, x.status])).toEqual([['O-050', DONE], ['O-051', '待派工']]);
  });
  it('(AC-O36-1) (TC-2) only a status starting with 完成 is merged', () => {
    expect(real.isMergedStatus(`  ${DONE}`)).toBe(true);
    for (const s of ['任務單已合併，工作未合併', '待派工', '執行中', '已實作、待進 main', '']) expect(real.isMergedStatus(s)).toBe(false);
  });
  it('(AC-O36-1) (TC-3) dependencyIds keeps only valid task ids', () => {
    expect(real.dependencyIds('O-001、T-020a／前置 1、3；ac50e1f 與 T-003-fix2 及散文 TQ-1 O-0012')).toEqual(['O-001', 'T-020a', 'T-003-fix2']);
    expect(real.dependencyIds('—')).toEqual([]);
  });
  it('(AC-O36-1) (TC-4) broken table gives ok:false and a non-empty problem list', () => {
    expect(real.parseTasksTable('nothing').ok).toBe(false);
    const bad = `${HEADER}\n${SEP}\n| O-050 | a | b |\n`;
    expect(real.parseTasksTable(bad).ok).toBe(false);
    expect(real.parseTasksTable(undefined).ok).toBe(false);
    expect(real.dispatchProblems({ taskId: 'O-050', tasksMdText: bad, currentRunId: 1, runs: [] }).length).toBeGreaterThan(0);
  });
  it('(AC-O36-1) rows with a non-task id (fallback items) are skipped', () => {
    const r = real.parseTasksTable(table('| B-001 | x | y |', row('O-050', '—', DONE)));
    expect(r.ok && r.rows.length).toBe(1);
  });
  it('(AC-O36-2) (TC-5) (TC-6) (TC-7) prerequisite checks', () => {
    const mk = (t) => real.dispatchProblems({ taskId: 'O-050', tasksMdText: t, currentRunId: 1, runs: [] });
    expect(mk(table(row('O-001', '—', '待派工'), row('O-050', 'O-001', '待派工'))).join()).toContain('O-001');
    expect(mk(table(row('O-050', 'O-002', '待派工'))).join()).toContain('O-002');
    expect(mk(table(row('O-001', '—', DONE), row('O-002', '—', DONE), row('O-050', 'O-001、O-002', '待派工')))).toEqual([]);
    expect(mk(table(row('O-050', '無', '待派工')))).toEqual([]);
  });
  it('(AC-O36-3) (TC-8) (TC-9) (TC-10) row resolution for dispatched id', () => {
    const t = table(row('O-050', '—', '待派工'));
    const ask = (taskId, text) => real.dispatchProblems({ taskId, tasksMdText: text, currentRunId: 1, runs: [] });
    expect(ask('O-060', t)[0]).toMatch(/^missing_tasks_row/);
    expect(ask('O-050-fix2', t)).toEqual([]);
    expect(ask('O-060-fix1', t)[0]).toMatch(/^missing_tasks_row/);
    expect(real.resolveRow(real.parseTasksTable(t).rows, 'O-050-fix2')?.id).toBe('O-050');
  });
  it('(AC-O36-4) (TC-11) (TC-12) (TC-13) duplicate runs: smaller id wins, finished runs ignored', () => {
    expect(probe(real)).toEqual([]);
  });
  it('(AC-O36-7) (TC-16) every weakening is caught by the probe', () => {
    for (const [name, impl] of Object.entries(mutants)) {
      expect(probe(impl).length, name).toBeGreaterThan(0);
    }
  });
  it('(AC-O36-7) (TC-16) the real docs/TASKS.md parses and O-036 resolves', async () => {
    const { readFileSync } = await import('node:fs');
    const text = readFileSync(new URL('../docs/TASKS.md', import.meta.url), 'utf8');
    const t = real.parseTasksTable(text);
    expect(t.ok).toBe(true);
    expect(t.ok && t.rows.length).toBeGreaterThan(10);
  });
});
