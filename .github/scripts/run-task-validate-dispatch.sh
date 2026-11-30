#!/usr/bin/env bash
# O-036: "Validate dispatch" step of the gate job in claude-run-task.yml.
# Inputs are environment variables only (never command-line arguments):
#   TASK, GITHUB_RUN_ID, GITHUB_REPOSITORY, GH_TOKEN or GITHUB_TOKEN,
#   TOOLING_DIR (absolute path to the trusted tooling copy),
#   TASKS_MD (default docs/TASKS.md).
# Optional: GITHUB_OUTPUT (writes reason=), RUNS_FILE (pre-written run list
# for tests; when unset the script lists this workflow's runs via gh api).
# Exit 0: no problems. Exit 1: at least one problem; reason codes and
# messages go to stderr. The raw TASK value is never printed.
set -euo pipefail
export LC_ALL=C

write_reason() {
  local reason="$1"
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
    printf 'reason=%s\n' "$reason" >> "${GITHUB_OUTPUT}"
  fi
}

# reason and a short message; never includes the raw TASK string.
fail() {
  local reason="$1"
  local message="$2"
  printf 'run-task-validate-dispatch: %s: %s\n' "$reason" "$message" >&2
  write_reason "$reason"
  exit 1
}

if [[ -z "${TOOLING_DIR:-}" ]]; then
  fail tasks_table_invalid 'TOOLING_DIR is unset'
fi
if [[ ! -f "${TOOLING_DIR}/dispatch-validate.mjs" ]]; then
  fail tasks_table_invalid 'dispatch-validate.mjs not found under TOOLING_DIR'
fi
if [[ -z "${TASK-}" ]]; then
  fail missing_tasks_row 'TASK is unset or empty'
fi
if [[ -z "${GITHUB_RUN_ID:-}" ]]; then
  fail duplicate_run 'GITHUB_RUN_ID is unset'
fi

TASKS_MD="${TASKS_MD:-docs/TASKS.md}"
if [[ ! -f "${TASKS_MD}" ]]; then
  fail tasks_table_invalid 'docs/TASKS.md is not readable at the expected path'
fi

WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/o036-dispatch.XXXXXX")"
cleanup() { rm -rf "${WORKDIR}"; }
trap cleanup EXIT

if [[ -n "${RUNS_FILE:-}" ]]; then
  if [[ ! -f "${RUNS_FILE}" ]]; then
    fail duplicate_run 'RUNS_FILE is set but not readable'
  fi
  cp "${RUNS_FILE}" "${WORKDIR}/runs.json"
else
  if [[ -z "${GITHUB_REPOSITORY:-}" ]]; then
    fail duplicate_run 'GITHUB_REPOSITORY is unset'
  fi
  if [[ -z "${GH_TOKEN:-}${GITHUB_TOKEN:-}" ]]; then
    fail duplicate_run 'GH_TOKEN and GITHUB_TOKEN are both unset'
  fi
  export GH_TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
  # Fail-closed: if the list call fails we cannot prove this is not a duplicate.
  if ! gh api \
    -H "Accept: application/vnd.github+json" \
    "/repos/${GITHUB_REPOSITORY}/actions/workflows/claude-run-task.yml/runs?per_page=100" \
    > "${WORKDIR}/api.json"
  then
    fail duplicate_run 'failed to list workflow runs'
  fi
  if ! jq -e '.workflow_runs | map({id, status, name, display_title})' \
    < "${WORKDIR}/api.json" > "${WORKDIR}/runs.json"
  then
    fail duplicate_run 'run list JSON is not in the expected shape'
  fi
fi

export TASKS_MD
export RUNS_JSON="${WORKDIR}/runs.json"
export DISPATCH_MODULE="${TOOLING_DIR}/dispatch-validate.mjs"

set +e
node --input-type=module <<'JS' 2> "${WORKDIR}/err"
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { dispatchProblems } = await import(pathToFileURL(process.env.DISPATCH_MODULE).href);
const tasksMdText = readFileSync(process.env.TASKS_MD, 'utf8');
const runs = JSON.parse(readFileSync(process.env.RUNS_JSON, 'utf8'));
const currentRunId = Number(process.env.GITHUB_RUN_ID);
if (!Number.isInteger(currentRunId)) {
  console.error('duplicate_run: GITHUB_RUN_ID is not an integer');
  process.exit(1);
}
if (!Array.isArray(runs)) {
  console.error('duplicate_run: run list is not an array');
  process.exit(1);
}
const problems = dispatchProblems({
  taskId: process.env.TASK,
  tasksMdText,
  currentRunId,
  runs,
});
for (const p of problems) console.error(p);
process.exit(problems.length === 0 ? 0 : 1);
JS
ec=$?
set -e

if [[ "$ec" -eq 0 ]]; then
  write_reason none
  exit 0
fi

if [[ ! -s "${WORKDIR}/err" ]]; then
  fail duplicate_run 'dispatch check failed with no problem text'
fi
# Forward every problem line, then record the first reason code.
exec 3< "${WORKDIR}/err"
first=""
while IFS= read -r line <&3; do
  printf '%s\n' "$line" >&2
  if [[ -z "$first" ]]; then first="$line"; fi
done
exec 3<&-
reason="${first%%:*}"
case "$reason" in
  tasks_table_invalid | missing_tasks_row | prereq_unmerged | duplicate_run) ;;
  *) reason=tasks_table_invalid ;;
esac
write_reason "$reason"
exit 1
