// O-034: static check of the "merge origin/main" step in claude-run-task.yml.
// The step must sit after "Check out existing task branch" and before
// "Run Claude Code", run only the script from the trusted root, and never be
// fail-open. Reads workflow text only; Node built-ins only; never throws.
import { stepsOf } from './trusted-scripts.mjs';

export const MERGE_STEP = 'Merge origin/main into existing task branch';
const CHECKOUT = 'Check out existing task branch';
const CLAUDE = 'Run Claude Code';
const ROOT = String.raw`(?:\$\{RUNNER_TEMP\}|\$RUNNER_TEMP|\$\{\{\s*runner\.temp\s*\}\})\/trusted`;
const SCRIPT_RE = new RegExp(`${ROOT}\\/\\.github\\/scripts\\/run-task-merge-main\\.sh`);
const ROOT_PATH_RE = new RegExp(`${ROOT}\\/(?:\\.github\\/scripts|tooling)`, 'g');
const REPO_PATH_RE = /\.github\/scripts|\btooling\b/;

/** [] = ok. One line per problem. Never throws. */
export function mergeMainStepProblems(yml) {
  if (typeof yml !== 'string' || yml.trim() === '') return ['workflow text is empty or not a string'];
  const steps = stepsOf(yml);
  if (steps === null) return ['steps not found in the workflow'];
  const merges = steps.filter((s) => s.name === MERGE_STEP);
  const checkout = steps.find((s) => s.name === CHECKOUT);
  const claude = steps.find((s) => s.name === CLAUDE);
  const problems = [];
  if (merges.length !== 1) problems.push(`"${MERGE_STEP}" must appear exactly once (found ${String(merges.length)})`);
  if (!checkout) problems.push(`"${CHECKOUT}" step is missing`);
  if (!claude) problems.push(`"${CLAUDE}" step is missing`);
  const step = merges[0];
  if (!step) return problems;
  if (checkout && step.index <= checkout.index) problems.push(`"${MERGE_STEP}" must come after "${CHECKOUT}"`);
  if (claude && step.index >= claude.index) problems.push(`"${MERGE_STEP}" must come before "${CLAUDE}"`);
  if (/continue-on-error\s*:/.test(step.text)) problems.push(`"${MERGE_STEP}" must not have continue-on-error`);
  if (!SCRIPT_RE.test(step.text)) problems.push(`"${MERGE_STEP}" must run run-task-merge-main.sh from the trusted root`);
  if (REPO_PATH_RE.test(step.text.replace(ROOT_PATH_RE, ''))) {
    problems.push(`"${MERGE_STEP}" references work-tree .github/scripts or tooling`);
  }
  return problems;
}
