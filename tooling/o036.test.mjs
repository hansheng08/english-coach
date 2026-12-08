// O-036 vitest wrapper. Function-level behavior lives in dispatch-validate.test.mjs;
// this file names every AC and TC, checks the workflow structure rules (fixtures plus the
// real file once the SRE gate job exists), and checks the fail-open rule on new files.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as real from './dispatch-validate.mjs';
import { probe, table } from './dispatch-validate.test.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const wf = read('../.github/workflows/claude-run-task.yml');
const wrapperSrc = read('./o036.test.mjs');

// Text of one top-level job under `jobs:` (null when absent).
function jobText(text, name) {
  const m = new RegExp(`^  ${name}:\\n((?:(?: {4}.*)?\\n)*)`, 'm').exec(text);
  return m ? m[1] : null;
}
const hasConcurrency = (s) => /^ {4}concurrency:/m.test(s);

// Structural rules of AC-O36-5/6 over a workflow text.
export function gateProblems(text) {
  const gate = jobText(text, 'gate');
  if (gate === null) return ['no gate job'];
  const out = [];
  if (hasConcurrency(gate)) out.push('gate has concurrency');
  // A top-level group is required by CL-2, but it must not serialize by task
  // (that would queue this gate). A group mentioning github.run_id is allowed.
  if (/^concurrency:/m.test(text)) {
    const gm = /^concurrency:\n  group: ([^\n]+)$/m.exec(text);
    if (!gm || !/github\.run_id/.test(gm[1] ?? '') || /client_payload\.task/.test(gm[1] ?? '')) {
      out.push('workflow-level concurrency');
    }
  }
  const claudeJob = Object.keys({ claude: 1, 'run-task': 1 }).map((n) => jobText(text, n)).find((j) => j !== null);
  if (!claudeJob || !hasConcurrency(claudeJob)) out.push('claude job lacks concurrency');
  if (!/^ {4}needs:.*gate/m.test(claudeJob ?? '')) out.push('claude job does not need gate');
  if (!/^run-name:/m.test(text)) out.push('no run-name');
  return out;
}

const GOOD = 'run-name: run-task x\njobs:\n  gate:\n    runs-on: u\n    steps: []\n  claude:\n    needs: gate\n    concurrency:\n      group: g\n      cancel-in-progress: false\n';

describe('O-036 wrapper', () => {
  it('(AC-O36-1) (TC-1) (TC-2) (TC-3) (TC-4) parsing and status helpers are exported with the frozen interface', () => {
    for (const n of ['parseTasksTable', 'isMergedStatus', 'dependencyIds', 'resolveRow', 'dispatchProblems']) expect(typeof real[n]).toBe('function');
    expect(real.parseTasksTable('').ok).toBe(false);
  });
  it('(AC-O36-2) (TC-5) (TC-6) (TC-7) prerequisites must be rows with a 完成 status', () => {
    const i = (md) => ({ taskId: 'O-050', tasksMdText: md, currentRunId: 1, runs: [] });
    const row = (id, d, s) => `| ${id} | t | ${d} | — | — | v | q | ${s} | b | — |`;
    expect(real.dispatchProblems(i(table(row('O-001', '—', '待派工'), row('O-050', 'O-001', '待派工'))))[0]).toMatch(/^prereq_unmerged.*O-001/);
    expect(real.dispatchProblems(i(table(row('O-001', '—', '完成'), row('O-050', 'O-001', '待派工'))))).toEqual([]);
  });
  it('(AC-O36-3) (TC-8) (TC-9) (TC-10) the dispatched id must resolve to a row or its parent row', () => {
    const md = table('| O-050 | t | — | — | — | v | q | 待派工 | b | — |');
    const ask = (taskId) => real.dispatchProblems({ taskId, tasksMdText: md, currentRunId: 1, runs: [] });
    expect(ask('O-051')[0]).toMatch(/^missing_tasks_row/);
    expect(ask('O-050-fix1')).toEqual([]);
    expect(ask('O-051-fix1')[0]).toMatch(/^missing_tasks_row/);
  });
  it('(AC-O36-4) (TC-11) (TC-12) (TC-13) duplicate dispatch fails the larger run id, never just queues', () => {
    expect(probe(real)).toEqual([]);
  });
  it('(AC-O36-5) (TC-14) gate/concurrency structure: fixture accepted, workflow-level concurrency or gate concurrency rejected', () => {
    expect(gateProblems(GOOD)).toEqual([]);
    expect(gateProblems(`concurrency:\n  group: g\n${GOOD}`)).toContain('workflow-level concurrency');
    expect(gateProblems(`concurrency:\n  group: claude-run-task-run-\${{ github.run_id }}\n  cancel-in-progress: false\n${GOOD}`)).toEqual([]);
    expect(gateProblems(GOOD.replace('    steps: []\n', '    concurrency:\n      group: g\n    steps: []\n'))).toContain('gate has concurrency');
    expect(gateProblems(GOOD.replace('needs: gate', 'needs: x'))).toContain('claude job does not need gate');
  });
  it('(AC-O36-5) (TC-14) the real workflow follows the structure once the SRE gate job exists', () => {
    if (jobText(wf, 'gate') === null) return; // SRE wiring (follow-up commit) not present yet
    expect(gateProblems(wf)).toEqual([]);
  });
  it('(AC-O36-6) (TC-15) notification rule: a gate job must not announce completion on success', () => {
    const gate = jobText(wf, 'gate');
    if (gate === null) return; // SRE wiring not present yet
    expect(gate).not.toMatch(/outcome['"]?\s*[:=]\s*['"]?success/);
  });
  it('(AC-O36-7) (TC-16) mutants are covered by dispatch-validate.test.mjs probe', () => {
    expect(probe({ ...real, dispatchProblems: () => [] }).length).toBeGreaterThan(0);
    expect(probe({ ...real, isMergedStatus: () => true }).length).toBeGreaterThan(0);
  });
  it('(AC-O36-8) (TC-17) this wrapper names every AC and TC', () => {
    const names = [...wrapperSrc.matchAll(/^\s*it\('([^']*)'/gm)].map((m) => m[1]).join('\n');
    for (let n = 1; n <= 8; n += 1) expect(names, `AC-O36-${n}`).toContain(`AC-O36-${n}`);
    for (let n = 1; n <= 18; n += 1) expect(names, `TC-${n}`).toMatch(new RegExp(`\\(TC-${n}\\)`));
  });
  it('(AC-O36-8) (TC-18) new files have no fail-open escapes and the suite is picked up by vitest', () => {
    for (const f of ['./dispatch-validate.mjs', './dispatch-validate.test.mjs', './o036.test.mjs']) {
      const src = read(f);
      expect(src).not.toMatch(new RegExp([String.raw`\|\|\s*tr` + 'ue', 'continue-on-' + 'error'].join('|')));
    }
  });
});
