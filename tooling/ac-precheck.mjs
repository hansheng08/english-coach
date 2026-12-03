// O-041：推送前用和 CI（taskcheck.sh 的 push 模式）相同的輸入自查 ac-coverage。
// 只用 Node 內建模組；fail-closed：任何缺的輸入都是非 0，不略過。
//
//   pnpm check:ac [--results <vitest.json>] [--tap-dir <dir>]
//
// 測試用的環境變數覆寫（和 taskcheck.sh 的 VITEST_JSON_CMD／DB_TEST_CMD 同一個慣例，
// 指令以 `bash -c <cmd> -- <路徑>` 執行）：
//   AC_PRECHECK_VITEST_CMD    取代 `pnpm exec vitest run --reporter=json --outputFile=<檔>`
//   AC_PRECHECK_DB_TEST_CMD   取代 `pnpm db:test --tap-dir <目錄>`
//   AC_PRECHECK_COVERAGE      取代同資料夾的 ac-coverage.mjs（路徑）
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { branchId, isMain, parseArgs, runCli } from './task-file.mjs';

const TOOL = 'ac-precheck';
const MAX_BUFFER = 1 << 28;

const NEXT_COVERAGE =
  '補名稱同時帶 (AC-…) 與 (TC-…)、且真的檢查該條件的測試，然後重跑 pnpm check:ac';
const NEXT_INPUT = '依上面的訊息補齊輸入（例如 git fetch origin、重跑完整測試留下 JSON），然後重跑 pnpm check:ac';

function done(code, stdout, stderr) {
  return { code, stdout, stderr };
}

function failInput(message) {
  return done(1, `${TOOL}: FAILED: 下一步：${NEXT_INPUT}\n`, `${TOOL}: ERROR: ${message}\n`);
}

function exec(cmd, args, opts) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: MAX_BUFFER, ...opts });
  const status = typeof r.status === 'number' ? r.status : 1;
  const error = r.error === undefined ? null : r.error.message;
  return { status, error, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function git(args, cwd) {
  const r = exec('git', args, { cwd });
  return { ok: r.status === 0 && r.error === null, text: r.stdout, message: r.stderr.trim() || (r.error ?? '') };
}

// 工作樹裡每個已修改或未追蹤的檔中最新的 mtime（已刪除的略過）。
function newestWorktreeChange(root) {
  const r = git(['ls-files', '-m', '-o', '--exclude-standard'], root);
  if (!r.ok) return { error: `git ls-files failed: ${r.message}` };
  let newest = { mtimeMs: 0, file: '' };
  for (const rel of r.text.split('\n').filter((l) => l !== '')) {
    try {
      const st = statSync(join(root, rel));
      if (st.isFile() && st.mtimeMs > newest.mtimeMs) newest = { mtimeMs: st.mtimeMs, file: rel };
    } catch {
      // 已刪除的檔沒有 mtime，略過
    }
  }
  return { newest };
}

// 檔案不存在、是空檔、或比工作樹最新的變更舊，回傳說明；沒問題回 null。
function inputProblem(label, file, newest) {
  let st;
  try {
    st = statSync(file);
  } catch {
    return `${label} 不存在：${file}`;
  }
  if (!st.isFile() || st.size === 0) return `${label} 是空的或不是檔案：${file}`;
  if (st.mtimeMs < newest.mtimeMs) {
    return `${label} 已過期：比工作樹的 ${newest.file} 舊。請在最後一次修改之後重跑完整測試，或不帶 --results／--tap-dir 讓 pnpm check:ac 自己跑`;
  }
  return null;
}

function listTaps(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((n) => n.endsWith('.tap')).sort().map((n) => join(dir, n));
}

function runWithOverride(override, defaultCmd, defaultArgs, target, cwd) {
  if (override !== undefined && override !== '') return exec('bash', ['-c', override, '--', target], { cwd });
  return exec(defaultCmd, defaultArgs, { cwd });
}

function precheck(args, ctx, tmp) {
  const env = ctx.env;
  const top = git(['rev-parse', '--show-toplevel'], ctx.cwd);
  if (!top.ok) return failInput(`不在 git 工作樹裡：${top.message}`);
  const root = top.text.trim();

  const cur = git(['branch', '--show-current'], root);
  const branch = cur.ok ? cur.text.trim() : '';
  if (branchId(branch) === null) {
    return failInput(`目前分支 '${branch}' 不是 task/<id> 或 fix/Q-<nnn>`);
  }

  if (!git(['rev-parse', '--verify', 'origin/main^{commit}'], root).ok) {
    return failInput('找不到 origin/main；請先執行 git fetch origin');
  }
  const tar = join(tmp, 'tasks.tar');
  const tasksRoot = join(tmp, 'tasks');
  mkdirSync(tasksRoot);
  if (!git(['archive', '--format=tar', '-o', tar, 'origin/main', 'docs/tasks'], root).ok) {
    return failInput('git archive origin/main docs/tasks 失敗');
  }
  const untar = exec('tar', ['-xf', tar, '-C', tasksRoot], { cwd: root });
  if (untar.status !== 0) return failInput('無法解開 origin/main 的 docs/tasks');
  const tasksDir = join(tasksRoot, 'docs', 'tasks');
  let taskNames = [];
  try {
    taskNames = readdirSync(tasksDir).filter((n) => n.endsWith('.md'));
  } catch {
    taskNames = [];
  }
  if (taskNames.length === 0) return failInput('origin/main 沒有 docs/tasks/*.md');

  const changes = newestWorktreeChange(root);
  if (changes.error !== undefined) return failInput(changes.error);
  const { newest } = changes;

  const problems = [];
  const notes = [];

  // Vitest JSON：帶 --results 只在夠新時採用，否則只跑一次。
  let results = args.values.results === undefined ? undefined : resolve(ctx.cwd, args.values.results);
  if (results !== undefined) {
    const p = inputProblem('Vitest JSON', results, newest);
    if (p !== null) return failInput(p);
  } else {
    results = join(tmp, 'vitest.json');
    const r = runWithOverride(
      env.AC_PRECHECK_VITEST_CMD,
      'pnpm',
      ['exec', 'vitest', 'run', '--reporter=json', `--outputFile=${results}`],
      results,
      root,
    );
    notes.push(r.stderr);
    const p = inputProblem('Vitest JSON', results, { mtimeMs: 0, file: '' });
    if (p !== null) return failInput(`vitest run 沒有留下可用的 JSON（exit ${String(r.status)}）：${p}`);
    if (r.status !== 0) problems.push(`vitest run 失敗（exit ${String(r.status)}）`);
  }

  // pgTAP：有 supabase/config.toml 才需要 .tap（和 taskcheck.sh 一致）。
  const tapArgs = [];
  if (existsSync(join(root, 'supabase', 'config.toml'))) {
    let tapDir = args.values['tap-dir'] === undefined ? undefined : resolve(ctx.cwd, args.values['tap-dir']);
    if (tapDir !== undefined) {
      for (const t of listTaps(tapDir)) {
        const p = inputProblem('TAP 檔', t, newest);
        if (p !== null) return failInput(p);
      }
    } else {
      tapDir = join(tmp, 'pgtap');
      const r = runWithOverride(
        env.AC_PRECHECK_DB_TEST_CMD,
        'pnpm',
        ['db:test', '--tap-dir', tapDir],
        tapDir,
        root,
      );
      notes.push(r.stderr);
      if (r.status !== 0) problems.push(`pnpm db:test 失敗（exit ${String(r.status)}）`);
    }
    const taps = listTaps(tapDir);
    if (taps.length === 0) return failInput(`有 supabase/config.toml，但 '${tapDir}' 底下沒有任何 *.tap`);
    for (const t of taps) tapArgs.push('--tap', t);
  }

  const script = env.AC_PRECHECK_COVERAGE ?? fileURLToPath(new URL('./ac-coverage.mjs', import.meta.url));
  const covArgs = [
    script,
    '--branch', branch,
    '--results', results,
    '--tasks-dir', tasksDir,
    ...tapArgs,
    '--e2e-skipped', '--event', 'push',
  ];
  const cov = exec(process.execPath, covArgs, { cwd: root });
  if (cov.status !== 0 || cov.error !== null) {
    problems.push(`ac-coverage 回傳 ${String(cov.status)}${cov.error === null ? '' : `（${cov.error}）`}`);
  }

  const stderr = `${notes.join('')}${cov.stderr}`;
  if (problems.length === 0) return done(0, `${cov.stdout}${TOOL}: OK\n`, stderr);
  const next = cov.status !== 0 ? NEXT_COVERAGE : NEXT_INPUT;
  return done(1, `${cov.stdout}${TOOL}: problems: ${problems.join('; ')}\n${TOOL}: FAILED: 下一步：${next}\n`, stderr);
}

export function run(argv, ctx = {}) {
  const context = { cwd: ctx.cwd ?? process.cwd(), env: ctx.env ?? process.env };
  const args = parseArgs(argv, { options: ['results', 'tap-dir'], positional: false });
  if (!args.ok) return failInput(`${args.message}（用法：pnpm check:ac [--results <vitest.json>] [--tap-dir <dir>]）`);
  const tmp = mkdtempSync(join(tmpdir(), 'ac-precheck-'));
  try {
    return precheck(args, context, tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) runCli(TOOL, run);
