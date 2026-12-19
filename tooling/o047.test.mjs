// O-047 vitest wrapper (SRE): runs .github/scripts/taskcheck-test.sh, reads the real
// taskcheck.sh / ci.yml / RUNBOOK for structure, and weakens temporary copies of
// taskcheck.sh and ci.yml (six mutants) to prove the checks notice. It asserts on real
// output; it never just names the ids.
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintText } from '../.github/scripts/fail-open-lint.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const scripts = join(repo, '.github', 'scripts');
const read = (p) => readFileSync(join(repo, p), 'utf8');
const TASKCHECK = '.github/scripts/taskcheck.sh';
const TASKCHECK_TEST = '.github/scripts/taskcheck-test.sh';
const CI = '.github/workflows/ci.yml';
const RUNBOOK = 'docs/RUNBOOK.md';
const STEP_NAME = 'Upload vitest failure artifacts';
const IF_LINE = "if: always() && steps.taskcheck.outcome == 'failure'";

function run(cmd, args, env) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: repo, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...env } });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

// Replace `from` with `to`; the anchor must exist (a weakened copy that did not change is a test bug).
function mutate(text, from, to, all = false) {
  if (!text.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
  return all ? text.replaceAll(from, to) : text.replace(from, to);
}

// ---- structure of ci.yml ----
function jobBlock(yml, job) {
  const m = new RegExp(`\\n  ${job}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z0-9_-]+:\\n|$)`).exec(yml);
  return m ? m[1] : null;
}
function jobNames(yml) {
  const jobs = /\njobs:\n([\s\S]*)$/.exec(yml)?.[1] ?? '';
  return [...jobs.matchAll(/^  ([A-Za-z0-9_-]+):\s*$/gm)].map((m) => m[1]);
}
function uploadStep(yml) {
  const taskcheck = jobBlock(yml, 'taskcheck') ?? '';
  const m = new RegExp(`      - name: ${STEP_NAME}\\n([\\s\\S]*?)(?=\\n      - |$)`).exec(taskcheck);
  return m ? m[1] : null;
}
function stepProblems(yml) {
  const problems = [];
  const taskcheck = jobBlock(yml, 'taskcheck') ?? '';
  if (!/name: Task lint[^\n]*\n\s+id: taskcheck\n/.test(taskcheck)) problems.push('taskcheck step has no id: taskcheck');
  if (!/timeout-minutes: 40\b/.test(taskcheck)) problems.push('taskcheck timeout-minutes is not 40');
  if (jobNames(yml).length !== 7) problems.push(`job count is ${jobNames(yml).length}, not 7`);
  const step = uploadStep(yml);
  if (step === null) return [...problems, 'upload step missing'];
  if (!step.includes(`        ${IF_LINE}\n`)) problems.push('if is not exactly always() && steps.taskcheck.outcome == failure');
  if (/continue-on-error/.test(step)) problems.push('continue-on-error present');
  const pins = [...yml.matchAll(/uses: actions\/upload-artifact@([0-9a-f]{40})/g)].map((m) => m[1]);
  if (pins.length < 2 || new Set(pins).size !== 1) problems.push('upload-artifact is not pinned to the same SHA as the existing upload');
  if (!/uses: actions\/upload-artifact@[0-9a-f]{40}/.test(step)) problems.push('step does not use a pinned upload-artifact');
  const name = /\n\s+name: (taskcheck-vitest[^\n]*)\n/.exec(`\n${step}`)?.[1] ?? '';
  if (!name.includes('github.run_id') || !name.includes('github.run_attempt')) problems.push('artifact name lacks run_id / run_attempt');
  const paths = /path: \|\n((?:\s+\$\{\{ runner\.temp \}\}[^\n]*\n)+)/.exec(step)?.[1].split('\n').map((l) => l.trim()).filter(Boolean) ?? [];
  const want = ['${{ runner.temp }}/taskcheck-vitest.json', '${{ runner.temp }}/taskcheck-vitest.log'];
  if (JSON.stringify(paths) !== JSON.stringify(want)) problems.push(`upload paths are not exactly the two fixed files: ${JSON.stringify(paths)}`);
  if (!/retention-days: 7\b/.test(step)) problems.push('retention-days is not 7');
  if (!/if-no-files-found: warn\b/.test(step)) problems.push('if-no-files-found is not warn');
  return problems;
}

// ---- weakened copies of taskcheck.sh, run through the O-047 cases of taskcheck-test.sh ----
function runShellCases(mutateScript) {
  const root = mkdtempSync(join(tmpdir(), 'o047-'));
  try {
    mkdirSync(join(root, '.github', 'scripts'), { recursive: true });
    cpSync(join(repo, TASKCHECK_TEST), join(root, TASKCHECK_TEST));
    writeFileSync(join(root, TASKCHECK), mutateScript(read(TASKCHECK)));
    symlinkSync(join(repo, 'tooling'), join(root, 'tooling'));
    return run('bash', [join(root, TASKCHECK_TEST)], { TASKCHECK_TEST_ONLY_O047: '1' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const SUMMARY_CALL = '  node "$TOOLING_DIR/vitest-fail-summary.mjs" --results "$RESULTS" --exit "$vitest_rc" "${summary_log[@]}" || summary_rc=$?\n';
const swallow = '|' + '| true';
const MUTANTS = {
  M1: (s) => mutate(s, SUMMARY_CALL, ''),
  M2: (s) => mutate(mutate(s, '|| summary_rc=$?', swallow), '  die "vitest run failed (exit ${vitest_rc}', '  echo "vitest run failed (exit ${vitest_rc}'),
  M3: (s) => mutate(s, '${PIPESTATUS[0]}', '${PIPESTATUS[1]}', true),
};

const suites = {};
beforeAll(() => {
  suites.shell = run('bash', [join(scripts, 'taskcheck-test.sh')]);
  suites.failOpen = run(process.execPath, [join(scripts, 'fail-open-lint.mjs'), repo]);
  suites.wfCheck = run(process.execPath, [join(scripts, 'ci-workflow-check.mjs'), repo]);
  suites.control = runShellCases((s) => s);
}, 300_000);

const caseLines = (tag) => suites.shell.out.split('\n').filter((l) => l.startsWith('CASE OK') && l.includes(`[${tag}]`));

describe('O-047 taskcheck vitest failure summary and artifacts', () => {
  it('(AC-O47-1) (TC-1) real taskcheck.sh runs both reporters, writes a log, and takes vitest\'s own exit code', () => {
    const s = read(TASKCHECK);
    expect(s).toContain('pnpm exec vitest run --reporter=default --reporter=json --outputFile.json="$RESULTS"');
    expect(s).toContain('VITEST_LOG="$OUT_DIR/taskcheck-vitest.log"');
    expect(s.match(/2>&1 \| tee "\$VITEST_LOG"/g)).toHaveLength(2);
    expect(s.match(/vitest_rc=\$\{PIPESTATUS\[0\]\}/g)).toHaveLength(2);
    expect(s).toContain('--log "$VITEST_LOG"');
    expect(s).toMatch(/\[\[ -f "\$VITEST_LOG" \]\] && summary_log=/);
  });

  it('(AC-O47-1) (TC-2) vitest exit 3 reaches the summary and the log file keeps the output', () => {
    expect(suites.shell.code).toBe(0);
    expect(suites.shell.out).toContain('taskcheck-test: all cases matched');
    expect(caseLines('O-047 TC-2')).toHaveLength(1);
  });

  it('(AC-O47-2) (TC-3) a failing test is named with TEST_FAILED', () => {
    expect(caseLines('O-047 TC-3')).toHaveLength(1);
  });

  it('(AC-O47-2) (TC-4) an unhandled error is UNHANDLED_ERROR with a log excerpt', () => {
    expect(caseLines('O-047 TC-4')).toHaveLength(1);
  });

  it('(AC-O47-2) (TC-5) a missing report is NO_REPORT', () => {
    expect(caseLines('O-047 TC-5')).toHaveLength(1);
  });

  it('(AC-O47-2) (TC-6) a missing summary tool is fail-closed', () => {
    expect(caseLines('O-047 TC-6')).toHaveLength(1);
  });

  it('(AC-O47-3) (TC-7) the success path does not call the summary and later steps are unchanged', () => {
    expect(caseLines('O-047 TC-7')).toHaveLength(1);
    const s = read(TASKCHECK);
    expect(s).toContain('if [[ "$vitest_rc" -ne 0 ]]; then');
    expect(s).toContain('[[ -s "$RESULTS" ]] || die "Vitest JSON report');
  });

  it('(AC-O47-3) (TC-8) success with an empty JSON still dies', () => {
    expect(caseLines('O-047 TC-8')).toHaveLength(1);
  });

  it('(AC-O47-4) (TC-9) the upload step in the real ci.yml has the required shape', () => {
    const yml = read(CI);
    expect(stepProblems(yml)).toEqual([]);
    expect(jobNames(yml)).toHaveLength(7);
  });

  it('(AC-O47-4) (TC-10) the upload step has no continue-on-error', () => {
    const step = uploadStep(read(CI));
    expect(step).not.toBeNull();
    expect(step).not.toMatch(/continue-on-error/);
  });

  it('(AC-O47-5) (TC-11) the RUNBOOK has the new last section of section 6', () => {
    const t = read(RUNBOOK);
    const i610 = t.indexOf('### 6.10 ');
    const i611 = t.indexOf('### 6.11 O-047');
    const i7 = t.indexOf('\n## 7. ');
    expect(i610).toBeGreaterThan(0);
    expect(i611).toBeGreaterThan(i610);
    expect(i7).toBeGreaterThan(i611);
    // O-048: the slice covers only section 6.11, ending at the next ### or ## heading.
    const next = /\n#{2,3} /g;
    next.lastIndex = i611 + 1;
    const m = next.exec(t);
    const end = m ? m.index : -1;
    expect(end).toBeGreaterThan(i611);
    expect(end).toBeLessThanOrEqual(i7);
    const sec = t.slice(i611, end);
    expect(sec.includes('\n### ')).toBe(false);
    for (const w of ['TEST_FAILED', 'UNHANDLED_ERROR', 'NO_REPORT', 'taskcheck-vitest-<run_id>-<run_attempt>', 'gh run download', '不自動重試', '**未驗證**', 'Re-run failed jobs']) {
      expect(sec, w).toContain(w);
    }
  });

  it('(AC-O47-6) (TC-12) the artifact holds exactly the two fixed files and the step adds no secret', () => {
    const step = uploadStep(read(CI));
    const paths = step.match(/\$\{\{ runner\.temp \}\}\/[^\n]*/g);
    expect(paths).toEqual(['${{ runner.temp }}/taskcheck-vitest.json', '${{ runner.temp }}/taskcheck-vitest.log']);
    expect(step).not.toMatch(/secrets\.|env:|GITHUB_TOKEN/);
    expect(read(CI)).toContain('persist-credentials: false');
  });

  it('(AC-O47-7) (TC-13) the five O-047 shell cases print CASE OK with their tags', () => {
    for (const tag of ['TC-2', 'TC-3', 'TC-4', 'TC-5', 'TC-6', 'TC-7', 'TC-8']) {
      expect(caseLines(`O-047 ${tag}`), tag).toHaveLength(1);
    }
    expect(suites.shell.out.split('\n').filter((l) => l.startsWith('CASE OK') && l.includes('[O-047 '))).toHaveLength(7);
  });

  describe('(AC-O47-8) (TC-14) six mutants are each killed', () => {
    it('(AC-O47-8) (TC-14) control: the unweakened copy passes the O-047 cases', () => {
      expect(suites.control.code).toBe(0);
      expect(suites.control.out).toContain('taskcheck-test: O-047 cases matched');
    });
    for (const [id, fn] of Object.entries(MUTANTS)) {
      it(`(AC-O47-8) (TC-14) ${id} on taskcheck.sh makes an O-047 case fail`, () => {
        const r = runShellCases(fn);
        expect(r.code, r.out).toBe(1);
        expect(r.out).toContain('taskcheck-test: FAILED');
      }, 120_000);
    }
    const YML_MUTANTS = {
      M4: (y) => mutate(y, IF_LINE, "if: steps.taskcheck.outcome == 'failure'"),
      M5: (y) => mutate(y, '          if-no-files-found: warn\n', '          if-no-files-found: warn\n        continue-on-error: true\n'),
      M6: (y) => mutate(y, '${{ runner.temp }}/taskcheck-vitest.log', '${{ runner.temp }}/taskcheck-*'),
    };
    for (const [id, fn] of Object.entries(YML_MUTANTS)) {
      it(`(AC-O47-8) (TC-14) ${id} on ci.yml is reported by the structure check`, () => {
        const mutated = fn(read(CI));
        expect(stepProblems(mutated).length).toBeGreaterThan(0);
        if (id === 'M5') expect(lintText(mutated, CI).length).toBeGreaterThan(0);
      });
    }
  });

  it('(AC-O47-8) (TC-15) a missing mutation anchor fails the test instead of skipping it', () => {
    expect(() => mutate(read(TASKCHECK), 'no-such-anchor-o047', 'x')).toThrow(/anchor not found/);
    expect(() => MUTANTS.M1('taskcheck.sh without the summary call\n')).toThrow(/anchor not found/);
    expect(() => mutate(read(CI), 'no-such-anchor-o047', 'x')).toThrow(/anchor not found/);
  });

  it('(AC-O47-9) (TC-16) existing checks stay green and this file keeps a >= 120000 ms beforeAll timeout', () => {
    expect(suites.failOpen.out, suites.failOpen.out).toContain('fail-open-lint: no unallowlisted');
    expect(suites.failOpen.code).toBe(0);
    expect(suites.wfCheck.out).toContain('ci-workflow-check: OK');
    expect(suites.wfCheck.code).toBe(0);
    const self = read('tooling/o047.test.mjs');
    const m = /\n\}, ([0-9_]+)\);\n\nconst caseLines/.exec(self);
    expect(m).not.toBeNull();
    expect(Number(m[1].replaceAll('_', ''))).toBeGreaterThanOrEqual(120000);
  });

  it('(AC-O47-10) (TC-17) every AC and TC id is in a test name and the new files have no fail-open pattern', () => {
    const self = read('tooling/o047.test.mjs');
    const titles = [...self.matchAll(/\bit\(\s*(?:'((?:[^'\\]|\\.)*)'|`([^`]*)`)/g)].map((m) => m[1] ?? m[2]);
    for (let n = 1; n <= 10; n++) expect(titles.some((t) => t.includes(`(AC-O47-${n})`)), `AC-O47-${n}`).toBe(true);
    for (let n = 1; n <= 17; n++) expect(titles.some((t) => t.includes(`(TC-${n})`)), `TC-${n}`).toBe(true);
    for (const f of [TASKCHECK, TASKCHECK_TEST, CI, 'tooling/o047.test.mjs']) {
      expect(lintText(read(f), f), f).toEqual([]);
    }
  });
});
