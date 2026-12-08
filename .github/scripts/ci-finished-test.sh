#!/usr/bin/env bash
# Asserted cases for ci-finished.sh (O-039, AC-O39-2..5, TC-1..9) with a fake `curl`, a fake
# `sleep` and a fake `gh` that must never be called (zero network). Mutants of ci-finished.sh
# must be killed (AC-O39-11, TC-15).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAIL=0
CASES=0
KILLED=0
URL='https://hook.example.invalid/path-7f3a'
KEY='K3Y-VALUE-123'
SHA='0123456789abcdef0123456789abcdef01234567'
NEEDS_OK='{"ci-guard":{"result":"success"},"check":{"result":"success"}}'
NEEDS_FAIL='{"ci-guard":{"result":"success"},"taskcheck":{"result":"failure"}}'
NEEDS_CANCEL='{"ci-guard":{"result":"success"},"e2e":{"result":"cancelled"}}'

mkdir -p "$WORK/bin"
cat > "$WORK/bin/curl" <<'CURL'
#!/usr/bin/env bash
# fake curl: logs the arguments, saves the body, answers $D/code-N (default 200), $D/exit-N (default 0).
n=$(( $(cat "$D/n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$D/n"
echo "$*" >> "$D/curl-args"; cat > "$D/body-$n"
if [[ -f "$D/exit-$n" ]]; then echo "curl: (6) Could not resolve host: hook.example.invalid" >&2; exit "$(cat "$D/exit-$n")"; fi
cat "$D/code-$n" 2>/dev/null || printf '200'
echo 'RESPONSE-TEXT-ZZZ' >&2
CURL
printf '#!/usr/bin/env bash\necho "$*" >> "$D/sleeps"\n' > "$WORK/bin/sleep"
printf '#!/usr/bin/env bash\necho "$*" >> "$D/gh-calls"; exit 3\n' > "$WORK/bin/gh"
chmod +x "$WORK/bin/"*

D="$WORK/d"
reset() {
  rm -rf "$D"; mkdir -p "$D"; export D
  EVENT_NAME=pull_request PR_NUMBER=123 BRANCH=task/T-000 HEAD_SHA="$SHA" RUN_ID=1234567890 RUN_ATTEMPT=1
  SERVER_URL=https://github.com REPOSITORY=hansheng08/english-coach HEAD_REPO=hansheng08/english-coach
  DECIDE_OUTCOME=success NEEDS_JSON="$NEEDS_OK" WEBHOOK_URL="$URL" WEBHOOK_KEY="$KEY"
  export EVENT_NAME PR_NUMBER BRANCH HEAD_SHA RUN_ID RUN_ATTEMPT SERVER_URL REPOSITORY HEAD_REPO DECIDE_OUTCOME NEEDS_JSON WEBHOOK_URL WEBHOOK_KEY
  : > "$D/summary"
}
SCRIPT="$HERE/ci-finished.sh"
calls() { [[ -s "$D/curl-args" ]] && wc -l < "$D/curl-args" | tr -d ' ' || echo 0; }
# run_ <want exit> -> sets $OUT; summary in $D/summary
run_() {
  set +e
  PATH="$WORK/bin:$PATH" GITHUB_STEP_SUMMARY="$D/summary" CI_FINISHED_SLEEP=0 bash "$SCRIPT" >"$WORK/out" 2>&1
  CODE=$?
  set -e
}
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; sed 's/^/     /' "$WORK/out"; FAIL=1; }
# check <label> <want exit> <want curl calls> [jq filter that must be true for body 1]
check() {
  local label="$1" want="$2" want_calls="$3" filter="${4-}" good=1
  CASES=$((CASES + 1)); run_
  [[ "$CODE" == "$want" ]] || good=0
  [[ "$(calls)" == "$want_calls" ]] || good=0
  [[ ! -s "$D/gh-calls" ]] || good=0
  if [[ -n "$filter" && -f "$D/body-1" ]]; then jq -e "$filter" "$D/body-1" >/dev/null 2>&1 || good=0; fi
  # never print the URL, the key or the response text
  ! grep -qE 'path-7f3a|K3Y-VALUE-123|RESPONSE-TEXT-ZZZ|hook\.example' "$WORK/out" "$D/summary" || good=0
  if [[ "$want" == 0 ]]; then grep -q '^ci-finished: run .* sent (HTTP 2' "$WORK/out" || good=0
  else grep -q '^::warning::ci-finished: not sent' "$WORK/out" && grep -q 'NOT sent' "$D/summary" && ! grep -q 'sent (HTTP' "$WORK/out" || good=0; fi
  if [[ "$good" == 1 ]]; then ok "$label"; else bad "$label (exit $CODE want $want, curl calls $(calls) want $want_calls)"; fi
}
KEYS='(keys|sort) == (["branch","ci_ok_result","conclusion","event","head_sha","pr","run","run_attempt","run_id"]|sort)'

reset
check "A1 (AC-O39-2) (AC-O39-5) (TC-1) same-repo PR, Decide success -> one POST, 9 fields, types, evidence" 0 1 \
  "$KEYS and .event==\"ci-finished\" and .pr==\"123\" and .branch==\"task/T-000\" and .head_sha==\"$SHA\" and .run_id==1234567890 and .run_attempt==1 and .conclusion==\"success\" and .ci_ok_result==\"success\" and .run==\"https://github.com/hansheng08/english-coach/actions/runs/1234567890\" and (.run_id|type)==\"number\" and (.pr|type)==\"string\""
grep -q -- "-H Authorization: Bearer $KEY" "$D/curl-args" && grep -q -- '--max-time 10' "$D/curl-args" && grep -q -- '--connect-timeout 5' "$D/curl-args" || { echo "FAIL A1b: curl arguments"; FAIL=1; }
reset; DECIDE_OUTCOME=failure NEEDS_JSON="$NEEDS_FAIL"
check "A2 (AC-O39-2) (AC-O39-3) (TC-2) Decide failure -> conclusion and ci_ok_result are failure" 0 1 '.conclusion=="failure" and .ci_ok_result=="failure"'
reset; DECIDE_OUTCOME=failure NEEDS_JSON="$NEEDS_CANCEL"
check "A3 (AC-O39-3) (TC-3) a needed job was cancelled -> conclusion cancelled, ci_ok_result failure" 0 1 '.conclusion=="cancelled" and .ci_ok_result=="failure"'
reset; DECIDE_OUTCOME=skipped
check "A4a (AC-O39-3) (TC-4) Decide skipped -> ci_ok_result missing, conclusion failure (never success)" 0 1 '.ci_ok_result=="missing" and .conclusion=="failure"'
reset; DECIDE_OUTCOME=""
check "A4b (AC-O39-3) (TC-4) Decide outcome empty -> missing" 0 1 '.ci_ok_result=="missing" and .conclusion=="failure"'
reset; DECIDE_OUTCOME=weird
check "A4c (AC-O39-3) (TC-4) unknown Decide outcome -> exit 1, no POST" 1 0
reset; NEEDS_JSON='{"broken"'
check "A4d (AC-O39-3) (TC-4) NEEDS_JSON not JSON -> exit 1, no POST" 1 0
reset; NEEDS_JSON='[1]'
check "A4e (AC-O39-3) (TC-4) NEEDS_JSON not an object -> exit 1, no POST" 1 0
for a in 2 3; do
  reset; RUN_ATTEMPT=$a
  check "A5-$a (AC-O39-2) (TC-5) re-run attempt $a -> run_attempt is the integer $a" 0 1 ".run_attempt==$a and (.run_attempt|type)==\"number\""
done
badin() { # badin <label suffix> <VAR=value>
  reset; export "$2"; check "A6 (AC-O39-4) (TC-6) $1 -> exit 1, no curl, no gh" 1 0
}
badin "event is push" EVENT_NAME=push
badin "event is workflow_dispatch" EVENT_NAME=workflow_dispatch
badin "fork (HEAD_REPO differs)" HEAD_REPO=someone/english-coach
badin "PR number 0" PR_NUMBER=0
badin "PR number with leading zero" PR_NUMBER=012
badin "PR number not a number" 'PR_NUMBER=1;id'
badin "RUN_ID 0" RUN_ID=0
badin "RUN_ATTEMPT empty" RUN_ATTEMPT=
badin "sha too short" HEAD_SHA=0123456
badin "sha upper case" HEAD_SHA=0123456789ABCDEF0123456789ABCDEF01234567
badin "empty branch" BRANCH=
badin "bad server url" SERVER_URL=http://github.com
badin "bad repository" REPOSITORY='a b'
reset; HEAD_REPO=hansheng08/english-coach; WEBHOOK_URL=
check "A7a (AC-O39-5) (TC-7) webhook URL secret missing -> warning, exit 1, no POST" 1 0
reset; WEBHOOK_KEY=
check "A7b (AC-O39-5) (TC-7) webhook key secret missing -> warning, exit 1, no POST" 1 0
reset; echo 500 > "$D/code-1"; echo 500 > "$D/code-2"
check "A7c (AC-O39-5) (TC-7) HTTP 500 twice -> exit 1 after 2 attempts, warning, no leak" 1 2
reset; echo 6 > "$D/exit-1"; echo 6 > "$D/exit-2"
check "A7d (AC-O39-5) (TC-7) curl itself fails twice -> exit 1, warning, no leak" 1 2
reset; echo 301 > "$D/code-1"; echo 404 > "$D/code-2"
check "A7e (AC-O39-5) (TC-7) HTTP 301 and 404 are not success -> exit 1" 1 2
reset; echo 500 > "$D/code-1"
check "A8 (AC-O39-5) (TC-8) first attempt 500, second 200 -> exit 0, exactly 2 curl calls, one wait" 0 2
[[ "$(wc -l < "$D/sleeps" | tr -d ' ')" == 1 ]] || { echo "FAIL A8b: wait count"; FAIL=1; }
reset; BRANCH=$'a"; touch '"$WORK"$'/pwned; $(touch '"$WORK"$'/pwned2) `touch '"$WORK"$'/pwned3`\nline2'
check "A9 (AC-O39-2) (TC-9) hostile branch name stays data in the JSON" 0 1 "$KEYS and (.branch|contains(\"touch\")) and (.branch|contains(\"line2\"))"
[[ ! -e "$WORK/pwned" && ! -e "$WORK/pwned2" && ! -e "$WORK/pwned3" ]] || { echo "FAIL A9b: a branch name was executed"; FAIL=1; }
reset; run_; [[ ! -s "$D/gh-calls" ]] || { echo "FAIL A10: gh was called"; FAIL=1; }

# ---- mutants of ci-finished.sh: each must make at least one case give the wrong answer ----
mutant() { # mutant <name> <sed expr> <case function>
  local name="$1" expr="$2" fn="$3" saved_fail="$FAIL"
  cp "$HERE/ci-finished.sh" "$WORK/mut.sh"; sed -i "$expr" "$WORK/mut.sh"
  if cmp -s "$WORK/mut.sh" "$HERE/ci-finished.sh"; then echo "FAIL mutant '$name': sed did not change the file"; FAIL=1; return; fi
  SCRIPT="$WORK/mut.sh"
  FAIL=0
  if "$fn" >/dev/null 2>&1; then :; fi
  if [[ "$FAIL" == 1 ]]; then echo "ok   mutant '$name' killed"; KILLED=$((KILLED + 1)); FAIL="$saved_fail"; else echo "FAIL mutant '$name' survived"; FAIL=1; fi
  SCRIPT="$HERE/ci-finished.sh"
}
m_skipped() { reset; DECIDE_OUTCOME=skipped; check m 0 1 '.ci_ok_result=="missing" and .conclusion=="failure"'; }
m_cancel() { reset; DECIDE_OUTCOME=failure NEEDS_JSON="$NEEDS_CANCEL"; check m 0 1 '.conclusion=="cancelled"'; }
m_post500() { reset; echo 500 > "$D/code-1"; echo 500 > "$D/code-2"; check m 1 2; }
m_secret() { reset; WEBHOOK_KEY=; check m 1 0; }
m_two() { reset; echo 500 > "$D/code-1"; echo 500 > "$D/code-2"; echo 500 > "$D/code-3"; check m 1 2; }
m_leak() { reset; echo 500 > "$D/code-1"; echo 500 > "$D/code-2"; check m 1 2; }
m_sha() { reset; HEAD_SHA=0123456; check m 1 0; }
m_event() { reset; EVENT_NAME=push; check m 1 0; }
m_fork() { reset; HEAD_REPO=someone/english-coach; check m 1 0; }
m_type() { reset; check m 0 1 '(.run_id|type)=="number" and (.run_attempt|type)=="number"'; }
m_timeout() { reset; check m 0 1; grep -q -- '--max-time 10' "$D/curl-args" || FAIL=1; }
m_warning() { reset; echo 500 > "$D/code-1"; echo 500 > "$D/code-2"; check m 1 2; }
m_curlfail() { reset; echo 6 > "$D/exit-1"; echo 6 > "$D/exit-2"; check m 1 2; }
mutant "Decide skipped counted as success" 's/skipped | "") ci_ok_result="missing" ;;/skipped | "") ci_ok_result="success" ;;/' m_skipped
mutant "cancelled needs counted as failure" 's/jq -e .any(.\[\]; .result == "cancelled")./false/' m_cancel
mutant "send failure exits 0" 's/^  exit 1$/  exit 0/' m_post500
mutant "missing secret still sends" 's/^\[\[ -n "\${WEBHOOK_KEY-}" \]\] || warn .*$/:/' m_secret
mutant "three attempts" 's/for attempt in 1 2; do/for attempt in 1 2 3; do/' m_two
mutant "warning prints the URL" 's/echo "::warning::ci-finished: not sent (${1})"/echo "::warning::ci-finished: not sent (${1}) ${WEBHOOK_URL}"/' m_leak
mutant "sha not validated" 's/^\[\[ "\${HEAD_SHA-}" =~ .*$/:/' m_sha
mutant "event not validated" 's/^\[\[ "\${EVENT_NAME-}" == "pull_request" \]\] || warn.*$/:/' m_event
mutant "fork not rejected" 's/^\[\[ "\${HEAD_REPO-}" == "\${REPOSITORY}" \]\] || warn.*$/:/' m_fork
mutant "run_id sent as a string" 's/--argjson run_id "\$RUN_ID"/--arg run_id "$RUN_ID"/' m_type
mutant "no max-time" 's/ --max-time 10//' m_timeout
mutant "no warning line" 's/echo "::warning::ci-finished: not sent (${1})"/:/' m_warning
mutant "curl failure treated as 2xx" 's/    code="000"$/    code="200"/' m_curlfail

if [[ "$FAIL" -ne 0 ]]; then echo "ci-finished-test: FAILED"; exit 1; fi
echo "ci-finished-test: OK (${CASES} cases, ${KILLED} mutants killed)"
