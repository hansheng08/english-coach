#!/usr/bin/env bash
# O-039: the last step of the ci-ok job sends one `ci-finished` event to the existing webhook
# (best effort; ci.yml gives the step continue-on-error). Inputs come only from env (set by
# ci.yml); this script reads no API, calls no gh, and prints no URL, key or response text.
# Exit 0 = sent (2xx). Any other outcome prints ::warning:: + a job-summary line and exits 1.
set -euo pipefail

SUMMARY="${GITHUB_STEP_SUMMARY-}"
SLEEP_SEC="${CI_FINISHED_SLEEP-2}"
[[ "$SLEEP_SEC" =~ ^[0-2]$ ]] || SLEEP_SEC=2 # the wait between the two attempts is at most 2 s (AC-O39-5)

warn() { # warn <reason>: fixed texts only, never a value that could hold a secret
  echo "::warning::ci-finished: not sent (${1})"
  if [[ -n "$SUMMARY" ]]; then echo "ci-finished: NOT sent (${1})" >> "$SUMMARY"; fi
  exit 1
}

pos_int() { [[ "${1-}" =~ ^[1-9][0-9]{0,17}$ ]]; }
repo_ok() { [[ "${1-}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; }

[[ "${EVENT_NAME-}" == "pull_request" ]] || warn "invalid EVENT_NAME"
repo_ok "${REPOSITORY-}" || warn "invalid REPOSITORY"
[[ "${HEAD_REPO-}" == "${REPOSITORY}" ]] || warn "head repo is not this repo"
pos_int "${PR_NUMBER-}" || warn "invalid PR_NUMBER"
pos_int "${RUN_ID-}" || warn "invalid RUN_ID"
pos_int "${RUN_ATTEMPT-}" || warn "invalid RUN_ATTEMPT"
[[ "${HEAD_SHA-}" =~ ^[0-9a-f]{40}$ ]] || warn "invalid HEAD_SHA"
[[ -n "${BRANCH-}" ]] || warn "empty BRANCH"
[[ "${SERVER_URL-}" =~ ^https://[A-Za-z0-9.-]+$ ]] || warn "invalid SERVER_URL"
printf '%s' "${NEEDS_JSON-}" | jq -e 'type == "object"' >/dev/null 2>&1 || warn "NEEDS_JSON is not a JSON object"

case "${DECIDE_OUTCOME-}" in
  success | failure | cancelled) ci_ok_result="$DECIDE_OUTCOME" ;;
  skipped | "") ci_ok_result="missing" ;;
  *) warn "unknown DECIDE_OUTCOME" ;;
esac
if [[ "$ci_ok_result" == "success" ]]; then
  conclusion="success"
elif [[ "$ci_ok_result" == "cancelled" ]] || printf '%s' "$NEEDS_JSON" | jq -e 'any(.[]; .result == "cancelled")' >/dev/null 2>&1; then
  conclusion="cancelled"
else
  conclusion="failure"
fi

[[ -n "${WEBHOOK_URL-}" ]] || warn "webhook URL secret is not set"
[[ -n "${WEBHOOK_KEY-}" ]] || warn "webhook key secret is not set"

payload="$(jq -n \
  --arg pr "$PR_NUMBER" --arg branch "$BRANCH" --arg sha "$HEAD_SHA" \
  --argjson run_id "$RUN_ID" --argjson run_attempt "$RUN_ATTEMPT" \
  --arg conclusion "$conclusion" --arg ok "$ci_ok_result" \
  --arg run "${SERVER_URL}/${REPOSITORY}/actions/runs/${RUN_ID}" \
  '{event: "ci-finished", pr: $pr, branch: $branch, head_sha: $sha, run_id: $run_id, run_attempt: $run_attempt, conclusion: $conclusion, ci_ok_result: $ok, run: $run}')" || warn "could not build the payload"

code="000"
for attempt in 1 2; do
  if code="$(printf '%s' "$payload" | curl -s -o /dev/null -w '%{http_code}' --connect-timeout 5 --max-time 10 \
    -X POST "$WEBHOOK_URL" -H "Authorization: Bearer ${WEBHOOK_KEY}" -H 'Content-Type: application/json' --data @- 2>/dev/null)"; then
    [[ "$code" =~ ^2[0-9][0-9]$ ]] && break
  else
    code="000"
  fi
  if [[ "$attempt" == 1 ]]; then sleep "$SLEEP_SEC"; fi
done
[[ "$code" =~ ^2[0-9][0-9]$ ]] || warn "webhook answered HTTP ${code} after 2 attempts"

line="ci-finished: run ${RUN_ID} attempt ${RUN_ATTEMPT} pr ${PR_NUMBER} conclusion ${conclusion} ci-ok ${ci_ok_result}: sent (HTTP ${code})"
echo "$line"
if [[ -n "$SUMMARY" ]]; then echo "$line" >> "$SUMMARY"; fi
