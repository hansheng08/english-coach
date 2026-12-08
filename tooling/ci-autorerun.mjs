// PR 的 CI 因本機 Supabase 綁埠失敗（kind=port-bind）時是否自動重跑（O-038）。純函式、fail-closed：判不出來一律不重跑。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const START_STEPS = Object.freeze([
  'Start local Supabase',
  'Start local Supabase for pnpm db:test',
  'Verify local Supabase, Auth (signup off), functions health, ADR-009 (1)(2), ADR-010 keys',
]);

const MARK_HEAD = 'supabase-start: FAILED: after ';
const MARK_KIND = 'kind=port-bind';

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';

export function isMarkedJob(job) {
  if (!isObj(job) || job.conclusion !== 'failure') return false;
  if (!Array.isArray(job.failedSteps) || !isStr(job.log)) return false;
  if (!job.failedSteps.some((s) => START_STEPS.includes(s))) return false;
  return job.log.split(/\r?\n/).some((line) => line.includes(MARK_HEAD) && line.includes(MARK_KIND));
}

function validJob(j) {
  return (
    isObj(j) &&
    isStr(j.name) &&
    (j.conclusion === null || isStr(j.conclusion)) &&
    Array.isArray(j.failedSteps) &&
    j.failedSteps.every(isStr) &&
    (j.log === null || isStr(j.log))
  );
}

function validRun(r) {
  return (
    isObj(r) &&
    Number.isInteger(r.id) &&
    isStr(r.event) &&
    typeof r.sameRepo === 'boolean' &&
    (r.conclusion === null || isStr(r.conclusion)) &&
    Number.isInteger(r.runAttempt) &&
    r.runAttempt > 0 &&
    Array.isArray(r.jobs) &&
    r.jobs.every(validJob)
  );
}

const skip = (reason) => ({ rerun: false, reason });

export function decideAutoRerun(run) {
  if (!validRun(run)) return skip('bad-input');
  if (run.event !== 'pull_request') return skip(`event is ${run.event}, not pull_request`);
  if (!run.sameRepo) return skip('run is from a fork');
  if (run.conclusion !== 'failure') return skip(`run conclusion is ${String(run.conclusion)}, not failure`);
  if (run.runAttempt !== 1) return skip(`run_attempt is ${String(run.runAttempt)}, not 1`);

  const marked = run.jobs.filter(isMarkedJob);
  if (marked.length === 0) return skip('no job failed with kind=port-bind in a start step');
  const markedNames = new Set(marked.map((j) => j.name));
  const e2eMarked = markedNames.has('e2e');

  const failing = run.jobs.filter((j) => j.conclusion !== 'success' && j.conclusion !== 'skipped');
  for (const j of failing) {
    if (j.log === null) return skip(`log of ${j.name} is not readable`);
  }
  for (const j of failing) {
    if (markedNames.has(j.name) || j.name === 'ci-ok') continue;
    if (j.name === 'taskcheck' && e2eMarked) continue;
    return skip(`other failure: ${j.name} (${String(j.conclusion)})`);
  }
  return { rerun: true, markedJobs: [...markedNames].sort() };
}

function parseRun(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    return { ok: false, message: `cannot read ${path}: ${e instanceof Error ? e.message : String(e)}` };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, message: `invalid JSON in ${path}` };
  }
}

export function run(argv) {
  if (argv.length !== 2 || argv[0] !== 'decide') {
    return { code: 2, stdout: '', stderr: 'ci-autorerun: usage: ci-autorerun.mjs decide <run.json>\n' };
  }
  const parsed = parseRun(argv[1] ?? '');
  if (!parsed.ok) return { code: 2, stdout: '', stderr: `ci-autorerun: ${parsed.message}\n` };
  if (!validRun(parsed.value)) return { code: 2, stdout: '', stderr: 'ci-autorerun: input does not match RunInput\n' };
  const d = decideAutoRerun(parsed.value);
  const stdout = d.rerun ? `rerun ${d.markedJobs.join(',')}\n` : `skip ${d.reason}\n`;
  return { code: 0, stdout, stderr: '' };
}

const entry = process.argv[1];
if (typeof entry === 'string' && entry !== '' && import.meta.url === pathToFileURL(resolve(entry)).href) {
  let result;
  try {
    result = run(process.argv.slice(2));
  } catch (e) {
    result = { code: 2, stdout: '', stderr: `ci-autorerun: unexpected error: ${e instanceof Error ? e.message : String(e)}\n` };
  }
  if (result.stdout !== '') process.stdout.write(result.stdout);
  if (result.stderr !== '') process.stderr.write(result.stderr);
  process.exitCode = result.code;
}
