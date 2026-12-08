#!/usr/bin/env bash
# O-036: cases for run-task-validate-dispatch.sh and the gate job shape.
# No network: gh is a fake that writes a fixture or exits 1.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
SCRIPT="$HERE/run-task-validate-dispatch.sh"
WF="$HERE/../workflows/claude-run-task.yml"
TOOLING="$REPO/tooling"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/o036-test.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
FAIL=0
FAILS=()
ok() { echo "CASE OK: $*"; }
bad() { echo "CASE FAIL: $*"; FAIL=1; FAILS+=("$*"); }

# Fake `gh` must win over any real gh, but `node` and `jq` must stay visible.
# Do not reduce PATH to /usr/bin:/bin: GitHub-hosted runners (after setup-node)
# put `node` in the toolcache, not in /usr/bin (CI run 46462349599,
# job 142001934935: "node: command not found" on the gh-payload case).
sandbox_path() { printf '%s' "$WORK/bin:${PATH}"; }

HEADER='| 編號 | 標題 | 依賴 | AC／NFR | 相關 Q | 驗收方式（共通驗收以外） | QA | 狀態 | 分支 | PR |'
SEP='|---|---|---|---|---|---|---|---|---|---|'
DONE='完成（2026-11-24 合併）'
row() { printf '| %s | t | %s | — | — | v | 免 QA | %s | task/%s | — |\n' "$1" "$2" "$3" "$1"; }

write_table() {
  local dest="$1"
  shift
  {
    echo '# TASKS'
    echo
    echo "$HEADER"
    echo "$SEP"
    for r in "$@"; do
      printf '%s\n' "$r"
    done
  } > "$dest"
}

# run_script writes stdout/stderr/reason and sets EC.
run_script() {
  local reason_out="$WORK/github_output"
  : > "$reason_out"
  set +e
  env -i PATH="$PATH" \
    TASK="${TASK:-}" \
    GITHUB_RUN_ID="${GITHUB_RUN_ID:-20}" \
    GITHUB_REPOSITORY="${GITHUB_REPOSITORY:-}" \
    GH_TOKEN="${GH_TOKEN:-}" \
    TOOLING_DIR="${TOOLING_DIR:-$TOOLING}" \
    TASKS_MD="${TASKS_MD:-}" \
    RUNS_FILE="${RUNS_FILE:-}" \
    GITHUB_OUTPUT="$reason_out" \
    bash "$SCRIPT" > "$WORK/o" 2> "$WORK/e"
  EC=$?
  set -e
  REASON=""
  if [[ -s "$reason_out" ]]; then
    REASON="$(sed -n 's/^reason=//p' "$reason_out" | tail -n 1)"
  fi
}

# --- function-level cases via the script ---
write_table "$WORK/ok.md" "$(row O-001 '—' "$DONE")" "$(row O-050 O-001 待派工)"
printf '%s\n' '[]' > "$WORK/no-runs.json"
TASK=O-050 TASKS_MD="$WORK/ok.md" RUNS_FILE="$WORK/no-runs.json" GITHUB_RUN_ID=20 run_script
if [[ "$EC" -eq 0 && "$REASON" == "none" && ! -s "$WORK/e" ]]; then
  ok "(AC-O36-2) (TC-7) completed prereq, no other runs, exit 0"
else
  bad "(AC-O36-2) (TC-7) exit=${EC} reason=${REASON}"; cat "$WORK/e"
fi

write_table "$WORK/missing.md" "$(row O-001 '—' "$DONE")"
TASK=O-050 TASKS_MD="$WORK/missing.md" RUNS_FILE="$WORK/no-runs.json" run_script
if [[ "$EC" -eq 1 && "$REASON" == "missing_tasks_row" ]] && grep -q missing_tasks_row "$WORK/e"; then
  ok "(AC-O36-3) (TC-8) missing O row"
else
  bad "(AC-O36-3) (TC-8) exit=${EC} reason=${REASON}"; cat "$WORK/e"
fi

write_table "$WORK/parent.md" "$(row O-050 '—' 待派工)"
TASK=O-050-fix1 TASKS_MD="$WORK/parent.md" RUNS_FILE="$WORK/no-runs.json" run_script
if [[ "$EC" -eq 0 && "$REASON" == "none" ]]; then
  ok "(AC-O36-3) (TC-9) fix ticket uses parent row"
else
  bad "(AC-O36-3) (TC-9) exit=${EC} reason=${REASON}"; cat "$WORK/e"
fi

write_table "$WORK/prereq.md" "$(row O-001 '—' 待派工)" "$(row O-050 O-001 待派工)"
TASK=O-050 TASKS_MD="$WORK/prereq.md" RUNS_FILE="$WORK/no-runs.json" run_script
if [[ "$EC" -eq 1 && "$REASON" == "prereq_unmerged" ]] && grep -q O-001 "$WORK/e"; then
  ok "(AC-O36-2) (TC-5) prereq not merged"
else
  bad "(AC-O36-2) (TC-5) exit=${EC} reason=${REASON}"; cat "$WORK/e"
fi

printf '%s\n' '[{"id":10,"status":"in_progress","name":"run-task O-050","display_title":"run-task O-050"}]' > "$WORK/dup.json"
TASK=O-050 TASKS_MD="$WORK/ok.md" RUNS_FILE="$WORK/dup.json" GITHUB_RUN_ID=20 run_script
if [[ "$EC" -eq 1 && "$REASON" == "duplicate_run" ]]; then
  ok "(AC-O36-4) (TC-11) larger run id is rejected"
else
  bad "(AC-O36-4) (TC-11) exit=${EC} reason=${REASON}"; cat "$WORK/e"
fi

TASK=O-050 TASKS_MD="$WORK/ok.md" RUNS_FILE="$WORK/dup.json" GITHUB_RUN_ID=10 run_script
if [[ "$EC" -eq 0 && "$REASON" == "none" ]]; then
  ok "(AC-O36-4) (TC-11) smaller run id wins"
else
  bad "(AC-O36-4) (TC-11) smaller exit=${EC} reason=${REASON}"; cat "$WORK/e"
fi

write_table "$WORK/pipe.md" "$(row O-050 '—' "$DONE" | sed 's/| t |/| a \\| b |/')"
# The row helper doesn't do escaped pipes well; write explicitly.
{
  echo '# TASKS'
  echo
  echo "$HEADER"
  echo "$SEP"
  echo "| O-050 | a \\| b | — | — | — | v | 免 QA | ${DONE} | task/O-050 | — |"
} > "$WORK/pipe.md"
TASK=O-050 TASKS_MD="$WORK/pipe.md" RUNS_FILE="$WORK/no-runs.json" run_script
if [[ "$EC" -eq 0 && "$REASON" == "none" ]]; then
  ok "(AC-O36-1) (TC-1) escaped pipe in the title cell"
else
  bad "(AC-O36-1) (TC-1) exit=${EC} reason=${REASON}"; cat "$WORK/e"
fi

# gh api failure is fail-closed (treated as duplicate_run).
mkdir -p "$WORK/bin"
if ! command -v node >/dev/null; then
  echo "run-task-validate-dispatch-test: node is not on PATH" >&2
  exit 1
fi
if ! env -i PATH="$(sandbox_path)" node -e 'process.exit(0)' >/dev/null; then
  echo "run-task-validate-dispatch-test: sandbox PATH cannot find node" >&2
  exit 1
fi
printf '%s\n' '#!/bin/bash' 'echo "api down" >&2' 'exit 1' > "$WORK/bin/gh"
chmod +x "$WORK/bin/gh"
: > "$WORK/github_output"
set +e
env -i PATH="$(sandbox_path)" TASK=O-050 GITHUB_RUN_ID=20 \
  GITHUB_REPOSITORY=hansheng08/english-coach GH_TOKEN=x \
  TOOLING_DIR="$TOOLING" TASKS_MD="$WORK/ok.md" GITHUB_OUTPUT="$WORK/github_output" \
  bash "$SCRIPT" > "$WORK/o" 2> "$WORK/e"
EC=$?
set -e
REASON="$(sed -n 's/^reason=//p' "$WORK/github_output" | tail -n 1)"
if [[ "$EC" -eq 1 && "$REASON" == "duplicate_run" ]]; then
  ok "(AC-O36-4) listing runs fails closed"
else
  bad "(AC-O36-4) gh failure exit=${EC} reason=${REASON}"; cat "$WORK/e"
fi

# Fake gh returns a well-shaped list; the check should see the older run.
printf '%s\n' '#!/bin/bash' "cat <<'JSON'" '{"workflow_runs":[{"id":10,"status":"queued","name":"run-task O-050","display_title":"run-task O-050"}]}' 'JSON' > "$WORK/bin/gh"
chmod +x "$WORK/bin/gh"
: > "$WORK/github_output"
set +e
env -i PATH="$(sandbox_path)" TASK=O-050 GITHUB_RUN_ID=20 \
  GITHUB_REPOSITORY=hansheng08/english-coach GH_TOKEN=x \
  TOOLING_DIR="$TOOLING" TASKS_MD="$WORK/ok.md" GITHUB_OUTPUT="$WORK/github_output" \
  bash "$SCRIPT" > "$WORK/o" 2> "$WORK/e"
EC=$?
set -e
REASON="$(sed -n 's/^reason=//p' "$WORK/github_output" | tail -n 1)"
if [[ "$EC" -eq 1 && "$REASON" == "duplicate_run" ]]; then
  ok "(AC-O36-4) (TC-13) gh api payload, larger id rejected"
else
  bad "(AC-O36-4) gh payload exit=${EC} reason=${REASON}"; cat "$WORK/e"
fi

# Missing inputs.
: > "$WORK/github_output"
set +e
env -i PATH="$PATH" bash "$SCRIPT" > "$WORK/o" 2> "$WORK/e"
EC=$?
set -e
if [[ "$EC" -eq 1 ]]; then ok "(AC-O36-1) missing env fails closed"; else bad "(AC-O36-1) missing env exit=${EC}"; fi

# --- workflow shape (AC-O36-5, AC-O36-6, TC-14, TC-15, TC-18) ---
if grep -q '^run-name: run-task ${{ github.event.client_payload.task }}$' "$WF"; then
  ok "(AC-O36-5) (TC-14) frozen run-name"
else
  bad "(AC-O36-5) (TC-14) run-name"
fi
if grep -q '^    needs: gate$' "$WF"; then
  ok "(AC-O36-5) (TC-14) run-task needs gate"
else
  bad "(AC-O36-5) (TC-14) needs gate"
fi
# Task-level group must be job-level, not workflow-level.
if grep -q '^concurrency:$' "$WF" \
  && awk 'BEGIN{p=0} /^concurrency:$/{p=1;next} p && /^  group: claude-run-task-run-\$\{\{ github\.run_id \}\}$/{found=1} p && /^[^ ]/{p=0} END{exit found?0:1}' "$WF"
then
  ok "(AC-O36-5) (TC-14) top-level concurrency is per run id"
else
  bad "(AC-O36-5) (TC-14) top-level concurrency"
fi
if awk 'BEGIN{p=0} /^    concurrency:$/{p=1;next} p && /^      group: claude-run-task-\$\{\{ github\.event\.client_payload\.task \}\}$/{found=1} p && /^  [a-z]/{p=0} END{exit found?0:1}' "$WF"
then
  ok "(AC-O36-5) (TC-14) run-task job keeps the task concurrency group"
else
  bad "(AC-O36-5) (TC-14) job concurrency"
fi

# Extract the gate job (from "  gate:" to end).
awk 'BEGIN{p=0} /^  gate:/{p=1} p{print}' "$WF" > "$WORK/gate.yml"
if grep -q '^    concurrency:' "$WORK/gate.yml"; then
  bad "(AC-O36-5) (TC-14) gate has concurrency"
else
  ok "(AC-O36-5) (TC-14) gate has no concurrency"
fi
if grep -q 'persist-credentials: false' "$WORK/gate.yml"; then
  ok "(AC-O36-5) persist-credentials remains false on the gate checkout"
else
  bad "(AC-O36-5) gate checkout persist-credentials"
fi
if grep -q 'run-task-validate-dispatch.sh' "$WORK/gate.yml" \
  && grep -q 'RUNNER_TEMP}/trusted/.github/scripts/run-task-validate-dispatch.sh' "$WORK/gate.yml"
then
  ok "(AC-O36-5) dispatch check runs from the trusted copy"
else
  bad "(AC-O36-5) dispatch script path"
fi
if grep -q 'if: failure()' "$WORK/gate.yml"; then
  ok "(AC-O36-6) (TC-15) gate Notify runs only on failure"
else
  bad "(AC-O36-6) (TC-15) gate Notify condition"
fi
if grep -Eq "outcome['\"]?[[:space:]]*[:=][[:space:]]*['\"]?success" "$WORK/gate.yml"; then
  bad "(AC-O36-6) (TC-15) gate job text mentions a successful outcome"
else
  ok "(AC-O36-6) (TC-15) gate job does not announce completion"
fi
if grep -q 'continue-on-error:' "$WORK/gate.yml" || grep -Eq '\|\|[[:space:]]*true' "$SCRIPT"
then
  bad "(AC-O36-8) (TC-18) unexpected fail-open"
else
  ok "(AC-O36-8) (TC-18) no fail-open in the new script or gate job"
fi

# Mutant: a version that treats a gh failure as "no runs" would exit 0
# against the down fixture; the real script must not.
printf '%s\n' '#!/bin/bash' 'echo "api down" >&2' 'exit 1' > "$WORK/bin/gh"
chmod +x "$WORK/bin/gh"
set +e
env -i PATH="$(sandbox_path)" TASK=O-050 GITHUB_RUN_ID=20 \
  GITHUB_REPOSITORY=hansheng08/english-coach GH_TOKEN=x \
  TOOLING_DIR="$TOOLING" TASKS_MD="$WORK/ok.md" GITHUB_OUTPUT="$WORK/github_output" \
  bash "$SCRIPT" > /dev/null 2>&1
EC=$?
set -e
if [[ "$EC" -eq 1 ]]; then
  ok "(AC-O36-7) (TC-16) gh failure does not pass"
else
  bad "(AC-O36-7) (TC-16) gh failure was treated as success"
fi

if [[ "$FAIL" -ne 0 ]]; then
  echo "run-task-validate-dispatch-test: FAILED"
  joined="$(printf '%s; ' "${FAILS[@]}")"
  printf '::error title=pushguard tests::run-task-validate-dispatch-test failed: %s\n' "${joined%; }"
  exit 1
fi
echo "run-task-validate-dispatch-test: OK"
