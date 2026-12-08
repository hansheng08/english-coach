// 分支變更範圍檢查（O-008）：變更檔只能落在任務單「檔案範圍」。fail-closed。
import {
  baseTaskId,
  branchId,
  failure,
  isMain,
  loadTasks,
  matchGlob,
  parseArgs,
  readText,
  runCli,
  success,
  tasksForBranch,
  usageFailure,
} from './task-file.mjs';
import { checkQaOwnership, isQaTestFile, parseCommitLog } from './qa-owner.mjs';

const TOOL = 'scope-check';

export function checkScope({ branch, tasks, changed, commits = null, allNonQa = false }) {
  const set = tasksForBranch(branch, tasks);
  if (set.length === 0) return [{ file: branch, line: 0, rule: 'SC-NOTASK', message: `找不到分支 ${branch} 對應的任務單` }];

  const parseFindings = set
    .filter((x) => !x.parsed.hasDo)
    .map((x) => ({ file: x.task.path, line: 1, rule: 'SC-PARSE', message: '任務單缺少「### 要做」，無法判斷檔案範圍' }));
  if (parseFindings.length > 0) return parseFindings;

  const files = changed.map((c) => c.trim()).filter((c) => c !== '');
  if (files.length === 0) return [{ file: branch, line: 0, rule: 'SC-EMPTY', message: '變更清單為空' }];

  const allow = [];
  const deny = [];
  for (const x of set) {
    allow.push(...x.parsed.allow, `docs/reports/${x.task.id}.md`, `docs/qa/mutants/${x.task.id}.json`);
    const base = baseTaskId(x.task.id);
    if (base !== null) allow.push(`docs/qa/mutants/${base}.json`);
    for (const p of x.parsed.deny) deny.push({ pattern: p, source: x.task.id });
  }

  const id = branchId(branch);
  if (id !== null) allow.push(`docs/qa/mutants/${id}.json`);

  const findings = [];
  files.forEach((f, i) => {
    if (isQaTestFile(f)) return;
    const denied = deny.find((d) => matchGlob(d.pattern, f));
    if (denied !== undefined) {
      findings.push({ file: f, line: i + 1, rule: 'SC-DENY', message: `符合範圍外 ${denied.pattern}（來自任務單 ${denied.source}）` });
    } else if (!allow.some((p) => matchGlob(p, f))) {
      findings.push({ file: f, line: i + 1, rule: 'SC-OUT', message: '不在任務單允許的檔案範圍內' });
    }
  });
  findings.push(...checkQaOwnership({ changed: files, commits, allNonQa }));
  return findings;
}

export function run(argv) {
  const rest = argv.filter((a) => a !== '--all-non-qa');
  if (argv.length - rest.length > 1) return usageFailure(TOOL, 'USAGE', 'duplicate option --all-non-qa');
  const args = parseArgs(rest, { options: ['branch', 'changed', 'commits', 'tasks-dir'], positional: false });
  if (!args.ok) return usageFailure(TOOL, 'USAGE', args.message);
  const { branch, changed } = args.values;
  if (branch === undefined || changed === undefined) {
    return usageFailure(
      TOOL,
      'USAGE',
      'usage: scope-check.mjs --branch <name> --changed <file-list.txt> [--commits <log.txt>] [--all-non-qa] [--tasks-dir <dir>]',
    );
  }
  const list = readText(changed);
  if (!list.ok) return usageFailure(TOOL, 'INPUT', list.message);
  let commits = null;
  const commitsPath = args.values.commits;
  if (commitsPath !== undefined) {
    const log = readText(commitsPath);
    if (!log.ok) return usageFailure(TOOL, 'INPUT', log.message);
    const parsed = parseCommitLog(log.text, commitsPath);
    if (parsed.errors.length > 0) {
      return failure(TOOL, parsed.errors.map((e) => ({ ...e, rule: 'INPUT', message: `${e.rule}: ${e.message}` })));
    }
    commits = parsed.commits;
  }
  const loaded = loadTasks(args.values['tasks-dir'] ?? 'docs/tasks');
  if (!loaded.ok) return usageFailure(TOOL, 'INPUT', loaded.message);
  const findings = checkScope({
    branch,
    tasks: loaded.tasks,
    changed: list.text.split(/\r?\n/),
    commits,
    allNonQa: rest.length !== argv.length,
  });
  return findings.length > 0 ? failure(TOOL, findings) : success(TOOL, [branch]);
}

if (isMain(import.meta.url)) runCli(TOOL, run);
