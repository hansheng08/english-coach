// O-048 vitest wrapper (SRE): runs .github/scripts/e2e-backend-setup-test.sh, reads the real
// ci.yml / scripts / RUNBOOK for structure, and weakens temporary copies of the script and
// ci.yml (six mutants M1-M6) to prove the checks notice. It asserts on real output.
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DailyPlanSchema, NewsChunkSchema } from '../packages/contracts/src/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const read = (p) => readFileSync(join(repo, p), 'utf8');
const SCRIPT = '.github/scripts/e2e-backend-setup.sh';
const SCRIPT_TEST = '.github/scripts/e2e-backend-setup-test.sh';
const CI = '.github/workflows/ci.yml';
const RUNBOOK = 'docs/RUNBOOK.md';
const STEP = 'Prepare e2e backend (O-048)';
const RUN_LINE = '        run: bash .github/scripts/e2e-backend-setup.sh';

function run(cmd, args, env) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: repo, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...env } });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

// Replace `from` with `to`; the anchor must exist (a weakened copy that did not change is a test bug).
function mutate(text, from, to) {
  if (!text.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
  return text.replace(from, to);
}

function jobBlock(yml, job) {
  const m = new RegExp(`\\n  ${job}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z0-9_-]+:\\n|$)`).exec(yml);
  return m ? m[1] : null;
}
function jobNames(yml) {
  const jobs = /\njobs:\n([\s\S]*)$/.exec(yml)?.[1] ?? '';
  return [...jobs.matchAll(/^  ([A-Za-z0-9_-]+):\s*$/gm)].map((m) => m[1]);
}
function stepsOf(block) {
  const lines = block.split('\n');
  const steps = [];
  let cur = null;
  for (const l of lines) {
    if (/^      - /.test(l)) { cur = [l]; steps.push(cur); }
    else if (cur && (/^        /.test(l) || l.trim() === '' || /^          /.test(l))) cur.push(l);
    else if (/^      # /.test(l)) cur = null;
  }
  return steps.map((s) => s.join('\n'));
}
const stepName = (s) => /^      - name: (.+)$/m.exec(s)?.[1] ?? (/^      - run: (.+)$/m.exec(s)?.[1] ?? s.split('\n')[0].trim());

// ---- structure of the e2e job (AC-O48-1) ----
function e2eProblems(yml) {
  const problems = [];
  if (jobNames(yml).length !== 7) problems.push(`job count is ${jobNames(yml).length}, not 7`);
  const e2e = jobBlock(yml, 'e2e');
  if (e2e === null) return [...problems, 'e2e job missing'];
  if (!/^    timeout-minutes: 20$/m.test(e2e)) problems.push('e2e timeout-minutes is not 20');
  const steps = stepsOf(e2e);
  const names = steps.map(stepName);
  const iStart = names.indexOf('Start local Supabase');
  const iNew = names.indexOf(STEP);
  const iRun = names.indexOf('Run e2e (fake providers)');
  if (iStart < 0) problems.push('Start local Supabase missing');
  if (iNew < 0) problems.push(`${STEP} missing`);
  if (iRun < 0) problems.push('Run e2e (fake providers) missing');
  if (iStart >= 0 && iNew >= 0 && iNew !== iStart + 1) problems.push('new step is not directly after Start local Supabase');
  if (iNew >= 0 && iRun >= 0 && iNew >= iRun) problems.push('new step is not before Run e2e (fake providers)');
  if (iStart >= 0 && !steps[iStart].includes('run: bash .github/scripts/supabase-start.sh -x studio,imgproxy,logflare,vector')) problems.push('Start local Supabase command changed');
  if (iNew >= 0) {
    const s = steps[iNew];
    if (!s.includes(RUN_LINE)) problems.push('new step does not run the setup script');
    if (/^\s+if:/m.test(s)) problems.push('new step has if');
    if (/continue-on-error/.test(s)) problems.push('new step has continue-on-error');
  }
  if (iRun >= 0) {
    const s = steps[iRun];
    if (!/^        run: pnpm e2e --reporter=list --reporter=json$/m.test(s)) problems.push('Run e2e command changed');
  }
  const stop = steps.find((s) => stepName(s) === 'Stop Supabase');
  if (!stop || !/if: always\(\)/.test(stop) || !/run: supabase stop/.test(stop)) problems.push('Stop Supabase (if: always()) missing or changed');
  const expected = ['actions/checkout@', 'pnpm/action-setup@', 'actions/setup-node@', 'pnpm install --frozen-lockfile', 'supabase/setup-cli@',
    'Start local Supabase', STEP, 'pnpm exec playwright install --with-deps chromium', 'Run e2e (fake providers)',
    'actions/upload-artifact@', 'actions/upload-artifact@', 'Stop Supabase'];
  const got = steps.map((s) => {
    const n = stepName(s);
    const u = /uses: (\S+)/.exec(s)?.[1];
    return u ?? n;
  });
  const norm = got.map((g, i) => (expected[i]?.endsWith('@') ? g : g));
  if (norm.length !== expected.length || !expected.every((e, i) => (e.endsWith('@') ? norm[i].startsWith(e) : norm[i] === e))) {
    problems.push(`e2e step order changed: ${JSON.stringify(norm)}`);
  }
  return problems;
}

function pushguardRunsTest(yml) {
  const g = jobBlock(yml, 'ci-guard') ?? '';
  const m = /      - name: pushguard tests\n([\s\S]*?)(?=\n      - |$)/.exec(g);
  return !!m && m[1].split('\n').some((l) => l.trim() === 'bash .github/scripts/e2e-backend-setup-test.sh');
}

// Run the shell cases against a (possibly mutated) copy of the setup script.
function runShell(mutateScript, filter) {
  const dir = mkdtempSync(join(tmpdir(), 'o048-'));
  try {
    const target = join(dir, 'e2e-backend-setup.sh');
    writeFileSync(target, mutateScript(read(SCRIPT)));
    chmodSync(target, 0o755);
    return run('bash', [join(repo, SCRIPT_TEST)], { E2E_BACKEND_SCRIPT: target, ...(filter ? { E2E_BACKEND_TEST_FILTER: filter } : {}) });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const VERIFY_FAIL = '[[ "$NOON_STATUS" == "ready" ]] || die';
const WRITE_TOTAL = '  echo "E2E_NOON_TOTAL=${N}"';
const ORIGINS_LINE = 'ORIGINS="http://localhost:4173,http://127.0.0.1:4173,http://localhost:4174,http://127.0.0.1:4174"';
const HEALTH_FAIL = 'if [[ "$ready" -ne 1 ]]; then dump_serve_log; die "health did not answer HTTP 200/401/404 (last HTTP ${code:-000})"; fi';

const MUTANTS = {
  // M1: verification failure still writes GITHUB_ENV (status check no longer stops).
  M1: (s) => mutate(s, VERIFY_FAIL, '[[ "$NOON_STATUS" == "ready" ]] || echo'),
  // M2: one E2E_* line missing.
  M2: (s) => mutate(s, '  echo "E2E_USER_EMAIL=${EMAIL}"\n', ''),
  // M3: APP_ALLOWED_ORIGINS without the 4174 origins.
  M3: (s) => mutate(s, ORIGINS_LINE, 'ORIGINS="http://localhost:4173,http://127.0.0.1:4173"'),
  // M5: E2E_NOON_TOTAL differs from N.
  M5: (s) => mutate(s, WRITE_TOTAL, '  echo "E2E_NOON_TOTAL=$((N + 1))"'),
  // M6: health wait timeout continues.
  M6: (s) => mutate(s, HEALTH_FAIL, 'if [[ "$ready" -ne 1 ]]; then echo "health timeout ignored"; fi'),
};
// M4: new ci.yml step gets continue-on-error: true.
const M4 = (y) => mutate(y, `      - name: ${STEP}\n${RUN_LINE}\n`, `      - name: ${STEP}\n        continue-on-error: true\n${RUN_LINE}\n`);

const suites = {};
beforeAll(() => {
  suites.shell = run('bash', [join(repo, SCRIPT_TEST)]);
  suites.failOpen = run(process.execPath, [join(repo, '.github/scripts/fail-open-lint.mjs'), repo]);
  suites.wfCheck = run(process.execPath, [join(repo, '.github/scripts/ci-workflow-check.mjs'), repo]);
  suites.control = runShell((s) => s);
  suites.M1 = runShell(MUTANTS.M1);
  suites.M2 = runShell(MUTANTS.M2);
  suites.M3 = runShell(MUTANTS.M3);
  suites.M5 = runShell(MUTANTS.M5);
  suites.M6 = runShell(MUTANTS.M6);
}, 600_000);

describe('O-048 e2e backend setup', () => {
  it('(AC-O48-1) (TC-1) e2e job: new step after Start local Supabase and before Run e2e, no if / continue-on-error, existing steps, timeout 20, 7 jobs', () => {
    expect(e2eProblems(read(CI))).toEqual([]);
  });

  it('(AC-O48-1) (TC-2) reverse structure: step moved after Run e2e, or given if, is rejected', () => {
    const ci = read(CI);
    const block = `      # O-048: local real backend for T-048 (functions serve, confirmed test user, today's ready plan, five E2E_* in GITHUB_ENV).\n      - name: ${STEP}\n${RUN_LINE}\n`;
    const removed = mutate(ci, block, '');
    const moved = mutate(removed, '        run: pnpm e2e --reporter=list --reporter=json\n', `        run: pnpm e2e --reporter=list --reporter=json\n${block}`);
    expect(e2eProblems(moved).length).toBeGreaterThan(0);
    const withIf = mutate(ci, `      - name: ${STEP}\n${RUN_LINE}\n`, `      - name: ${STEP}\n        if: success()\n${RUN_LINE}\n`);
    expect(e2eProblems(withIf)).toContain('new step has if');
  });

  it('(AC-O48-2) (TC-3) functions serve is started in the background with --no-verify-jwt --debug --env-file and bounded waits; dummy origins cover 4173/4174', () => {
    expect(suites.shell.code).toBe(0);
    expect(suites.shell.out).toMatch(/^ok   \[TC-3\] /m);
    expect(suites.shell.out).toMatch(/^ok   \[TC-3b\] /m);
    expect(suites.shell.out).toMatch(/^ok   \[TC-3c\] /m);
    const s = read(SCRIPT);
    expect(s).toContain('supabase functions serve --no-verify-jwt --debug --env-file "$ENV_FILE" >"$SERVE_LOG" 2>&1 < /dev/null &');
    expect(s).toContain(ORIGINS_LINE);
  });

  it('(AC-O48-2) (TC-4) serve never ready, health always 503, or module error: non-zero exit and nothing written', () => {
    for (const id of ['TC-4a', 'TC-4b', 'TC-4c']) expect(suites.shell.out).toMatch(new RegExp(`^ok   \\[${id}\\] `, 'm'));
  });

  it('(AC-O48-3) (TC-5) confirmed test user via Auth Admin API and password sign-in; output has no password or SECRET_KEY', () => {
    expect(suites.shell.out).toMatch(/^ok   \[TC-5\] /m);
    const s = read(SCRIPT);
    expect(s).toContain('email_confirm: true');
    expect(s).toContain('secrets.token_urlsafe');
  });

  it('(AC-O48-3) (TC-6) admin API failure, unconfirmed user, sign-in failure or missing token: non-zero exit and nothing written', () => {
    for (const id of ['TC-6a', 'TC-6b', 'TC-6c', 'TC-6d']) expect(suites.shell.out).toMatch(new RegExp(`^ok   \\[${id}\\] `, 'm'));
  });

  it('(AC-O48-4) (TC-7) seed SQL uses the Taipei date, ready + frozen plan, N=3 own cards due today, ON_ERROR_STOP, and valid NewsChunk/DailyPlan shape', () => {
    expect(suites.shell.out).toMatch(/^ok   \[TC-7\] /m);
    const s = read(SCRIPT);
    expect(s).toMatch(/^N=3$/m);
    const m = /'\[\{"chunk":[\s\S]*?\]'::jsonb/.exec(s);
    expect(m, 'seed news_article chunks JSON literal').not.toBeNull();
    const chunks = JSON.parse(m[0].slice(1, -8));
    expect(chunks).toHaveLength(5);
    for (const c of chunks) expect(NewsChunkSchema.safeParse(c).success).toBe(true);
    const uid = '11111111-2222-4333-8444-555555555555';
    const plan = DailyPlanSchema.safeParse({
      status: 'ready',
      planDate: '2026-12-19',
      plannedCategory: 'ai',
      actualCategory: 'ai',
      categorySkipped: [],
      isFallbackArticle: false,
      article: {
        id: uid,
        title: 'E2E seed article',
        sourceName: 'Seed Source',
        originalUrl: `https://e2e.example.invalid/o048/${uid}`,
        rewrittenText: 'E2E seed rewritten text.',
        sentences: ['This is a seed sentence for daily practice.'],
        chunks,
      },
      shadowItems: [],
      noonItems: [{ card_id: uid, plain_en: null, cloze_en: null, distractors: null, context_zh: null, blocks: null, shuffled_order: null }],
      cardIds: [uid],
      tonightQuestion: null,
      seedRemaining: 0,
      meta: null,
      fallbackReason: null,
      noonFallbackReason: null,
    });
    expect(plan.success).toBe(true);
  });

  it('(AC-O48-4) (TC-8) seed write failure: non-zero exit and nothing written', () => {
    expect(suites.shell.out).toMatch(/^ok   \[TC-8\] /m);
  });

  it('(AC-O48-5) (TC-9) /noon/today must be 200 ready with cardIds length N; failed, pending, wrong length or non-200 fail without writing', () => {
    for (const id of ['TC-9a', 'TC-9b', 'TC-9c', 'TC-9d', 'TC-9e']) expect(suites.shell.out).toMatch(new RegExp(`^ok   \\[${id}\\] `, 'm'));
  });

  it('(AC-O48-6) (TC-10) success writes exactly the five E2E_* lines, E2E_NOON_TOTAL = N, no SECRET_KEY; the write is the last step', () => {
    expect(suites.shell.out).toMatch(/^ok   \[TC-10\] /m);
    expect(suites.shell.out).toMatch(/^ok   \[TC-10b\] /m);
    const s = read(SCRIPT);
    expect(s.indexOf('noon/today ready, cardIds=')).toBeLessThan(s.indexOf('cat "$ENV_BLOCK" >> "$GITHUB_ENV"'));
    expect(s.match(/>> "\$GITHUB_ENV"/g)).toHaveLength(1);
  });

  it('(AC-O48-6) (TC-11) missing PUBLISHABLE_KEY / API_URL / DB_URL, failed status, or unset GITHUB_ENV: non-zero exit', () => {
    for (const id of ['TC-11a', 'TC-11b', 'TC-11c', 'TC-11d', 'TC-11e']) expect(suites.shell.out).toMatch(new RegExp(`^ok   \\[${id}\\] `, 'm'));
  });

  it('(AC-O48-7) (TC-12) generated password is masked with ::add-mask::; password and key values are not printed', () => {
    expect(suites.shell.out).toMatch(/^ok   \[TC-12\] /m);
    expect(suites.shell.out).toMatch(/^ok   \[TC-12b\] /m);
    const s = read(SCRIPT);
    expect(s.indexOf('echo "::add-mask::${TEST_PASSWORD}"')).toBeLessThan(s.indexOf('cat "$ENV_BLOCK" >> "$GITHUB_ENV"'));
  });

  it('(AC-O48-8) (TC-13) success leaves the background serve running for the e2e step; failure stops it; serve output goes to a log file', () => {
    for (const id of ['TC-13a', 'TC-13b', 'TC-13c']) expect(suites.shell.out).toMatch(new RegExp(`^ok   \\[${id}\\] `, 'm'));
  });

  it('(AC-O48-9) (TC-14) the shell test runs in ci-guard pushguard tests, and a failing shell test fails this wrapper', () => {
    expect(pushguardRunsTest(read(CI))).toBe(true);
    expect(suites.shell.code).toBe(0);
    expect(suites.shell.out).toMatch(/^e2e-backend-setup-test: OK \(\d+ checks\)$/m);
    expect(suites.control.code).toBe(0);
    const broken = runShell((s) => mutate(s, 'set -euo pipefail', 'set -uo pipefail\nexit 3'));
    expect(broken.code).not.toBe(0);
  });

  it('(AC-O48-10) (TC-15) M1 verification failure still writes GITHUB_ENV: shell cases fail', () => {
    expect(suites.M1.code).not.toBe(0);
    expect(suites.M1.out).toMatch(/^FAIL \[TC-9b\]/m);
  });

  it('(AC-O48-10) (TC-15) M2 one E2E_* missing: shell cases fail', () => {
    expect(suites.M2.code).not.toBe(0);
    expect(suites.M2.out).toMatch(/^FAIL \[TC-10\]/m);
  });

  it('(AC-O48-10) (TC-15) M3 APP_ALLOWED_ORIGINS without 4174: shell cases fail', () => {
    expect(suites.M3.code).not.toBe(0);
    expect(suites.M3.out).toMatch(/^FAIL \[TC-3\]/m);
  });

  it('(AC-O48-10) (TC-15) M4 new step with continue-on-error: structure check rejects', () => {
    expect(e2eProblems(M4(read(CI)))).toContain('new step has continue-on-error');
  });

  it('(AC-O48-10) (TC-15) M5 E2E_NOON_TOTAL differs from N: shell cases fail', () => {
    expect(suites.M5.code).not.toBe(0);
    expect(suites.M5.out).toMatch(/^FAIL \[TC-10\]/m);
  });

  it('(AC-O48-10) (TC-15) M6 health wait timeout continues: shell cases fail', () => {
    expect(suites.M6.code).not.toBe(0);
    expect(suites.M6.out).toMatch(/^FAIL \[TC-4b\]/m);
  });

  it('(AC-O48-10) (TC-16) a missing mutation anchor makes mutate() throw instead of skipping', () => {
    expect(() => mutate('abc', 'not-present-anchor', 'x')).toThrow(/mutation anchor not found/);
    expect(() => MUTANTS.M3(read(SCRIPT).replace(ORIGINS_LINE, 'ORIGINS=""'))).toThrow(/mutation anchor not found/);
  });

  it('(AC-O48-11) (TC-17) ci-workflow-check and fail-open-lint pass; setup script is fail-closed (set -euo pipefail)', () => {
    expect(suites.wfCheck.code).toBe(0);
    expect(suites.failOpen.code).toBe(0);
    expect(read(SCRIPT)).toMatch(/^set -euo pipefail$/m);
    expect(read(SCRIPT_TEST)).toMatch(/^set -euo pipefail$/m);
  });

  it('(AC-O48-12) (TC-18) RUNBOOK section 6 ends with the O-048 section including the unverified items', () => {
    const rb = read(RUNBOOK);
    const s6 = rb.indexOf('\n## 6. ');
    const s7 = rb.indexOf('\n## 7. ');
    expect(s6).toBeGreaterThan(0);
    expect(s7).toBeGreaterThan(s6);
    const sec6 = rb.slice(s6, s7);
    const subs = [...sec6.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
    expect(subs[subs.length - 1]).toMatch(/^6\.\d+ O-048/);
    const last = sec6.slice(sec6.lastIndexOf('\n### '));
    for (const k of ['E2E_SUPABASE_URL', 'E2E_SUPABASE_PUBLISHABLE_KEY', 'E2E_USER_EMAIL', 'E2E_USER_PASSWORD', 'E2E_NOON_TOTAL', '未驗證', 'Prepare e2e backend (O-048)']) {
      expect(last).toContain(k);
    }
  });

  it('(AC-O48-13) (TC-19) every AC-O48-1..13 and TC-1..19 id appears in a test name of this file', () => {
    const src = read('tooling/o048.test.mjs');
    const names = [...src.matchAll(/^\s*it\('([^']+)'/gm)].map((m) => m[1]).join('\n');
    for (let i = 1; i <= 13; i++) expect(names).toContain(`(AC-O48-${i})`);
    for (let i = 1; i <= 19; i++) expect(names).toContain(`(TC-${i})`);
  });
});
