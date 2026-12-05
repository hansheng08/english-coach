// O-046: classify a failed `vitest run --reporter=json` and print what failed.
// Fail-closed: only category OK exits 0 (and prints nothing); everything else exits 1.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PREFIX = 'vitest-fail-summary:';
const MAX_ENTRIES = 20;
const MAX_MESSAGE = 300;
const UNHANDLED_LINES = 25;
const TAIL_LINES = 20;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const stripAnsi = (s) => String(s ?? '').replace(ANSI, '');

function firstLine(message) {
  const line = stripAnsi(message)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '');
  return (line ?? '').slice(0, MAX_MESSAGE);
}

function relName(name, root) {
  const n = String(name ?? '').replaceAll('\\', '/');
  const r = `${String(root).replaceAll('\\', '/').replace(/\/+$/, '')}/`;
  return n.startsWith(r) ? n.slice(r.length) : n;
}

const isReport = (r) => r !== null && typeof r === 'object' && !Array.isArray(r) && Array.isArray(r.testResults);
const count = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function logLines(logText) {
  const lines = stripAnsi(logText).split(/\r?\n/);
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

const tailLines = (logText) => (logText == null ? [] : logLines(logText).slice(-TAIL_LINES));

function unhandledExcerpt(logText) {
  if (logText == null) return ['(no log provided)'];
  const lines = logLines(logText);
  const at = lines.findIndex((l) => l.includes('Unhandled Errors'));
  return at >= 0 ? lines.slice(at, at + UNHANDLED_LINES) : lines.slice(-TAIL_LINES);
}

function failureEntries(report, root) {
  const entries = [];
  for (const file of report.testResults) {
    const rel = relName(file?.name, root);
    const failedAsserts = (file?.assertionResults ?? []).filter((a) => a?.status === 'failed');
    for (const a of failedAsserts) {
      const name = Array.isArray(a.ancestorTitles) ? [...a.ancestorTitles, a.title].join(' > ') : String(a.fullName ?? a.title ?? '');
      const msg = firstLine((a.failureMessages ?? [])[0]);
      entries.push([`${PREFIX} TEST_FAILED ${rel} > ${name}`, `  ${msg}`]);
    }
    if (failedAsserts.length === 0 && file?.status === 'failed') {
      entries.push([`${PREFIX} TEST_FAILED ${rel} (suite) ${firstLine(file.message)}`]);
    }
  }
  return entries;
}

export function classify({ exitCode, report, logText, reportReason, root = repoRoot }) {
  if (!isReport(report)) {
    const reason = reportReason ?? 'report is not an object with a testResults array';
    return { category: 'NO_REPORT', lines: [`${PREFIX} NO_REPORT ${reason}`, ...tailLines(logText)] };
  }
  const suiteFailed = count(report.numFailedTestSuites) > 0 || report.testResults.some((f) => f?.status === 'failed');
  const hasFailure = () => report.success === false || count(report.numFailedTests) > 0 || suiteFailed;
  const failed = hasFailure();
  if (failed) {
    const entries = failureEntries(report, root);
    const lines = entries.slice(0, MAX_ENTRIES).flat();
    if (entries.length === 0) lines.push(`${PREFIX} TEST_FAILED report shows failures but no failed test was listed`);
    if (entries.length > MAX_ENTRIES) lines.push(`${PREFIX} ... and ${entries.length - MAX_ENTRIES} more`);
    return { category: 'TEST_FAILED', lines };
  }
  if (exitCode !== 0) {
    return {
      category: 'UNHANDLED_ERROR',
      lines: [`${PREFIX} UNHANDLED_ERROR vitest exit ${exitCode}, report shows no failed test`, ...unhandledExcerpt(logText)],
    };
  }
  return { category: 'OK', lines: [] };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i];
    if (k !== '--results' && k !== '--exit' && k !== '--log') return { error: `unknown argument ${k}` };
    const v = argv[i + 1];
    if (v === undefined) return { error: `missing value for ${k}` };
    opts[k.slice(2)] = v;
  }
  if (opts.results === undefined) return { error: 'missing --results' };
  if (opts.exit === undefined || !/^\d+$/.test(opts.exit)) return { error: '--exit must be a non-negative integer' };
  return { opts: { results: opts.results, exit: Number(opts.exit), log: opts.log } };
}

function loadReport(path, readFile) {
  let text;
  try {
    text = readFile(path);
  } catch {
    return { reportReason: 'report file not found or unreadable' };
  }
  if (text.trim() === '') return { reportReason: 'report file is empty' };
  try {
    return { report: JSON.parse(text) };
  } catch {
    return { reportReason: 'report is not valid JSON' };
  }
}

export function run(argv, io = {}) {
  const out = io.out ?? ((s) => process.stdout.write(`${s}\n`));
  const errOut = io.err ?? ((s) => process.stderr.write(`${s}\n`));
  const readFile = io.readFile ?? ((p) => readFileSync(p, 'utf8'));
  try {
    const parsed = parseArgs(argv);
    if (parsed.error !== undefined) {
      errOut(`${PREFIX} ERROR ${parsed.error}`);
      return 1;
    }
    const { opts } = parsed;
    let logText;
    if (opts.log !== undefined) {
      try {
        logText = readFile(opts.log);
      } catch {
        logText = '(log file unreadable)';
      }
    }
    const loaded = loadReport(opts.results, readFile);
    const result = classify({ exitCode: opts.exit, report: loaded.report, reportReason: loaded.reportReason, logText, root: io.root ?? repoRoot });
    for (const line of result.lines) out(line);
    return result.category === 'OK' ? 0 : 1;
  } catch (e) {
    try {
      errOut(`${PREFIX} ERROR internal error: ${firstLine(e instanceof Error ? e.message : e)}`);
    } catch {
      // nothing more to report
    }
    return 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
