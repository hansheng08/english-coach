#!/usr/bin/env bash
# Asserted cases for ci-autorerun.sh (O-038, AC-O38-6, TC-13..TC-15) with the REAL
# tooling/ci-autorerun.mjs and a fake `gh` (zero network). Each case checks the exit
# code, how many times rerun-failed-jobs was POSTed and the evidence line. Mutants of
# ci-autorerun.sh must be killed (AC-O38-9, TC-18).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAIL=0
CASES=0
KILLED=0
REPO=hansheng08/english-coach
MARK='supabase-start: FAILED: after 3 attempt(s), kind=port-bind: attempts exhausted'
TC_STEP='Start local Supabase for pnpm db:test'

mkdir -p "$WORK/bin"
cat > "$WORK/bin/gh" <<'GH'
#!/usr/bin/env bash
# fake gh: GET answers from $D/<run|jobs|log-ID> (+ <name>.code, log-ID.fails = fail N times first);
# POST appends to $D/posts. `api --help` prints $D/help.
echo "$*" >> "$D/calls"
[[ "${1-}" == "api" ]] || exit 2
shift
if [[ "${1-}" == "--help" ]]; then cat "$D/help"; exit 0; fi
if [[ "${1-}" == "--allow-escape-sequences" ]]; then shift; fi
if [[ "${1-}" == "-X" ]]; then
  [[ -f "$D/post.code" ]] && exit "$(cat "$D/post.code")"
  echo "$*" >> "$D/posts"; echo '{}'; exit 0
fi
case "$1" in
  */actions/runs/*/attempts/1/jobs\?per_page=100) f=jobs ;;
  */actions/runs/[0-9]*) f=run ;;
  */actions/jobs/*/logs) f="log-$(sed -E 's#.*/jobs/([0-9]+)/logs#\1#' <<<"$1")" ;;
  *) exit 3 ;;
esac
[[ -f "$D/$f.code" ]] && { echo "HTTP 502: fake" >&2; exit "$(cat "$D/$f.code")"; }
if [[ -f "$D/$f.fails" ]]; then n="$(cat "$D/$f.fails")"; if [[ "$n" -gt 0 ]]; then echo $((n - 1)) > "$D/$f.fails"; exit 1; fi; fi
[[ -f "$D/$f" ]] || exit 4
cat "$D/$f"
GH
chmod +x "$WORK/bin/gh"

# setup <run_attempt> <event> [head repo] ; then job lines via add_job
setup() {
  rm -rf "$WORK/d"; mkdir -p "$WORK/d"; export D="$WORK/d"
  : > "$D/calls"; : > "$WORK/jobs.lines"
  echo '  --allow-escape-sequences   Allow printing terminal escape sequences' > "$D/help"
  printf '{"id":77,"event":"%s","conclusion":"failure","run_attempt":%s,"head_repository":{"full_name":"%s"}}' "$2" "$1" "${3-$REPO}" > "$D/run"
}
# add_job <id> <name> <conclusion> [failed step] [log text]
add_job() {
  local steps='[]'
  [[ -n "${4-}" ]] && steps="[{\"name\":\"Set up job\",\"conclusion\":\"success\"},{\"name\":\"$4\",\"conclusion\":\"failure\"}]"
  echo "{\"id\":$1,\"name\":\"$2\",\"conclusion\":\"$3\",\"steps\":$steps}" >> "$WORK/jobs.lines"
  [[ -n "${5-}" ]] && printf '2026-12-01T15:27:36Z %s\n' "$5" > "$D/log-$1"
  [[ "$3" == success || "$3" == skipped || -n "${5-}" ]] || printf 'some other output\n' > "$D/log-$1"
  printf '{"total_count":%s,"jobs":[%s]}' "$(wc -l < "$WORK/jobs.lines")" "$(paste -sd, "$WORK/jobs.lines")" > "$D/jobs"
}
base_taskcheck() { # the PR #187 run: taskcheck marked, ci-ok failed
  setup "${1-1}" "${2-pull_request}" "${3-$REPO}"
  add_job 1 ci-guard success; add_job 2 check success; add_job 3 db success; add_job 4 e2e success
  add_job 5 taskcheck failure "$TC_STEP" "$MARK"; add_job 6 ci-ok failure Decide
}

SCRIPT="$HERE/ci-autorerun.sh"
# case_ <label> <want exit> <want posts> [evidence regex]
case_() {
  local label="$1" want_code="$2" want_posts="$3" want_ev="${4-}" code posts=0
  set +e
  PATH="$WORK/bin:$PATH" RUN_ID="${CASE_RUN-77}" REPO="$REPO" TOOLING_DIR="$ROOT/tooling" LOG_RETRY_SEC=0 \
    GITHUB_STEP_SUMMARY="$D/summary" bash "$SCRIPT" >"$WORK/out" 2>&1
  code=$?
  set -e
  [[ -s "$D/posts" ]] && posts="$(grep -c 'rerun-failed-jobs' "$D/posts")"
  if [[ "$code" == "$want_code" && "$posts" == "$want_posts" ]] && { [[ -z "$want_ev" ]] || grep -Eq "$want_ev" "$WORK/out"; }; then
    echo "ok   $label"; return 0
  fi
  echo "FAIL $label: exit $code (want $want_code), posts $posts (want $want_posts), evidence /$want_ev/"; sed 's/^/     /' "$WORK/out"; return 1
}
check() { CASES=$((CASES + 1)); if ! case_ "$@"; then FAIL=1; fi; }

base_taskcheck
check "A1 (AC-O38-6) (TC-13) PR #187 shape: taskcheck port-bind -> one rerun-failed-jobs" 0 1 '^ci-autorerun: run 77 attempt 1: rerun \(taskcheck\)$'
grep -q 'repos/hansheng08/english-coach/actions/runs/77/rerun-failed-jobs' "$D/posts" || { echo "FAIL A1b: wrong POST: $(cat "$D/posts")"; FAIL=1; }
grep -qx 'ci-autorerun: run 77 attempt 1: rerun (taskcheck)' "$D/summary" || { echo "FAIL A1c: evidence not in job summary"; FAIL=1; }
grep -q 'jobs/5/logs' "$D/calls" && grep -q 'jobs/6/logs' "$D/calls" && ! grep -q 'jobs/1/logs' "$D/calls" \
  || { echo "FAIL A1d: logs must be read for failed jobs only: $(cat "$D/calls")"; FAIL=1; }
grep -q -- '--allow-escape-sequences repos/' "$D/calls" || { echo "FAIL A1e: escape flag not passed when gh supports it"; FAIL=1; }
CASES=$((CASES + 1))
if grep -qF "$MARK" "$WORK/out"; then echo "FAIL A18: log text printed"; FAIL=1; else echo "ok   A18 (AC-O38-6) logs are passed to the policy only, never printed"; fi
base_taskcheck; : > "$D/help"
check "A2 (AC-O38-6) (TC-13) older gh without --allow-escape-sequences still works" 0 1 'rerun \(taskcheck\)'
grep -q -- '--allow-escape-sequences repos/' "$D/calls" && { echo "FAIL A2b: unknown flag passed to old gh"; FAIL=1; }
setup 1 pull_request
add_job 1 ci-guard success; add_job 3 db success; add_job 4 e2e failure 'Start local Supabase' "$MARK"
add_job 5 taskcheck failure 'Task lint / scope check / db-test / AC coverage / report lint / mutants / summary'; add_job 6 ci-ok failure Decide
check "A3 (AC-O38-6) (TC-13) e2e marked drags taskcheck -> rerun (e2e)" 0 1 'rerun \(e2e\)$'
base_taskcheck; echo 2 > "$D/log-5.fails"
check "A4 (AC-O38-6) (TC-13) a log readable on the 3rd try still decides" 0 1 'rerun \(taskcheck\)'
setup 1 pull_request
add_job 2 check failure test; add_job 3 db failure 'Verify local Supabase, Auth (signup off), functions health, ADR-009 (1)(2), ADR-010 keys' "$MARK"; add_job 6 ci-ok failure Decide
check "A5 (AC-O38-6) (TC-14) a real failure alongside -> skip, no POST" 0 0 '^ci-autorerun: run 77 attempt 1: skip \(.*check.*\)$'
grep -q 'skip (' "$D/summary" || { echo "FAIL A5b: skip evidence not in job summary"; FAIL=1; }
base_taskcheck 2
check "A6 (AC-O38-6) (TC-14) latest attempt is 2 -> skip, no POST" 0 0 'attempt 2: skip \(run_attempt is 2'
base_taskcheck 1 pull_request someone/fork
check "A7 (AC-O38-6) (TC-14) run from a fork -> skip, no POST" 0 0 'skip \(run is from a fork\)'
base_taskcheck 1 push
check "A8 (AC-O38-6) (TC-14) push run -> skip, no POST" 0 0 'skip \(event is push'
setup 1 pull_request
add_job 5 taskcheck failure "$TC_STEP" 'supabase-start: FAILED: after 1 attempt(s), kind=fatal: not retryable: fatal'; add_job 6 ci-ok failure Decide
check "A9 (AC-O38-6) (TC-14) kind=fatal summary -> skip, no POST" 0 0 'skip \(no job failed with kind=port-bind'
base_taskcheck; echo 1 > "$D/run.code"
check "A10 (AC-O38-6) (TC-15) gh run fails -> exit 1, no POST" 1 0
base_taskcheck; echo 1 > "$D/jobs.code"
check "A11 (AC-O38-6) (TC-15) gh jobs fails -> exit 1, no POST" 1 0
base_taskcheck; echo 9 > "$D/log-5.fails"
check "A12 (AC-O38-6) (TC-15) a log never readable -> exit 1, no POST" 1 0
base_taskcheck; echo 1 > "$D/post.code"
check "A13 (AC-O38-6) (TC-15) POST rerun-failed-jobs fails -> exit 1" 1 0 'Re-run failed jobs, not only ci-ok'
base_taskcheck; echo '{"broken"' > "$D/jobs"
check "A14 (AC-O38-6) (TC-15) broken jobs JSON -> exit 1, no POST" 1 0
base_taskcheck; printf '{"total_count":9,"jobs":[]}' > "$D/jobs"
check "A15 (AC-O38-6) (TC-15) jobs beyond one page -> exit 1, no POST" 1 0
base_taskcheck
CASE_RUN='77;x' check "A16 (AC-O38-6) (TC-15) bad RUN_ID -> exit 1, gh not called" 1 0
[[ ! -s "$D/calls" ]] || { echo "FAIL A16b: gh was called"; FAIL=1; }
base_taskcheck; printf '#!/usr/bin/env node\nconsole.log("rerun taskcheck; echo")\n' > "$WORK/fake-policy.mjs"
mkdir -p "$WORK/tool"; cp "$WORK/fake-policy.mjs" "$WORK/tool/ci-autorerun.mjs"
CASES=$((CASES + 1))
set +e; PATH="$WORK/bin:$PATH" RUN_ID=77 REPO="$REPO" TOOLING_DIR="$WORK/tool" LOG_RETRY_SEC=0 bash "$SCRIPT" >"$WORK/out" 2>&1; code=$?; set -e
if [[ "$code" == 1 && ! -s "$D/posts" ]]; then echo "ok   A17 (AC-O38-6) (TC-15) unexpected policy answer -> exit 1, no POST"; else echo "FAIL A17: exit $code"; FAIL=1; fi

# ---- mutants of ci-autorerun.sh: each must make at least one case give the wrong answer ----
mutant() { # mutant <name> <sed expr> <case function>
  local name="$1" expr="$2" fn="$3" saved_fail="$FAIL"
  cp "$HERE/ci-autorerun.sh" "$WORK/mut.sh"; sed -i "$expr" "$WORK/mut.sh"
  if cmp -s "$WORK/mut.sh" "$HERE/ci-autorerun.sh"; then echo "FAIL mutant '$name': sed did not change the file"; FAIL=1; return; fi
  SCRIPT="$WORK/mut.sh"
  if "$fn" >/dev/null 2>&1; then echo "FAIL mutant '$name' survived"; FAIL=1; else echo "ok   mutant '$name' killed"; KILLED=$((KILLED + 1)); FAIL="$saved_fail"; fi
  SCRIPT="$HERE/ci-autorerun.sh"
}
m_skip() { setup 1 pull_request; add_job 2 check failure test; add_job 3 db failure 'Verify local Supabase, Auth (signup off), functions health, ADR-009 (1)(2), ADR-010 keys' "$MARK"; case_ m 0 0; }
m_rerun() { base_taskcheck; case_ m 0 1 'rerun \(taskcheck\)$'; }
m_attempt() { base_taskcheck 2; case_ m 0 0; }
m_fork() { base_taskcheck 1 pull_request someone/fork; case_ m 0 0; }
m_apierr() { base_taskcheck; echo 1 > "$D/run.code"; case_ m 1 0; }
m_posterr() { base_taskcheck; echo 1 > "$D/post.code"; case_ m 1 0; }
m_logerr() { base_taskcheck; echo 9 > "$D/log-5.fails"; case_ m 1 0; }
mutant "skip still POSTs rerun" 's/^\[\[ "\$decision" =~ ^skip\\ (.+)\$ \]\] || die "policy returned .*$/"$GH_BIN" api -X POST "repos\/${REPO}\/actions\/runs\/${RUN_ID}\/rerun-failed-jobs" >\/dev\/null/' m_skip
mutant "API errors exit 0" 's/^die() { \(.*\); exit 1; }$/die() { \1; exit 0; }/' m_apierr
mutant "POST failure only echoed" 's/|| die "POST rerun-failed-jobs/|| echo "POST rerun-failed-jobs/' m_posterr
mutant "logs never fetched" 's/^done <"\$WORK\/need-logs.txt"$/done <\/dev\/null/' m_rerun
mutant "fork always same repo" 's/sameRepo: head === repo/sameRepo: true/' m_fork
mutant "run_attempt forced to 1" 's/runAttempt: r.run_attempt/runAttempt: 1/' m_attempt
mutant "POST twice" 's/^  evidence "ci-autorerun: run \${RUN_ID} attempt \${attempt}: rerun/  "$GH_BIN" api -X POST "repos\/${REPO}\/actions\/runs\/${RUN_ID}\/rerun-failed-jobs" >\/dev\/null\n&/' m_rerun
mutant "log retry gives up as success" 's/|| die "gh api log of job \${jid} failed \${LOG_TRIES} times"/|| break/' m_logerr
mutant "jobs of the latest attempt instead of attempt 1" 's#/attempts/1/jobs#/jobs#' m_rerun

if [[ "$FAIL" -ne 0 ]]; then echo "ci-autorerun-test: FAILED"; exit 1; fi
echo "ci-autorerun-test: OK (${CASES} cases, ${KILLED} mutants killed)"
