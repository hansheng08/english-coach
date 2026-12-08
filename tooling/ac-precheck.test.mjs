// O-041：pnpm check:ac（tooling/ac-precheck.mjs）。每個 it 名稱都帶 (AC-O41-n) 與 (TC-n)。
// 情境（scen*）回傳問題清單：真的程式要得到空陣列，突變過的暫存副本要得到非空陣列。
import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bashRuleMatches,
  checkPermissions,
  decide,
  loadInputs,
  missingSkillSnippets,
  parseSkillAllowedTools,
  parseWorkflowAllowedTools,
} from '../.github/scripts/claude-permission-check.mjs';
import { parseTaskFile } from './task-file.mjs';

const TOOLING = fileURLToPath(new URL('./', import.meta.url));
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const REAL_BIN = join(TOOLING, 'ac-precheck.mjs');
const TASKCHECK = join(ROOT, '.github/scripts/taskcheck.sh');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const WORK = mkdtempSync(join(tmpdir(), 'o041-test-'));
afterAll(() => rmSync(WORK, { recursive: true, force: true }));
let seq = 0;
const fresh = (label) => {
  seq += 1;
  const d = join(WORK, `${label}-${String(seq)}`);
  mkdirSync(d, { recursive: true });
  return d;
};

// 固定時間軸（遠在未來，比任何剛建立的檔都新）：BASE+n 秒。
const BASE = 4_000_000_000;
const setTime = (path, offset) => utimesSync(path, BASE + offset, BASE + offset);

const TASK_TEXT = `# O-999 fixture

## 分支
\`task/O-999\`

## 驗收標準
- **AC-O999-1** one
- **AC-O999-2** two

## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-1 | AC-O999-1 | a | b | c |
| TC-2 | AC-O999-2 | a | b | c |
`;

function git(dir, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd: dir,
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

function makeRepo({ config = false, e2e = false, origin = true, branch = 'task/O-999' } = {}) {
  const dir = fresh('repo');
  git(dir, 'init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'docs/tasks'), { recursive: true });
  writeFileSync(join(dir, 'docs/tasks/O-999.md'), TASK_TEXT);
  if (config) {
    mkdirSync(join(dir, 'supabase'), { recursive: true });
    writeFileSync(join(dir, 'supabase/config.toml'), 'project_id = "fixture"\n');
  }
  if (e2e) {
    mkdirSync(join(dir, 'test/e2e'), { recursive: true });
    writeFileSync(join(dir, 'test/e2e/a.spec.ts'), '// (AC-O999-2) (TC-2) e2e only\n');
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'fixture');
  if (origin) git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  if (branch !== 'main') git(dir, 'checkout', '-q', '-b', branch);
  return dir;
}

// 結果檔放在 repo 外面，mtime 預設 BASE+10。
function makeResults(names, { offset = 10, empty = false } = {}) {
  const f = join(fresh('res'), 'vitest.json');
  const json = { testResults: [{ assertionResults: names.map(([fullName, status]) => ({ fullName, status })) }] };
  writeFileSync(f, empty ? '' : JSON.stringify(json));
  setTime(f, offset);
  return f;
}

const GOOD = [
  ['x (AC-O999-1) (TC-1) a', 'passed'],
  ['x (AC-O999-2) (TC-2) b', 'passed'],
];

// 假 ac-coverage：記錄 argv 與 --tasks-dir 裡的任務單，結束碼取自 FAKE_EXIT。
const FAKE_COV_SRC = `import { readFileSync, writeFileSync } from 'node:fs';
const a = process.argv.slice(2);
let task = '';
try { task = readFileSync(a[a.indexOf('--tasks-dir') + 1] + '/O-999.md', 'utf8'); } catch { task = ''; }
writeFileSync(process.env.FAKE_ARGV_OUT, JSON.stringify({ argv: a, task }));
process.exit(Number(process.env.FAKE_EXIT ?? '0'));
`;
const FAKE_COV = join(WORK, 'fake-cov.mjs');
writeFileSync(FAKE_COV, FAKE_COV_SRC);

const q = (s) => JSON.stringify(s);
const writeTaps = (dirVar = '"$1"') => `mkdir -p ${dirVar}; echo 'ok 1 - b' > ${dirVar}/b.tap; echo 'ok 1 - a' > ${dirVar}/a.tap`;
const copyJson = (file) => `cp ${q(file)} "$1"`;

function envFor({ vitest, db, cov, extra = {} } = {}) {
  const env = { ...process.env, AC_PRECHECK_CANARY: 'sk-canary-0123456789', ...extra };
  delete env.AC_PRECHECK_VITEST_CMD;
  delete env.AC_PRECHECK_DB_TEST_CMD;
  delete env.AC_PRECHECK_COVERAGE;
  if (vitest !== undefined) env.AC_PRECHECK_VITEST_CMD = vitest;
  if (db !== undefined) env.AC_PRECHECK_DB_TEST_CMD = db;
  if (cov !== undefined) env.AC_PRECHECK_COVERAGE = cov;
  return env;
}

function cli(bin, args, cwd, env) {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd, env, encoding: 'utf8' });
  const lines = r.stdout.split('\n').filter((l) => l !== '');
  return { code: r.status, stdout: r.stdout, all: `${r.stdout}${r.stderr}`, last: lines[lines.length - 1] ?? '' };
}

const countLines = (file) => {
  try {
    return readFileSync(file, 'utf8').split('\n').filter((l) => l !== '').length;
  } catch {
    return 0;
  }
};

const norm = (argv) =>
  argv.map((a, i) => {
    const prev = argv[i - 1];
    if (prev === '--results') return '<results>';
    if (prev === '--tasks-dir') return '<tasks>';
    if (prev === '--tap') return basename(a);
    return a;
  });

// 複製 tooling 的 4 個檔到暫存目錄，可選擇對 ac-precheck.mjs 突變。回傳 ac-precheck.mjs 路徑。
function copyTooling(mutate) {
  const dir = fresh('tooling');
  for (const f of ['ac-precheck.mjs', 'ac-coverage.mjs', 'task-file.mjs', 'tap.mjs']) copyFileSync(join(TOOLING, f), join(dir, f));
  if (mutate !== undefined) {
    const p = join(dir, 'ac-precheck.mjs');
    const src = readFileSync(p, 'utf8');
    const out = mutate(src);
    if (out === src) throw new Error('mutation did not change the source');
    writeFileSync(p, out);
  }
  return join(dir, 'ac-precheck.mjs');
}

const mk = () => {
  const problems = [];
  return { problems, ok: (cond, msg) => (cond ? undefined : problems.push(msg)) };
};

// ---------- 情境 ----------

// TC-1／TC-2：送給 ac-coverage 的旗標、順序、取值；任務單取自 origin/main。
function scenArgv(bin, { tap }) {
  const { problems, ok } = mk();
  const repo = makeRepo({ config: tap });
  const taskFile = join(repo, 'docs/tasks/O-999.md');
  writeFileSync(taskFile, `${TASK_TEXT}\nWORKTREE-EDIT\n`);
  setTime(taskFile, 1);
  const res = makeResults(GOOD);
  const out = join(fresh('argv'), 'argv.json');
  const env = envFor({ cov: FAKE_COV, db: tap ? writeTaps() : undefined, extra: { FAKE_ARGV_OUT: out } });
  const r = cli(bin, ['--results', res], repo, env);
  ok(r.code === 0, `exit ${String(r.code)}: ${r.all}`);
  ok(r.last === 'ac-precheck: OK', `last line: ${r.last}`);
  let rec = { argv: [], task: '' };
  try {
    rec = JSON.parse(readFileSync(out, 'utf8'));
  } catch {
    ok(false, 'ac-coverage was not called');
  }
  const head = ['--branch', 'task/O-999', '--results', '<results>', '--tasks-dir', '<tasks>'];
  const tail = ['--e2e-skipped', '--event', 'push'];
  const taps = tap ? ['--tap', 'a.tap', '--tap', 'b.tap'] : [];
  ok(JSON.stringify(norm(rec.argv)) === JSON.stringify([...head, ...taps, ...tail]), `argv: ${JSON.stringify(norm(rec.argv))}`);
  ok(rec.argv[rec.argv.indexOf('--results') + 1] === res, 'results path not passed through');
  ok(!rec.argv.includes('--playwright'), '--playwright must never be passed');
  ok(rec.task.includes('O-999') && !rec.task.includes('WORKTREE-EDIT'), 'tasks-dir is not the origin/main copy');
  return problems;
}

// TC-3：壞輸入全部 exit 1，沒有 OK 行（假 ac-coverage 一律回 0，任何放行都會露出 OK）。
function scenBad(bin) {
  const { problems, ok } = mk();
  const good = makeResults(GOOD);
  const cases = [
    ['branch is main', { repo: { branch: 'main' }, args: ['--results', good] }],
    ['branch not task/fix', { repo: { branch: 'feature/x' }, args: ['--results', good] }],
    ['no origin/main', { repo: { origin: false }, args: ['--results', good] }],
    ['--results missing', { repo: {}, args: ['--results', join(WORK, 'nope.json')] }],
    ['--results empty', { repo: {}, args: ['--results', makeResults([], { empty: true })] }],
    ['vitest wrote no json', { repo: {}, args: [], vitest: 'true' }],
    ['vitest wrote empty json', { repo: {}, args: [], vitest: ': > "$1"' }],
    ['config.toml but no tap', { repo: { config: true }, args: ['--results', good], db: 'true' }],
    ['db:test fails', { repo: { config: true }, args: ['--results', good], db: `${writeTaps()}; exit 1` }],
    ['ac-coverage non-zero', { repo: {}, args: ['--results', good], exit: '3' }],
    ['unknown option', { repo: {}, args: ['--results', good, '--bogus', 'x'] }],
  ];
  for (const [name, c] of cases) {
    const repo = makeRepo(c.repo);
    const out = join(fresh('argv'), 'argv.json');
    const env = envFor({ cov: FAKE_COV, vitest: c.vitest, db: c.db, extra: { FAKE_ARGV_OUT: out, FAKE_EXIT: c.exit ?? '0' } });
    const r = cli(bin, c.args, repo, env);
    ok(r.code === 1, `${name}: exit ${String(r.code)}`);
    ok(!r.all.split('\n').includes('ac-precheck: OK'), `${name}: printed OK`);
  }
  return problems;
}

// TC-4：結果新鮮度。
function scenFresh(bin) {
  const { problems, ok } = mk();
  const fakeEnv = (extra, vitest) => envFor({ cov: FAKE_COV, vitest, db: writeTaps(), extra: { FAKE_ARGV_OUT: join(fresh('argv'), 'a.json'), ...extra } });
  const counter = join(fresh('count'), 'vitest-calls');
  const countingVitest = `echo x >> ${q(counter)}; cp ${q(makeResults(GOOD))} "$1"`;

  // 結果比一個未追蹤的測試檔舊 → 過期
  let repo = makeRepo();
  const testFile = join(repo, 'x.test.mjs');
  writeFileSync(testFile, '// new test\n');
  setTime(testFile, 20);
  let r = cli(bin, ['--results', makeResults(GOOD, { offset: 10 })], repo, fakeEnv({}, countingVitest));
  ok(r.code === 1 && r.all.includes('過期'), `stale results: exit ${String(r.code)}`);
  ok(!r.all.split('\n').includes('ac-precheck: OK'), 'stale results printed OK');

  // 較新 → 採用且不重跑 Vitest
  repo = makeRepo();
  const testFile2 = join(repo, 'x.test.mjs');
  writeFileSync(testFile2, '// new test\n');
  setTime(testFile2, 20);
  r = cli(bin, ['--results', makeResults(GOOD, { offset: 30 })], repo, fakeEnv({}, countingVitest));
  ok(r.code === 0, `newer results: exit ${String(r.code)}: ${r.all}`);
  ok(countLines(counter) === 0, 'vitest ran although fresh --results was given');

  // 不帶 → 只跑一次
  repo = makeRepo();
  r = cli(bin, [], repo, fakeEnv({}, countingVitest));
  ok(r.code === 0, `no --results: exit ${String(r.code)}: ${r.all}`);
  ok(countLines(counter) === 1, `vitest calls without --results: ${String(countLines(counter))}`);

  // --tap-dir：過期 → 失敗；較新 → 採用且不跑 db:test
  const tapCounter = join(fresh('count'), 'db-calls');
  const dbCmd = `echo x >> ${q(tapCounter)}; ${writeTaps()}`;
  for (const [offset, expectOk] of [[5, false], [40, true]]) {
    repo = makeRepo({ config: true });
    const t2 = join(repo, 'y.test.mjs');
    writeFileSync(t2, '// new test\n');
    setTime(t2, 20);
    const tapDir = fresh('taps');
    for (const n of ['a.tap', 'b.tap']) {
      writeFileSync(join(tapDir, n), 'ok 1 - t\n');
      setTime(join(tapDir, n), offset);
    }
    const env = envFor({ cov: FAKE_COV, db: dbCmd, extra: { FAKE_ARGV_OUT: join(fresh('argv'), 'a.json') } });
    r = cli(bin, ['--results', makeResults(GOOD, { offset: 50 }), '--tap-dir', tapDir], repo, env);
    ok((r.code === 0) === expectOk, `tap-dir offset ${String(offset)}: exit ${String(r.code)}`);
  }
  ok(countLines(tapCounter) === 0, 'db:test ran although --tap-dir was given');
  return problems;
}

// TC-5／TC-6／TC-7：真的 ac-coverage 與固定 fixture。回傳 { exit, output } 兩份問題清單。
function scenReal(bin) {
  const exit = mk();
  const output = mk();
  const run = (label, repoOpts, names, expectCode, mustContain) => {
    const repo = makeRepo(repoOpts);
    const r = cli(bin, ['--results', makeResults(names)], repo, envFor());
    exit.ok(r.code === expectCode, `${label}: exit ${String(r.code)}, expected ${String(expectCode)}: ${r.all}`);
    for (const s of mustContain) exit.ok(r.all.includes(s), `${label}: output lacks ${s}`);
    if (expectCode === 0) {
      output.ok(r.last === 'ac-precheck: OK', `${label}: last line ${r.last}`);
    } else {
      output.ok(r.last.startsWith('ac-precheck: FAILED') && r.last.includes('下一步'), `${label}: last line ${r.last}`);
      output.ok(/CV-[A-Z-]+/.test(r.all), `${label}: no ac-coverage rule text`);
    }
    output.ok(!r.all.includes('sk-canary-0123456789'), `${label}: leaked an environment value`);
    output.ok(!r.all.includes(process.env.PATH ?? '\u0000'), `${label}: printed PATH`);
  };
  run('all numbered', {}, GOOD, 0, []);
  run('(a) AC without any numbered test', {}, [GOOD[1]], 1, ['CV-MISSING', 'AC-O999-1']);
  run('(b) TC paired with the wrong AC', {}, [['x (AC-O999-1) a', 'passed'], ['x (TC-1) (AC-O999-2) a', 'passed'], GOOD[1]], 1, ['CV-MISSING', 'TC-1']);
  run('(c) names only in shell or node:test', {}, [['plain shell CASE ok', 'passed'], ['node:test other', 'passed']], 1, ['CV-MISSING', 'AC-O999-1']);
  run('(d) e2e-only AC defers to the PR', { e2e: true }, [GOOD[0]], 0, ['CV-DEFERRED-PR']);
  run('failing test', {}, [...GOOD, ['x (AC-O999-1) other', 'failed']], 1, ['CV-FAILED']);
  return { exit: exit.problems, output: output.problems };
}

// TC-10：同一 fixture 跑 taskcheck.sh（push、e2e 略過）與 pnpm check:ac，去掉暫存路徑後參數相同。
function scenCi(bin) {
  const { problems, ok } = mk();
  const toolDir = fresh('ci-tooling');
  copyFileSync(FAKE_COV, join(toolDir, 'ac-coverage.mjs'));
  writeFileSync(join(toolDir, 'scope-check.mjs'), 'process.exit(0);\n');
  writeFileSync(join(toolDir, 'verify-summary.mjs'), 'process.stdout.write("summary\\n");\n');
  for (const tap of [false, true]) {
    const repo = makeRepo({ config: tap });
    const sha = git(repo, 'rev-parse', 'HEAD').trim();
    const res = makeResults(GOOD);
    const ciOut = join(fresh('argv'), 'ci.json');
    const ci = spawnSync('bash', [TASKCHECK], {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        EVENT_NAME: 'push',
        REF_NAME: 'task/O-999',
        SHA: sha,
        RUNNER_TEMP: fresh('runner'),
        TOOLING_DIR: toolDir,
        VITEST_JSON_CMD: copyJson(res),
        DB_TEST_CMD: writeTaps(),
        FAKE_ARGV_OUT: ciOut,
        // 本情境是 push + e2e skipped；不可繼承外層 CI 的 E2E_RESULT／PLAYWRIGHT_JSON。
        E2E_RESULT: 'skipped',
        PLAYWRIGHT_JSON: '',
      },
    });
    ok(ci.status === 0, `taskcheck.sh exit ${String(ci.status)}: ${ci.stderr}`);
    const mineOut = join(fresh('argv'), 'mine.json');
    const mine = cli(bin, ['--results', res], repo, envFor({ cov: FAKE_COV, db: tap ? writeTaps() : undefined, extra: { FAKE_ARGV_OUT: mineOut } }));
    ok(mine.code === 0, `check:ac exit ${String(mine.code)}: ${mine.all}`);
    try {
      const a = norm(JSON.parse(readFileSync(ciOut, 'utf8')).argv);
      const b = norm(JSON.parse(readFileSync(mineOut, 'utf8')).argv);
      ok(a.length > 0 && JSON.stringify(a) === JSON.stringify(b), `argv differs (tap=${String(tap)}): ci=${JSON.stringify(a)} mine=${JSON.stringify(b)}`);
    } catch {
      ok(false, `argv records missing (tap=${String(tap)})`);
    }
  }
  return problems;
}

// ---------- SKILL ----------
function skillProblems(text) {
  const { problems, ok } = mk();
  const lines = text.split('\n');
  const numbered = lines.filter((l) => /^\d+\. /.test(l));
  ok(numbered.map((l) => /^(\d+)\./.exec(l)[1]).join(',') === '1,2,3,4,5,6,7,8,9,10,11', 'step numbers are not exactly 1..11');
  const step = (n) => numbered.find((l) => l.startsWith(`${String(n)}. `)) ?? '';
  const s11 = step(11);
  for (const s of ['pnpm check:ac', '最多兩輪', '不得改任務單', '刪除或放寬測試', '不得改 ac-coverage', '寫一個真的主張該事實的測試', '不要寫空測試', '未完成事項', '需要人類決定的問題', '不繞過']) {
    ok(s11.includes(s), `step 11 lacks: ${s}`);
  }
  ok(step(6).includes('`git add` 之前先照第 11 條跑 `pnpm check:ac`'), 'step 6 does not point to step 11');
  ok(step(4).includes('--reporter=json') && step(4).includes('--outputFile.json='), 'step 4 lacks the JSON recipe');
  let tools = [];
  try {
    tools = parseSkillAllowedTools(text);
  } catch (e) {
    ok(false, String(e));
  }
  ok(tools.includes('Bash(pnpm check:ac*)'), 'allowed-tools lacks Bash(pnpm check:ac*)');
  ok(missingSkillSnippets(text).length === 0, `existing clauses changed: ${missingSkillSnippets(text).join(' | ')}`);
  return problems;
}

const SKILL_PATH = '.claude/skills/run-task/SKILL.md';

// ---------- 測試 ----------
describe('O-041 pnpm check:ac', () => {
  it('(AC-O41-1) (TC-1) flags, order and values match CI; tasks come from the origin/main copy; no tap without config.toml', () => {
    expect(scenArgv(REAL_BIN, { tap: false })).toEqual([]);
  });

  it('(AC-O41-1) (AC-O41-2) (TC-2) with config.toml the two taps are passed sorted by name, before --e2e-skipped', () => {
    expect(scenArgv(REAL_BIN, { tap: true })).toEqual([]);
  });

  it('(AC-O41-2) (TC-3) bad inputs exit 1 with no OK line: wrong branch, no origin/main, missing or empty JSON, no tap, db:test failure', () => {
    expect(scenBad(REAL_BIN)).toEqual([]);
  });

  it('(AC-O41-3) (TC-4) stale --results fails, fresh --results is used without rerunning Vitest, no --results runs Vitest once', () => {
    expect(scenFresh(REAL_BIN)).toEqual([]);
  });

  it('(AC-O41-4) (TC-5) the real ac-coverage rejects the three traps: no numbered test, TC paired with the wrong AC, names only outside Vitest', () => {
    const r = scenReal(REAL_BIN);
    expect(r.exit.filter((p) => p.startsWith('(a)') || p.startsWith('(b)') || p.startsWith('(c)'))).toEqual([]);
  });

  it('(AC-O41-4) (TC-6) all numbered passes, an e2e-only AC defers to the PR, a failing test is CV-FAILED', () => {
    const r = scenReal(REAL_BIN);
    expect(r.exit.filter((p) => !/^\([abc]\)/.test(p))).toEqual([]);
  });

  it('(AC-O41-5) (TC-7) failure output keeps the ac-coverage text plus a next step; success ends with ac-precheck: OK; no environment values', () => {
    expect(scenReal(REAL_BIN).output).toEqual([]);
  });

  it('(AC-O41-6) (TC-8) run-task SKILL has step 11, the step 6 pointer, the two-round limit, the step 4 JSON recipe and the allowed-tools entry', () => {
    expect(skillProblems(read(SKILL_PATH))).toEqual([]);
  });

  it('(AC-O41-7) (TC-9) pnpm check:ac is allowed by settings.json, not denied, listed in SKILL and workflow; pnpm add/remove stay unapproved; permission check passes', () => {
    const inputs = loadInputs(ROOT);
    expect(decide(inputs.perms, 'Bash', 'pnpm check:ac').decision).toBe('allow');
    expect(decide(inputs.perms, 'Bash', 'pnpm check:ac --results x.json').decision).toBe('allow');
    const listed = (tools, cmd) => tools.some((t) => /^Bash\((.*)\)$/.test(t) && bashRuleMatches(/^Bash\((.*)\)$/.exec(t)[1], cmd));
    expect(parseSkillAllowedTools(read(SKILL_PATH))).toContain('Bash(pnpm check:ac*)');
    expect(parseWorkflowAllowedTools(read('.github/workflows/claude-run-task.yml'))).toContain('Bash(pnpm check:ac*)');
    for (const cmd of ['pnpm check:ac', 'pnpm check:ac --results x.json']) {
      expect(listed(inputs.skillTools, cmd), cmd).toBe(true);
      expect(listed(inputs.workflowTools, cmd), cmd).toBe(true);
    }
    for (const cmd of ['pnpm add zod', 'pnpm remove zod']) {
      expect(decide(inputs.perms, 'Bash', cmd, inputs.workflowTools).decision, cmd).not.toBe('allow');
      expect(listed(inputs.skillTools, cmd), cmd).toBe(false);
    }
    expect(checkPermissions(inputs).errors).toEqual([]);
  });

  it('(AC-O41-8) (TC-10) taskcheck.sh (push, e2e skipped) and pnpm check:ac pass the same arguments to ac-coverage, with and without TAP', () => {
    expect(scenCi(REAL_BIN)).toEqual([]);
  });

  describe('(AC-O41-9) (TC-11) mutants', () => {
    const MUTANTS = [
      ['m1 tasks from the worktree', (s) => s.replace("const tasksDir = join(tasksRoot, 'docs', 'tasks');", "const tasksDir = join(root, 'docs', 'tasks');"), (b) => scenArgv(b, { tap: false })],
      ['m2 no --e2e-skipped --event push', (s) => s.replace("'--e2e-skipped', '--event', 'push',", ''), (b) => [...scenArgv(b, { tap: false }), ...scenReal(b).exit]],
      ['m3 accept stale --results', (s) => s.replace('if (st.mtimeMs < newest.mtimeMs) {', 'if (false) {'), scenFresh],
      ['m4 swallow ac-coverage non-zero', (s) => s.replace('if (cov.status !== 0 || cov.error !== null) {', 'if (false) {'), scenBad],
      ['m5 missing Vitest JSON still passes', (s) => s.replace(/return failInput\(`vitest run 沒有留下可用的 JSON[^;]*;/, '{}'), scenBad],
      ['m6 wrong branch skipped', (s) => s.replace('if (branchId(branch) === null) {', 'if (false) {'), scenBad],
      ['m7 no --tap with config.toml', (s) => s.replace("for (const t of taps) tapArgs.push('--tap', t);", ''), (b) => scenArgv(b, { tap: true })],
      ['m8 no --branch', (s) => s.replace("'--branch', branch,", ''), (b) => scenArgv(b, { tap: false })],
    ];
    for (const [name, mutate, scenario] of MUTANTS) {
      it(`(AC-O41-9) (TC-11) ${name} is caught by a failing check`, () => {
        expect(scenario(REAL_BIN)).toEqual([]);
        expect(scenario(copyTooling(mutate)).length, name).toBeGreaterThan(0);
      }, 120000);
    }

    const skill = read(SKILL_PATH);
    const SKILL_MUTANTS = [
      ['m9a SKILL without step 11', skill.split('\n').filter((l) => !l.startsWith('11. ')).join('\n')],
      ['m9b SKILL allowed-tools without check:ac', skill.replace(', Bash(pnpm check:ac*)', '')],
      ['m10 SKILL without the two-round limit', skill.replace('最多兩輪', '')],
    ];
    for (const [name, text] of SKILL_MUTANTS) {
      it(`(AC-O41-9) (TC-11) ${name} is caught by a failing check`, () => {
        expect(text).not.toBe(skill);
        expect(skillProblems(skill)).toEqual([]);
        expect(skillProblems(text).length, name).toBeGreaterThan(0);
      });
    }
  });

  it('(AC-O41-10) (TC-12) every AC and TC of this task is named in a test title that carries both numbers', () => {
    const task = parseTaskFile({ id: 'O-041', text: read('docs/tasks/O-041.md') });
    const titles = [...readFileSync(fileURLToPath(import.meta.url), 'utf8').matchAll(/\bit\(\s*[`'"]([^`'"]*)[`'"]/g)].map((m) => m[1]);
    expect(task.acDefs.length).toBe(10);
    expect(task.tcRows.length).toBe(12);
    for (const d of task.acDefs) expect(titles.some((t) => t.includes(`(${d.id})`)), d.id).toBe(true);
    for (const r of task.tcRows) {
      expect(titles.some((t) => t.includes(`(${r.tc})`) && r.acs.some((a) => t.includes(`(${a})`))), r.tc).toBe(true);
    }
  });
});
