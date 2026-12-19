#!/usr/bin/env bash
# O-048: prepare the local real backend for the CI `e2e` job (T-048 sync E2E).
# Usage (repo root, after `supabase start`): bash .github/scripts/e2e-backend-setup.sh
#   functions serve (background) -> wait "Serving functions on" -> wait health
#   -> Auth Admin API: confirmed test user -> password sign-in -> seed (psql)
#   -> POST /functions/v1/api/noon/today must be 200 / ready / cardIds length N
#   -> write the five E2E_* lines to GITHUB_ENV (all together, last step).
# Fail-closed: any failure exits non-zero, writes nothing to GITHUB_ENV and stops
# the background serve. On success serve keeps running until the job's
# "Stop Supabase" step; its output goes to a log file so the step can finish.
# Never prints the password, SECRET_KEY, PUBLISHABLE_KEY or the access token.
# The password is masked (::add-mask::) before it is written to GITHUB_ENV.
# Test-only env: E2E_BACKEND_TMP (work dir), E2E_BACKEND_SERVE_WAIT_S,
# E2E_BACKEND_HEALTH_TRIES (shorten the bounded waits in tests).
set -euo pipefail

TMP="${E2E_BACKEND_TMP:-${RUNNER_TEMP:-/tmp}}"
N=3
SERVE_WAIT_S="${E2E_BACKEND_SERVE_WAIT_S:-90}"
HEALTH_TRIES="${E2E_BACKEND_HEALTH_TRIES:-45}"
HEALTH_PATH="/functions/v1/api/health"
NOON_PATH="/functions/v1/api/noon/today"
ORIGINS="http://localhost:4173,http://127.0.0.1:4173,http://localhost:4174,http://127.0.0.1:4174"

mkdir -p "$TMP"
SERVE_LOG="$TMP/e2e-functions-serve.log"
ENV_FILE="$TMP/e2e-functions.env"
SERVE_PID=""
OK=0

die() { echo "e2e-backend-setup: ERROR: $*"; echo "::error::e2e-backend-setup: $*"; exit 1; }

stop_serve() {
  if [[ -n "$SERVE_PID" ]] && kill -0 "$SERVE_PID" 2>/dev/null; then
    kill "$SERVE_PID" 2>/dev/null || true  # o004-allow: cleanup in trap; job result already decided
    wait "$SERVE_PID" 2>/dev/null || true  # o004-allow: cleanup in trap; job result already decided
  fi
}
on_exit() {
  local rc=$?
  if [[ "$OK" -ne 1 ]]; then
    stop_serve
    echo "e2e-backend-setup: FAILED (exit ${rc}); nothing written to GITHUB_ENV."
  fi
}
trap on_exit EXIT

redact_stream() {
  REDACT_PW="${TEST_PASSWORD:-}" REDACT_TOK="${ACCESS_TOKEN:-}" REDACT_SEC="${SECRET_KEY:-}" REDACT_PUB="${PUBLISHABLE_KEY:-}" python3 -c '
import os, re, sys
s = sys.stdin.read()
for k in ("REDACT_PW", "REDACT_TOK", "REDACT_SEC", "REDACT_PUB"):
    v = os.environ.get(k, "")
    if v:
        s = s.replace(v, "***")
s = re.sub(r"(sb_(?:secret|publishable)_)[A-Za-z0-9_-]+", r"\1***", s)
s = re.sub(r"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", "***jwt***", s)
s = re.sub(r"([Bb]earer\s+)[A-Za-z0-9._-]+", r"\1***", s)
s = re.sub(r"postgres(?:ql)?://\S+", "postgresql://***", s)
sys.stdout.write(s)
'
}

dump_serve_log() {
  echo "---- functions serve log (tail) ----"
  tail -n 60 "$SERVE_LOG" 2>/dev/null | redact_stream \
    || true  # o004-allow: diagnostic dump on the error path; already exiting non-zero
  echo "---- end serve log ----"
}

dump_noon_error() {
  echo "---- noon/today response body (first 500 bytes, redacted) ----"
  head -c 500 "$NOON_BODY" 2>/dev/null | tr '\n' ' ' | redact_stream \
    || true  # o004-allow: diagnostic dump on the error path; already exiting non-zero
  echo ""
  echo "---- end noon/today response body ----"
  dump_serve_log
}

# ---------------------------------------------------------------- inputs
echo "== e2e-backend-setup: inputs =="
[[ -n "${GITHUB_ENV:-}" ]] || die "GITHUB_ENV is not set"
[[ -w "$GITHUB_ENV" || ( ! -e "$GITHUB_ENV" && -w "$(dirname "$GITHUB_ENV")" ) ]] || die "GITHUB_ENV is not writable"
for c in supabase curl psql jq python3; do command -v "$c" >/dev/null || die "$c not found"; done

STATUS_ENV="$TMP/e2e-supabase-status.env"
supabase status -o env > "$STATUS_ENV" || die "supabase status -o env failed (is the local stack running?)"
read_status() { # read_status <NAME>: value from status output, surrounding quotes removed; never printed
  local line
  line="$(grep -E "^$1=" "$STATUS_ENV" | tail -n 1 || true)"  # o004-allow: missing name yields empty; emptiness is rejected by the caller
  line="${line#*=}"
  line="${line%\"}"
  line="${line#\"}"
  printf '%s' "$line"
}
API_URL="$(read_status API_URL)"
PUBLISHABLE_KEY="$(read_status PUBLISHABLE_KEY)"
SECRET_KEY="$(read_status SECRET_KEY)"
DB_URL="$(read_status DB_URL)"
rm -f "$STATUS_ENV"
for v in API_URL PUBLISHABLE_KEY SECRET_KEY DB_URL; do
  [[ -n "${!v}" ]] || die "${v} missing or empty in supabase status -o env (value never printed)"
  echo "${v} is set"
done
echo "API_URL=${API_URL}"

# ------------------------------------------------------- functions serve
echo "== dummy function env (dummy provider values; CORS origins for preview ports 4173 / 4174) =="
{
  echo "GEMINI_API_KEY=dummy"
  echo "GEMINI_PAID_API_KEY=dummy"
  echo "GROQ_API_KEY=dummy"
  echo "AZURE_SPEECH_KEY=dummy"
  echo "AZURE_SPEECH_REGION=dummy"
  echo "APP_ALLOWED_ORIGINS=${ORIGINS}"
} > "$ENV_FILE"

echo "== supabase functions serve (background, --no-verify-jwt --debug) =="
rm -f "$SERVE_LOG"
supabase functions serve --no-verify-jwt --debug --env-file "$ENV_FILE" >"$SERVE_LOG" 2>&1 < /dev/null &
SERVE_PID=$!
echo "serve pid=${SERVE_PID}"

echo "== wait for 'Serving functions on' (max ${SERVE_WAIT_S}s) =="
served=0
for i in $(seq 1 "$SERVE_WAIT_S"); do
  if grep -q 'Serving functions on' "$SERVE_LOG" 2>/dev/null; then served=1; echo "SERVE_READY after ${i}s"; break; fi
  if ! kill -0 "$SERVE_PID" 2>/dev/null; then dump_serve_log; die "functions serve exited before printing 'Serving functions on'"; fi
  sleep 1
done
if [[ "$served" -ne 1 ]]; then dump_serve_log; die "functions serve never printed 'Serving functions on' within ${SERVE_WAIT_S}s"; fi

echo "== wait for ${HEALTH_PATH} (HTTP 200/401/404; max ${HEALTH_TRIES} tries) =="
ready=0
code=""
for i in $(seq 1 "$HEALTH_TRIES"); do
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "${API_URL}${HEALTH_PATH}" || true)"  # o004-allow: retry loop; success still requires HTTP 200/401/404 below
  echo "health attempt ${i}/${HEALTH_TRIES}: HTTP ${code:-000}"
  if [[ "$code" =~ ^(200|401|404)$ ]]; then ready=1; break; fi
  sleep 2
done
if [[ "$ready" -ne 1 ]]; then dump_serve_log; die "health did not answer HTTP 200/401/404 (last HTTP ${code:-000})"; fi
if grep -Eq 'Module not found|Cannot resolve' "$SERVE_LOG"; then dump_serve_log; die "serve log shows a module resolution failure"; fi

# ------------------------------------------------------------ test user
echo "== Auth Admin API: create confirmed test user (secret key; nothing printed) =="
TEST_PASSWORD="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
[[ "${#TEST_PASSWORD}" -ge 16 ]] || die "could not generate a random test password"
EMAIL="o048-e2e-$(date +%s)-${RANDOM}@example.com"
ADMIN_BODY="$TMP/e2e-admin.body"
ADMIN_CODE="$(jq -n --arg email "$EMAIL" --arg password "$TEST_PASSWORD" '{email: $email, password: $password, email_confirm: true}' \
  | curl -sS -o "$ADMIN_BODY" -w '%{http_code}' --max-time 15 \
      -X POST "${API_URL}/auth/v1/admin/users" \
      -H "apikey: ${SECRET_KEY}" \
      -H "Content-Type: application/json" \
      --data @-)" || die "Auth Admin API request failed (curl)"
echo "admin create user HTTP ${ADMIN_CODE}"
[[ "$ADMIN_CODE" =~ ^(200|201)$ ]] || die "Auth Admin API did not create the test user (HTTP ${ADMIN_CODE})"
ADMIN_JSON="$(cat "$ADMIN_BODY")"
rm -f "$ADMIN_BODY"
USER_ID="$(printf '%s' "$ADMIN_JSON" | jq -r 'if type == "object" then (.id // "") else "" end' 2>/dev/null || true)"  # o004-allow: non-JSON body yields empty id; rejected next
[[ "$USER_ID" =~ ^[0-9a-fA-F-]{36}$ ]] || die "Auth Admin API response has no valid user id"
CONFIRMED="$(printf '%s' "$ADMIN_JSON" | jq -r 'if type == "object" then (.email_confirmed_at // "") else "" end' 2>/dev/null || true)"  # o004-allow: non-JSON body yields empty; rejected next
[[ -n "$CONFIRMED" ]] || die "Auth Admin API user is not confirmed (email_confirmed_at missing)"
echo "admin user created (id/email not printed)."

echo "== Auth: password sign-in for the admin-created user =="
TOKEN_BODY="$TMP/e2e-token.body"
TOKEN_CODE="$(jq -n --arg email "$EMAIL" --arg password "$TEST_PASSWORD" '{email: $email, password: $password}' \
  | curl -sS -o "$TOKEN_BODY" -w '%{http_code}' --max-time 15 \
      -X POST "${API_URL}/auth/v1/token?grant_type=password" \
      -H "apikey: ${PUBLISHABLE_KEY}" \
      -H "Content-Type: application/json" \
      --data @-)" || die "password sign-in request failed (curl)"
echo "password sign-in HTTP ${TOKEN_CODE}"
[[ "$TOKEN_CODE" == "200" ]] || die "password sign-in failed (HTTP ${TOKEN_CODE})"
ACCESS_TOKEN="$(jq -r 'if type == "object" then (.access_token // "") else "" end' "$TOKEN_BODY" 2>/dev/null || true)"  # o004-allow: non-JSON body yields empty token; rejected next
rm -f "$TOKEN_BODY"
[[ "$ACCESS_TOKEN" =~ ^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$ ]] || die "sign-in returned no JWT-shaped access token"
echo "Got user access_token (value not printed)."

# ----------------------------------------------------------------- seed
echo "== seed today's (Asia/Taipei) ready + frozen plan and ${N} due cards (psql) =="
SEED_SQL="$TMP/e2e-seed.sql"
cat > "$SEED_SQL" <<'SQL'
\set ON_ERROR_STOP on
begin;
create temp table e2e_seed_ctx on commit drop as
  select :'uid'::uuid as uid, (now() at time zone 'Asia/Taipei')::date as today;
create temp table e2e_seed_cards (id uuid primary key, n int);
with ins as (
  insert into public.card (user_id, chunk, meaning_zh, example_en, source_type, state, correct_count, interval_step, due_date)
  select c.uid, 'e2e seed phrase ' || g.n, 'E2E 種子 ' || g.n, 'This is e2e seed phrase ' || g.n || '.',
         'manual', 'learning', 1, 0, c.today
  from e2e_seed_ctx c cross join generate_series(1, :n::int) as g(n)
  returning id, chunk
)
insert into e2e_seed_cards (id, n)
select id, split_part(chunk, ' ', 4)::int from ins;
insert into public.news_article (id, user_id, source_id, category, original_url, original_sha256, title, published_at, rewritten_text, chunks, sentences)
select gen_random_uuid(), c.uid, (select id from public.news_source order by category, priority limit 1), 'ai',
       'https://e2e.example.invalid/o048/' || c.uid::text,
       encode(sha256(convert_to('o048-e2e-' || c.uid::text, 'UTF8')), 'hex'),
       'E2E seed article', now(), 'E2E seed rewritten text.',
       '[{"chunk":"take action","meaning_zh":"採取行動","sentence_index":0},{"chunk":"make progress","meaning_zh":"取得進展","sentence_index":0},{"chunk":"break down","meaning_zh":"分解說明","sentence_index":0},{"chunk":"follow up","meaning_zh":"後續追蹤","sentence_index":0},{"chunk":"wrap up","meaning_zh":"總結收尾","sentence_index":0}]'::jsonb,
       '["This is a seed sentence for daily practice."]'::jsonb
from e2e_seed_ctx c;
insert into public.daily_plan (user_id, plan_date, planned_category, actual_category, article_id, card_ids, noon_items,
                               status, error, seed_remaining, noon_prepared_at)
select c.uid, c.today, 'ai', 'ai',
       (select a.id from public.news_article a where a.user_id = c.uid and a.original_url = 'https://e2e.example.invalid/o048/' || c.uid::text),
       (select array_agg(k.id order by k.n) from e2e_seed_cards k),
       (select jsonb_agg(jsonb_build_object('card_id', k.id, 'plain_en', null, 'cloze_en', null, 'distractors', null,
                                            'context_zh', null, 'blocks', null, 'shuffled_order', null) order by k.n)
          from e2e_seed_cards k),
       'ready', null, 0, now()
from e2e_seed_ctx c;
select 'seed cards=' || count(*) from e2e_seed_cards;
commit;
SQL
if ! psql "$DB_URL" -X -v ON_ERROR_STOP=1 -v uid="$USER_ID" -v n="$N" -f "$SEED_SQL" > "$TMP/e2e-seed.out" 2>&1; then
  sed -E 's#postgres(ql)?://[^[:space:]]+#postgresql://***#g' "$TMP/e2e-seed.out"
  die "seed failed (psql)"
fi
sed -E 's#postgres(ql)?://[^[:space:]]+#postgresql://***#g' "$TMP/e2e-seed.out"
grep -q "seed cards=${N}" "$TMP/e2e-seed.out" || die "seed did not report ${N} cards"

# ---------------------------------------------------------- verify seed
echo "== verify: POST ${NOON_PATH} as the test user (retry omitted) =="
NOON_BODY="$TMP/e2e-noon.body"
NOON_CODE="$(curl -sS -o "$NOON_BODY" -w '%{http_code}' --max-time 30 \
    -X POST "${API_URL}${NOON_PATH}" \
    -H "Authorization: Bearer ${ACCESS_TOKEN}" \
    -H "apikey: ${PUBLISHABLE_KEY}" \
    -H "Content-Type: application/json" \
    --data '{}')" || die "POST ${NOON_PATH} request failed (curl)"
echo "noon/today HTTP ${NOON_CODE}"
if [[ "$NOON_CODE" != "200" ]]; then dump_noon_error; die "POST ${NOON_PATH} expected HTTP 200, got ${NOON_CODE}"; fi
NOON_STATUS="$(jq -r 'if type == "object" then (.status // "") else "" end' "$NOON_BODY" 2>/dev/null || true)"  # o004-allow: non-JSON body yields empty status; rejected next
[[ "$NOON_STATUS" == "ready" ]] || die "POST ${NOON_PATH} status is '${NOON_STATUS:-none}', expected ready"
CARD_COUNT="$(jq -r 'if type == "object" and (.cardIds | type) == "array" then (.cardIds | length) else -1 end' "$NOON_BODY" 2>/dev/null || echo -1)"  # o004-allow: unreadable body counts as -1; rejected next
[[ "$CARD_COUNT" == "$N" ]] || die "POST ${NOON_PATH} cardIds length ${CARD_COUNT}, expected ${N}"
echo "noon/today ready, cardIds=${CARD_COUNT}, N=${N}"

# ------------------------------------------------------- write GITHUB_ENV
for v in API_URL PUBLISHABLE_KEY EMAIL TEST_PASSWORD; do
  [[ "${!v}" != *$'\n'* ]] || die "${v} contains a newline; refusing to write GITHUB_ENV"
done
ENV_BLOCK="$TMP/e2e-github-env.block"
{
  echo "E2E_SUPABASE_URL=${API_URL}"
  echo "E2E_SUPABASE_PUBLISHABLE_KEY=${PUBLISHABLE_KEY}"
  echo "E2E_USER_EMAIL=${EMAIL}"
  echo "E2E_USER_PASSWORD=${TEST_PASSWORD}"
  echo "E2E_NOON_TOTAL=${N}"
} > "$ENV_BLOCK"
echo "::add-mask::${TEST_PASSWORD}"
cat "$ENV_BLOCK" >> "$GITHUB_ENV" || die "writing GITHUB_ENV failed"
rm -f "$ENV_BLOCK"
OK=1
echo "e2e-backend-setup: OK (N=${N}); wrote E2E_SUPABASE_URL, E2E_SUPABASE_PUBLISHABLE_KEY, E2E_USER_EMAIL, E2E_USER_PASSWORD, E2E_NOON_TOTAL."
