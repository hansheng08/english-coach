#!/usr/bin/env bash
# O-038 (ci-autorerun.yml): read one `ci` run (latest attempt number, event, fork,
# conclusion), the jobs of its FIRST attempt and the log of every job that did not
# end success / skipped, let tooling/ci-autorerun.mjs decide rerun / skip, and only
# on "rerun" POST rerun-failed-jobs exactly once. The shell never judges the logs
# (no failure markers here; ci-workflow-check freezes that).
# Evidence (stdout and job summary), one line:
#   ci-autorerun: run <id> attempt <n>: rerun (<marked jobs>) | skip (<reason>)
# Fail-closed: bad RUN_ID / REPO, any gh failure, bad JSON or an unexpected policy
# answer exits 1 and re-runs nothing. Never checks out or runs PR code; logs are
# only passed to the policy module, never printed.
# Env: RUN_ID REPO (GH_TOKEN for gh); optional TOOLING_DIR GH_BIN LOG_RETRY_SEC (tests).
set -euo pipefail

TOOLING_DIR="${TOOLING_DIR:-tooling}"
GH_BIN="${GH_BIN:-gh}"
RUN_ID="${RUN_ID:-}"
REPO="${REPO:-}"
LOG_TRIES=3
LOG_RETRY_SEC="${LOG_RETRY_SEC:-5}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

die() { echo "ci-autorerun: FAILED: $*" >&2; echo "::error::ci-autorerun: $*"; exit 1; }

[[ "$RUN_ID" =~ ^[1-9][0-9]*$ ]] || die "RUN_ID missing or not a positive integer"
[[ "$REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "REPO missing or invalid"
[[ "$LOG_RETRY_SEC" =~ ^[0-9]+$ ]] || die "LOG_RETRY_SEC must be an integer"

# Newer gh refuses to write logs that contain terminal escape sequences unless told to.
esc=()
gh_help="$("$GH_BIN" api --help 2>&1)" || die "gh api --help failed"
if [[ "$gh_help" == *--allow-escape-sequences* ]]; then esc=(--allow-escape-sequences); fi

"$GH_BIN" api "repos/${REPO}/actions/runs/${RUN_ID}" >"$WORK/run.json" || die "gh api run ${RUN_ID} failed"
"$GH_BIN" api "repos/${REPO}/actions/runs/${RUN_ID}/attempts/1/jobs?per_page=100" >"$WORK/jobs.json" \
  || die "gh api jobs of run ${RUN_ID} attempt 1 failed"

# need-logs.txt = "<job id> <index>" for every job whose conclusion is not success / skipped.
node -e '
const fs = require("node:fs");
const [runF, jobsF, repo, idsOut] = process.argv.slice(1);
const fail = (m) => { console.error("ci-autorerun: " + m); process.exit(1); };
const r = JSON.parse(fs.readFileSync(runF, "utf8"));
const j = JSON.parse(fs.readFileSync(jobsF, "utf8"));
if (r === null || typeof r !== "object" || !Number.isInteger(r.run_attempt)) fail("run has no run_attempt");
if (j === null || typeof j !== "object" || !Array.isArray(j.jobs)) fail("jobs page has no jobs");
if (Number.isInteger(j.total_count) && j.total_count > j.jobs.length) fail("more jobs than one page");
const lines = [];
j.jobs.forEach((x, k) => {
  if (x === null || typeof x !== "object" || !Number.isInteger(x.id) || x.id < 1) fail("job without id");
  if (x.conclusion !== "success" && x.conclusion !== "skipped") lines.push(`${x.id} ${k}`);
});
fs.writeFileSync(idsOut, lines.map((l) => `${l}\n`).join(""));
' "$WORK/run.json" "$WORK/jobs.json" "$REPO" "$WORK/need-logs.txt" || die "cannot read the run / jobs JSON"

while read -r jid idx; do
  [[ "$jid" =~ ^[1-9][0-9]*$ && "$idx" =~ ^[0-9]+$ ]] || die "bad job id line: $jid $idx"
  try=1
  until "$GH_BIN" api "${esc[@]}" "repos/${REPO}/actions/jobs/${jid}/logs" >"$WORK/log-$idx.txt"; do
    [[ "$try" -lt "$LOG_TRIES" ]] || die "gh api log of job ${jid} failed ${LOG_TRIES} times"
    echo "ci-autorerun: log of job ${jid} not readable yet (try ${try}/${LOG_TRIES}); retry in ${LOG_RETRY_SEC}s"
    sleep "$LOG_RETRY_SEC"
    try=$((try + 1))
  done
done <"$WORK/need-logs.txt"

# RunInput for the policy module (logs only for the jobs above; others null).
node -e '
const fs = require("node:fs");
const [runF, jobsF, repo, dir, out] = process.argv.slice(1);
const r = JSON.parse(fs.readFileSync(runF, "utf8"));
const j = JSON.parse(fs.readFileSync(jobsF, "utf8"));
const head = r.head_repository && typeof r.head_repository.full_name === "string" ? r.head_repository.full_name : null;
const jobs = j.jobs.map((x, k) => {
  const p = `${dir}/log-${k}.txt`;
  const steps = Array.isArray(x.steps) ? x.steps : [];
  return {
    name: x.name,
    conclusion: x.conclusion ?? null,
    failedSteps: steps.filter((s) => s && s.conclusion === "failure").map((s) => s.name),
    log: fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null,
  };
});
fs.writeFileSync(out, JSON.stringify({ id: r.id, event: r.event, sameRepo: head === repo, conclusion: r.conclusion ?? null, runAttempt: r.run_attempt, jobs }));
' "$WORK/run.json" "$WORK/jobs.json" "$REPO" "$WORK" "$WORK/input.json" || die "cannot build the policy input"

attempt="$(node -e 'process.stdout.write(String(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).run_attempt))' "$WORK/run.json")" \
  || die "cannot read run_attempt"
decision="$(node "$TOOLING_DIR/ci-autorerun.mjs" decide "$WORK/input.json")" || die "policy decide failed"

evidence() {
  echo "$1"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo "$1" >>"$GITHUB_STEP_SUMMARY"; fi
}

if [[ "$decision" =~ ^rerun\ ([A-Za-z0-9_.,-]+)$ ]]; then
  marked="${BASH_REMATCH[1]}"
  "$GH_BIN" api -X POST "repos/${REPO}/actions/runs/${RUN_ID}/rerun-failed-jobs" >/dev/null \
    || die "POST rerun-failed-jobs for run ${RUN_ID} failed (re-run by hand: Re-run failed jobs, not only ci-ok)"
  evidence "ci-autorerun: run ${RUN_ID} attempt ${attempt}: rerun (${marked})"
  exit 0
fi
[[ "$decision" =~ ^skip\ (.+)$ ]] || die "policy returned '${decision}'"
evidence "ci-autorerun: run ${RUN_ID} attempt ${attempt}: skip (${BASH_REMATCH[1]})"
