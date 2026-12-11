// O-043 (SRE): run-task background-subagent ban and salvage of unpushed work.
// Runs the real .github/scripts/run-task-salvage.sh against throw-away git
// repositories, checks the real claude-run-task.yml through
// salvageStepProblems / trustedScriptProblems, and runs the node:test and
// CLI suites that vitest does not collect, asserting on their real output.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { lintText } from '../.github/scripts/fail-open-lint.mjs';
import {
  checkoutPersistProblems,
  parseWorkflowAllowedTools,
  parseWorkflowMaxTurns,
  salvageStepProblems,
} from '../.github/scripts/claude-permission-check.mjs';
import { trustedScriptProblems } from './trusted-scripts.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const scripts = join(repo, '.github', 'scripts');
const SALVAGE = join(scripts, 'run-task-salvage.sh');
const WF = '.github/workflows/claude-run-task.yml';
const read = (p) => readFileSync(join(repo, p), 'utf8');
const yml = read(WF);

// The --allowedTools list before O-043 (must not change).
const ALLOWED = [
  'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash(git *)', 'Bash(pnpm install --frozen-lockfile*)',
  'Bash(pnpm install --no-frozen-lockfile)', 'Bash(pnpm check *)', 'Bash(pnpm check:ac*)', 'Bash(pnpm typecheck *)',
  'Bash(pnpm lint *)', 'Bash(pnpm arch *)', 'Bash(pnpm test *)', 'Bash(pnpm e2e *)', 'Bash(pnpm db:test*)', 'Agent', 'TodoWrite',
];
const CANARY = 'o043-canary-7f3a9c';
const REMOTE_CANARY = 'o043-remote-c4n4ry';
const PII_HOST = 'github.example.invalid/o043/secret-repo';

let tmp;
beforeAll(() => { tmp = mkdtempSync(join(tmpdir(), 'o043-')); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, stdout: r.stdout ?? '' };
}
function git(cwd, ...args) {
  const r = sh('git', ['-c', 'user.name=o043', '-c', 'user.email=o043@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd });
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.out}`);
  return r.stdout.trim();
}
let n = 0;
// A repo with tracked text + binary files; branch `base` marks PRE_HEAD.
function makeRepo() {
  n += 1;
  const dir = join(tmp, `r${n}`);
  mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), 'line 1\nline 2\n');
  writeFileSync(join(dir, 'gone.txt'), 'to be deleted\n');
  writeFileSync(join(dir, 'staged.txt'), 'staged before\n');
  writeFileSync(join(dir, 'img.bin'), Buffer.from([0, 1, 2, 255, 254, 0, 10, 13]));
  writeFileSync(join(dir, '.gitignore'), 'ignored/\n');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'm.ts'), 'export const x = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  git(dir, 'branch', 'base');
  git(dir, 'remote', 'add', 'origin', `https://x-access-token:${REMOTE_CANARY}@${PII_HOST}.git`);
  return { dir, pre: git(dir, 'rev-parse', 'HEAD') };
}
function dirtyTree(dir) {
  writeFileSync(join(dir, 'a.txt'), 'line 1\nline 2 changed\nline 3\n');
  rmSync(join(dir, 'gone.txt'));
  writeFileSync(join(dir, 'staged.txt'), 'staged after\n');
  writeFileSync(join(dir, 'new-staged.txt'), 'new and staged\n');
  git(dir, 'add', 'staged.txt', 'new-staged.txt');
  writeFileSync(join(dir, 'img.bin'), Buffer.from([9, 0, 8, 0, 7, 255]));
  mkdirSync(join(dir, 'src', 'deep'), { recursive: true });
  writeFileSync(join(dir, 'src', 'deep', 'untracked.ts'), 'export const y = 2;\n');
  writeFileSync(join(dir, 'untracked.bin'), Buffer.from([0, 0, 1, 2, 3]));
  mkdirSync(join(dir, 'ignored'));
  writeFileSync(join(dir, 'ignored', 'big.log'), 'ignored\n');
}
function addCommits(dir) {
  writeFileSync(join(dir, 'c1.txt'), 'commit one\n');
  git(dir, 'add', 'c1.txt');
  git(dir, 'commit', '-q', '-m', 'local commit 1');
  writeFileSync(join(dir, 'src', 'm.ts'), 'export const x = 3;\n');
  writeFileSync(join(dir, 'c-bin.dat'), Buffer.from([1, 0, 2, 0]));
  git(dir, 'add', 'src/m.ts', 'c-bin.dat');
  git(dir, 'commit', '-q', '-m', 'local commit 2');
}

function runSalvage(cwd, over = {}, script = SALVAGE) {
  n += 1;
  const out = join(tmp, `out${n}.txt`);
  const summary = join(tmp, `summary${n}.md`);
  writeFileSync(out, '');
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME ?? tmp,
    TASK: 'O-043',
    BRANCH: 'task/O-043',
    SALVAGE_DIR: join(tmp, `salvage${n}`),
    GITHUB_OUTPUT: out,
    GITHUB_STEP_SUMMARY: summary,
    GITHUB_RUN_ID: '123',
    GH_TOKEN: CANARY,
    CANARY_SECRET: CANARY,
    ...over,
  };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
  const r = sh('bash', [script], { cwd, env });
  const output = existsSync(out) ? readFileSync(out, 'utf8') : '';
  return { ...r, env, output, dir: env.SALVAGE_DIR, summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '' };
}
const manifest = (d) => readFileSync(join(d, 'manifest.txt'), 'utf8');
const tarList = (d) => sh('tar', ['-tzf', join(d, 'untracked.tar.gz')]).stdout.split('\n').filter(Boolean);

// Every non-.git file under root -> sha256 of its bytes.
function snapshotFiles(root) {
  const out = {};
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.name === '.git') continue;
      if (e.isDirectory()) walk(p);
      else out[relative(root, p)] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  walk(root);
  return out;
}
function gitState(dir) {
  return {
    status: git(dir, 'status', '--porcelain=v1', '-uall'),
    index: git(dir, 'ls-files', '-s'),
    head: git(dir, 'rev-parse', 'HEAD'),
    refs: git(dir, 'for-each-ref'),
    stash: git(dir, 'stash', 'list'),
    indexFile: createHash('sha256').update(readFileSync(join(dir, '.git', 'index'))).digest('hex'),
    files: snapshotFiles(dir),
  };
}
// Restore a salvage dir onto a fresh clone of `base` (PRE_HEAD only, no local commits).
function restore(src, salv) {
  n += 1;
  const dst = join(tmp, `restore${n}`);
  git(tmp, 'clone', '-q', '--no-local', '--single-branch', '--branch', 'base', src, dst);
  const m = manifest(salv);
  if (existsSync(join(salv, 'commits.patch'))) {
    if (m.includes('commits_format=format-patch')) git(dst, 'am', '-q', join(salv, 'commits.patch'));
    else {
      git(dst, 'apply', '--index', '--binary', join(salv, 'commits.patch'));
      git(dst, 'commit', '-q', '-m', 'salvaged commits');
    }
  }
  if (existsSync(join(salv, 'worktree.patch'))) git(dst, 'apply', '--binary', join(salv, 'worktree.patch'));
  if (existsSync(join(salv, 'untracked.tar.gz'))) sh('tar', ['-xzf', join(salv, 'untracked.tar.gz'), '-C', dst]);
  return dst;
}
const withoutIgnored = (files) => Object.fromEntries(Object.entries(files).filter(([k]) => !k.startsWith('ignored/')));

const suites = {};
beforeAll(() => {
  suites.permTests = sh(process.execPath, ['--test', join(scripts, 'claude-permission-check.test.mjs')], { cwd: repo });
  suites.permCheck = sh(process.execPath, [join(scripts, 'claude-permission-check.mjs'), repo], { cwd: repo });
  suites.failOpen = sh(process.execPath, [join(scripts, 'fail-open-lint.mjs'), repo], { cwd: repo });
  suites.wfCheck = sh(process.execPath, [join(scripts, 'ci-workflow-check.mjs'), repo], { cwd: repo });
}, 300_000);

describe('O-043 suites', () => {
  it('(AC-O43-7) (TC-13) permission-check node:test suite, CLI, fail-open-lint and ci-workflow-check all exit 0', () => {
    for (const [name, r] of Object.entries(suites)) expect(r.code, `${name}:\n${r.out}`).toBe(0);
    expect(suites.permTests.out).toMatch(/O43-M17 mutation/);
    expect(suites.permTests.out).not.toMatch(/^not ok|✖/m);
    expect(suites.permCheck.out).toMatch(/O-043: no background subagents/);
  });
});

describe('O-043 workflow wiring (real claude-run-task.yml)', () => {
  const step = (name) => {
    const i = yml.indexOf(`      - name: ${name}\n`);
    expect(i, name).toBeGreaterThanOrEqual(0);
    const next = yml.indexOf('\n      - ', i + 1);
    return yml.slice(i, next < 0 ? yml.length : next + 1);
  };
  const order = (name) => yml.indexOf(`      - name: ${name}\n`);

  it('(AC-O43-1) (TC-1) Claude step: background env and deny rule; max-turns, allowedTools and persist-credentials unchanged', () => {
    const c = step('Run Claude Code');
    expect(c).toContain('        env:\n          CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1"\n');
    expect(c).toContain('Agent, TodoWrite" --disallowedTools "Agent(run_in_background:true)"\'');
    expect(parseWorkflowMaxTurns(yml)).toBe(200);
    expect(parseWorkflowAllowedTools(yml)).toEqual(ALLOWED);
    expect(checkoutPersistProblems(yml)).toEqual([]);
    expect(salvageStepProblems(yml)).toEqual([]);
  });

  it('(AC-O43-2) (TC-2) salvage between Verify and post-check, only after a failure, trusted script, no push/fetch/token/continue-on-error', () => {
    const s = step('Salvage unpushed work');
    expect(order('Verify push triggered CI')).toBeLessThan(order('Salvage unpushed work'));
    expect(order('Salvage unpushed work')).toBeLessThan(order('Report lint and automatic verification summary'));
    expect(s).toContain("        if: ${{ always() && (steps.claude.outcome == 'failure' || steps.verify_push.outcome == 'failure') }}\n");
    expect(s).toContain('        run: bash "${RUNNER_TEMP}/trusted/.github/scripts/run-task-salvage.sh"\n');
    expect(s).not.toMatch(/continue-on-error|\|\|\s*true|git\s+(push|fetch)|token|secrets\./i);
    expect(trustedScriptProblems(yml)).toEqual([]);
  });

  it('(AC-O43-5) (TC-10) upload only when saved=true, if-no-files-found error, 7 days, same pinned SHA', () => {
    const u = step('Upload salvage artifact');
    expect(order('Salvage unpushed work')).toBeLessThan(order('Upload salvage artifact'));
    expect(order('Upload salvage artifact')).toBeLessThan(order('Report lint and automatic verification summary'));
    expect(u).toContain("        if: ${{ always() && steps.salvage.outputs.saved == 'true' }}\n");
    expect(u).toContain('          name: run-task-salvage-${{ github.event.client_payload.task }}-${{ github.run_id }}\n');
    expect(u).toContain('          path: ${{ runner.temp }}/salvage\n');
    expect(u).toContain('          if-no-files-found: error\n');
    expect(u).toContain('          retention-days: 7\n');
    expect(new Set([...yml.matchAll(/uses: actions\/upload-artifact@(\S+)/g)].map((m) => m[1]))).toEqual(new Set(['cf430e030ddbb5b0abf93d22962f4752f3646cd9']));
  });

  it('(AC-O43-5) (TC-11) outcome unchanged: branch_missing is still verify_failed; Notify and run-task-outcome.sh know nothing of salvage', () => {
    const r = sh('bash', [join(scripts, 'run-task-outcome.sh'), '--task-lint', 'success', '--post-check', 'skipped', '--usage-limit', 'false', '--json', 'success', 'failure', 'success', 'branch_missing']);
    expect(r.code).toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j.outcome).toBe('verify_failed');
    expect(j.verify_reason).toBe('branch_missing');
    expect(read('.github/scripts/run-task-outcome.sh')).not.toMatch(/salvage/i);
    expect(step('Notify Grok chief of staff')).not.toMatch(/salvage/i);
  });
});

describe('O-043 run-task-salvage.sh behaviour', () => {
  it('(AC-O43-3) (TC-3) clean tree and HEAD == PRE_HEAD: saved=false and no file at all', () => {
    const { dir, pre } = makeRepo();
    const r = runSalvage(dir, { PRE_HEAD: pre });
    expect(r.code, r.out).toBe(0);
    expect(r.output).toBe('saved=false\n');
    expect(existsSync(r.dir)).toBe(false);
  });

  it('(AC-O43-3) (TC-4) only uncommitted changes (staged, unstaged, untracked, deleted, binary): saved=true, restore is identical', () => {
    const { dir, pre } = makeRepo();
    dirtyTree(dir);
    const r = runSalvage(dir, { PRE_HEAD: pre });
    expect(r.code, r.out).toBe(0);
    expect(r.output).toBe('saved=true\n');
    expect(readdirSync(r.dir).sort()).toEqual(['manifest.txt', 'status.txt', 'untracked.tar.gz', 'worktree.patch']);
    const m = manifest(r.dir);
    expect(m).toContain(`pre_head=${pre}`);
    expect(m).toContain('commits=0');
    expect(m).toMatch(/^file worktree\.patch \d+ [0-9a-f]{64}$/m);
    expect(tarList(r.dir).sort()).toEqual(['src/deep/untracked.ts', 'untracked.bin']);
    const dst = restore(dir, r.dir);
    expect(snapshotFiles(dst)).toEqual(withoutIgnored(snapshotFiles(dir)));
  });

  it('(AC-O43-3) (TC-5) only local commits: commits.patch (format-patch) restores the same tree; a merge in the range falls back to a diff', () => {
    const { dir, pre } = makeRepo();
    addCommits(dir);
    const r = runSalvage(dir, { PRE_HEAD: pre });
    expect(r.code, r.out).toBe(0);
    expect(r.output).toBe('saved=true\n');
    expect(readdirSync(r.dir).sort()).toEqual(['commits.patch', 'manifest.txt', 'status.txt']);
    expect(manifest(r.dir)).toContain('commits=2');
    expect(manifest(r.dir)).toContain('commits_format=format-patch');
    const dst = restore(dir, r.dir);
    expect(git(dst, 'rev-parse', 'HEAD^{tree}')).toBe(git(dir, 'rev-parse', 'HEAD^{tree}'));
    expect(git(dst, 'log', '--format=%s', '-2')).toBe('local commit 2\nlocal commit 1');

    const m2 = makeRepo();
    git(m2.dir, 'switch', '-q', '-c', 'side');
    writeFileSync(join(m2.dir, 'side.txt'), 'side\n');
    git(m2.dir, 'add', 'side.txt');
    git(m2.dir, 'commit', '-q', '-m', 'side');
    git(m2.dir, 'switch', '-q', 'main');
    writeFileSync(join(m2.dir, 'main.txt'), 'main\n');
    git(m2.dir, 'add', 'main.txt');
    git(m2.dir, 'commit', '-q', '-m', 'main');
    git(m2.dir, 'merge', '-q', '--no-edit', 'side');
    const r2 = runSalvage(m2.dir, { PRE_HEAD: m2.pre });
    expect(r2.code, r2.out).toBe(0);
    expect(manifest(r2.dir)).toContain('commits_format=diff');
    const dst2 = restore(m2.dir, r2.dir);
    expect(git(dst2, 'rev-parse', 'HEAD^{tree}')).toBe(git(m2.dir, 'rev-parse', 'HEAD^{tree}'));
  });

  it('(AC-O43-3) (TC-6) commits plus uncommitted changes: the three files together rebuild the whole tree', () => {
    const { dir, pre } = makeRepo();
    addCommits(dir);
    dirtyTree(dir);
    const r = runSalvage(dir, { PRE_HEAD: pre });
    expect(r.code, r.out).toBe(0);
    expect(readdirSync(r.dir).sort()).toEqual(['commits.patch', 'manifest.txt', 'status.txt', 'untracked.tar.gz', 'worktree.patch']);
    const dst = restore(dir, r.dir);
    expect(snapshotFiles(dst)).toEqual(withoutIgnored(snapshotFiles(dir)));
  });

  it('(AC-O43-4) (TC-7) read-only: status, index (file bytes too), HEAD, refs, stash and every file are unchanged', () => {
    const { dir, pre } = makeRepo();
    addCommits(dir);
    dirtyTree(dir);
    const before = gitState(dir);
    const r = runSalvage(dir, { PRE_HEAD: pre });
    expect(r.code, r.out).toBe(0);
    expect(gitState(dir)).toEqual(before);
  });

  it('(AC-O43-4) (TC-8) no leak: no canary, no remote URL, nothing under .git/ (nested repo left out) in artifact, log or summary', () => {
    const { dir, pre } = makeRepo();
    dirtyTree(dir);
    mkdirSync(join(dir, 'vendor', 'nested'), { recursive: true });
    git(join(dir, 'vendor', 'nested'), 'init', '-q');
    writeFileSync(join(dir, 'vendor', 'nested', 'x.txt'), 'x\n');
    const r = runSalvage(dir, { PRE_HEAD: pre });
    expect(r.code, r.out).toBe(0);
    const blobs = readdirSync(r.dir).map((f) => readFileSync(join(r.dir, f)));
    blobs.push(gunzipSync(readFileSync(join(r.dir, 'untracked.tar.gz'))));
    for (const text of [...blobs.map((b) => b.toString('latin1')), r.out, r.summary, r.output]) {
      expect(text).not.toContain(CANARY);
      expect(text).not.toContain(REMOTE_CANARY);
      expect(text).not.toContain(PII_HOST);
    }
    expect(tarList(r.dir).filter((p) => p === '.git' || p.startsWith('.git/') || p.includes('/.git'))).toEqual([]);
    expect(manifest(r.dir)).toContain('omitted_nested_repo vendor/nested/');
  });

  it('(AC-O43-4) (TC-9) secret-looking untracked files are only listed; over 25 MiB untracked gives a list and no tarball, other files kept', () => {
    const { dir, pre } = makeRepo();
    dirtyTree(dir);
    mkdirSync(join(dir, 'keys'));
    for (const f of ['.env.local', 'x.pem', 'keys/k.key', 'keys/id_rsa', 'keys/id_rsa.pub']) writeFileSync(join(dir, f), `${CANARY}\n`);
    const r = runSalvage(dir, { PRE_HEAD: pre });
    expect(r.code, r.out).toBe(0);
    const m = manifest(r.dir);
    for (const f of ['.env.local', 'x.pem', 'keys/k.key', 'keys/id_rsa', 'keys/id_rsa.pub']) expect(m).toContain(`omitted_sensitive ${f}\n`);
    expect(tarList(r.dir).sort()).toEqual(['src/deep/untracked.ts', 'untracked.bin']);
    expect(gunzipSync(readFileSync(join(r.dir, 'untracked.tar.gz'))).toString('latin1')).not.toContain(CANARY);

    const big = makeRepo();
    dirtyTree(big.dir);
    writeFileSync(join(big.dir, 'huge.bin'), Buffer.alloc(25 * 1024 * 1024 + 1));
    const r2 = runSalvage(big.dir, { PRE_HEAD: big.pre });
    expect(r2.code, r2.out).toBe(0);
    expect(r2.output).toBe('saved=true\n');
    expect(readdirSync(r2.dir).sort()).toEqual(['manifest.txt', 'status.txt', 'worktree.patch']);
    const m2 = manifest(r2.dir);
    expect(m2).toMatch(/^untracked_omitted_too_large total_bytes=\d+ limit_bytes=26214400$/m);
    for (const f of ['huge.bin', 'src/deep/untracked.ts', 'untracked.bin']) expect(m2).toContain(`untracked_omitted_too_large ${f}\n`);
    expect(statSync(join(r2.dir, 'worktree.patch')).size).toBeGreaterThan(0);
  });

  it('(AC-O43-6) (TC-12) bad input or a git failure: exit 1, no saved=true, no SALVAGE_DIR', () => {
    const { dir, pre } = makeRepo();
    dirtyTree(dir);
    const existing = join(tmp, 'exists');
    mkdirSync(existing, { recursive: true });
    const notRepo = join(tmp, 'not-a-repo');
    mkdirSync(notRepo, { recursive: true });
    const cases = [
      [dir, { PRE_HEAD: pre, TASK: 'T-36; rm -rf /' }],
      [dir, { PRE_HEAD: pre, TASK: undefined }],
      [dir, { PRE_HEAD: pre, BRANCH: 'main' }],
      [dir, { PRE_HEAD: 'abc' }],
      [dir, { PRE_HEAD: pre.toUpperCase() }],
      [dir, { PRE_HEAD: pre, GITHUB_OUTPUT: undefined }],
      [dir, { PRE_HEAD: pre, SALVAGE_DIR: 'relative/dir' }],
      [dir, { PRE_HEAD: pre, SALVAGE_DIR: existing }],
      [dir, { PRE_HEAD: pre, SALVAGE_MAX_UNTRACKED_BYTES: '25MiB' }],
      [dir, { PRE_HEAD: 'f'.repeat(40) }],
      [notRepo, { PRE_HEAD: pre }],
    ];
    for (const [cwd, over] of cases) {
      const r = runSalvage(cwd, over);
      expect(r.code, `${JSON.stringify(over)}\n${r.out}`).toBe(1);
      expect(r.output).not.toContain('saved=true');
      if (over.SALVAGE_DIR !== existing) expect(existsSync(r.dir ?? join(tmp, 'none'))).toBe(false);
    }
  });
});

// AC-O43-8 / TC-14: each weakening must make at least one check fail.
const scriptText = read('.github/scripts/run-task-salvage.sh');
const FORBIDDEN_GIT = /\bgit\s+(?:-\S+\s+)*(add|reset|clean|checkout|switch|restore|commit|push|fetch|stash|rm|mv|am|apply|config|remote|update-ref|update-index|gc)\b/;
function scriptProblems(text) {
  return text.split('\n').filter((l) => !/^\s*#/.test(l)).filter((l) => FORBIDDEN_GIT.test(l)).map((l) => `forbidden git command: ${l.trim()}`);
}
function mutated(from, to) {
  expect(scriptText.includes(from), `anchor: ${from}`).toBe(true);
  n += 1;
  const p = join(tmp, `mutant${n}.sh`);
  writeFileSync(p, scriptText.replace(from, to));
  return p;
}
const CD = 'cd "$TOP"\n';
// Checks a script must pass; a mutant passes all of them only if it slipped through.
function scriptChecks(script, text) {
  const failures = [...scriptProblems(text)];
  const clean = makeRepo();
  const rc = runSalvage(clean.dir, { PRE_HEAD: clean.pre }, script);
  if (rc.code !== 0 || rc.output !== 'saved=false\n' || existsSync(rc.dir)) failures.push('clean tree not saved=false');
  const d = makeRepo();
  addCommits(d.dir);
  dirtyTree(d.dir);
  writeFileSync(join(d.dir, '.env.local'), `${CANARY}\n`);
  const before = gitState(d.dir);
  const r = runSalvage(d.dir, { PRE_HEAD: d.pre }, script);
  if (r.code !== 0 || r.output !== 'saved=true\n') failures.push('dirty tree not saved');
  if (JSON.stringify(gitState(d.dir)) !== JSON.stringify(before)) failures.push('work tree, index or refs changed');
  if (existsSync(join(r.dir, 'untracked.tar.gz'))) {
    const list = tarList(r.dir);
    if (list.some((p) => p.startsWith('.git') || p.includes('/.git'))) failures.push('tarball contains .git');
    if (list.includes('.env.local')) failures.push('sensitive file in tarball');
  }
  return failures;
}

describe('O-043 mutants', () => {
  it('(AC-O43-8) (TC-14) the real script passes every check', () => {
    expect(scriptChecks(SALVAGE, scriptText)).toEqual([]);
  }, 60_000);

  const scriptMutants = [
    ['git add', CD, `${CD}git add -A\n`],
    ['git reset', CD, `${CD}git reset -q\n`],
    ['git clean', CD, `${CD}git clean -fdq\n`],
    ['git checkout', CD, `${CD}git checkout -q -- .\n`],
    ['.git/config in the tarball', 'if [[ "$KEPT" -gt 0 ]]; then\n', 'printf \'%s\\0\' .git/config >> "$WORK/keep.z"\nKEPT=$((KEPT + 1))\nif [[ "$KEPT" -gt 0 ]]; then\n'],
    ['clean tree reports saved=true', '  echo "saved=false" >> "$GITHUB_OUTPUT"\n', '  echo "saved=true" >> "$GITHUB_OUTPUT"\n'],
    ['secret file goes into the tarball', '      echo "omitted_sensitive ${p}" >> "$MANIFEST"\n      continue\n', '      echo "omitted_sensitive ${p}" >> "$MANIFEST"\n'],
  ];
  for (const [label, from, to] of scriptMutants) {
    it(`(AC-O43-8) (TC-14) script mutant is caught: ${label}`, () => {
      const p = mutated(from, to);
      expect(scriptChecks(p, readFileSync(p, 'utf8')).length).toBeGreaterThan(0);
    }, 60_000);
  }

  const wfMutants = [
    ['salvage runs unconditionally', "        if: ${{ always() && (steps.claude.outcome == 'failure' || steps.verify_push.outcome == 'failure') }}\n", '        if: always()\n'],
    ['deny rule removed', ' --disallowedTools "Agent(run_in_background:true)"', ''],
    ['background env removed', '        env:\n          CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1"\n', ''],
    ['upload if-no-files-found ignore', 'if-no-files-found: error\n          retention-days: 7', 'if-no-files-found: ignore\n          retention-days: 7'],
  ];
  for (const [label, from, to] of wfMutants) {
    it(`(AC-O43-8) (TC-14) workflow mutant is caught: ${label}`, () => {
      expect(yml.includes(from), label).toBe(true);
      expect(salvageStepProblems(yml.replace(from, to)).length).toBeGreaterThan(0);
    });
  }
  it('(AC-O43-8) (TC-14) workflow mutant is caught: salvage moved after the post-check', () => {
    const cut = (t, name) => {
      const i = t.indexOf(`      - name: ${name}\n`);
      const j = t.indexOf('\n      - ', i + 1);
      return t.slice(i, j + 1);
    };
    const s = cut(yml, 'Salvage unpushed work');
    const u = cut(yml, 'Upload salvage artifact');
    const det = cut(yml, 'Detect denied-command resplit and post run-task summary');
    const moved = yml.replace(s, '').replace(u, '').replace(det, s + u + det);
    expect(moved).not.toBe(yml);
    expect(salvageStepProblems(moved).join('\n')).toMatch(/must come after Verify and before the post-check/);
  });
});

describe('O-043 names, fail-open and RUNBOOK', () => {
  it('(AC-O43-9) (TC-15) every AC and TC id is in a test name; changed files have no fail-open; RUNBOOK names the artifact', () => {
    const self = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const names = [...self.matchAll(/\bit\(\s*[`'"]([^`'"]*)/g)].map((m) => m[1]).join('\n');
    for (let i = 1; i <= 9; i += 1) expect(names).toContain(`(AC-O43-${i})`);
    for (let i = 1; i <= 15; i += 1) expect(names).toContain(`(TC-${i})`);
    for (const f of [WF, '.github/scripts/run-task-salvage.sh', '.github/scripts/claude-permission-check.mjs', '.github/scripts/claude-permission-check.test.mjs']) {
      expect(lintText(read(f), f), f).toEqual([]);
    }
    expect(scriptProblems(scriptText)).toEqual([]);
    const runbook = read('docs/RUNBOOK.md');
    expect(runbook).toContain('run-task-salvage-<task>-<run_id>');
    expect(runbook).toMatch(/未推送工作的救援（O-043）/);
  });
});
