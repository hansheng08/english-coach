#!/usr/bin/env bash
# O-048: asserted cases for e2e-backend-setup.sh with fake supabase / curl / psql /
# sleep on PATH (no Docker, no network, no real sleeping). Each case runs the real
# script and checks exit code, GITHUB_ENV content, serve log / args, seed SQL and
# that secrets never reach the output. Mutants are applied by tooling/o048.test.mjs.
# Optional: E2E_BACKEND_SCRIPT (script under test), E2E_BACKEND_TEST_FILTER (regex on case ids).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="${E2E_BACKEND_SCRIPT:-$HERE/e2e-backend-setup.sh}"
FILTER="${E2E_BACKEND_TEST_FILTER:-}"
WORK="$(mktemp -d)"
SERVE_PIDS=()
cleanup() {
  local p
  for p in "${SERVE_PIDS[@]:-}"; do [[ -n "$p" ]] && kill "$p" 2>/dev/null || true; done  # o004-allow: test cleanup of leftover fake serve processes
  rm -rf "$WORK"
}
trap cleanup EXIT
PASS=0
FAIL=0
REAL_PATH="$PATH"

mkdir -p "$WORK/bin"
cat > "$WORK/bin/supabase" <<'FAKE'
#!/usr/bin/env bash
echo "supabase $*" >> "$D/calls"
if [[ "${1:-}" == status ]]; then
  [[ -f "$D/status.fail" ]] && { echo "failed to inspect container health" >&2; exit 1; }
  for k in API_URL PUBLISHABLE_KEY SECRET_KEY DB_URL; do
    [[ -f "$D/status.omit.$k" ]] && continue
    case "$k" in
      API_URL) printf '%s\n' 'API_URL="http://127.0.0.1:54321"' ;;
      PUBLISHABLE_KEY) printf '%s\n' "PUBLISHABLE_KEY=\"$FAKE_PUB\"" ;;
      SECRET_KEY) printf '%s\n' "SECRET_KEY=\"$FAKE_SECRET\"" ;;
      DB_URL) printf '%s\n' 'DB_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"' ;;
    esac
  done
  exit 0
fi
if [[ "${1:-}" == functions && "${2:-}" == serve ]]; then
  echo $$ > "$D/serve.pid"
  f=""; prev=""
  for a in "$@"; do [[ "$prev" == --env-file ]] && f="$a"; prev="$a"; done
  [[ -n "$f" && -f "$f" ]] && cp "$f" "$D/serve.env"
  echo "$*" > "$D/serve.args"
  if [[ -f "$D/serve.no_serving" || -f "$D/serve.exit" ]]; then echo "Starting edge runtime..."; else echo "Serving functions on http://127.0.0.1:54321/functions/v1/<function-name>"; fi
  [[ -f "$D/serve.module_error" ]] && echo "worker boot error: Module not found file:///packages/contracts/src/index.ts"
  if [[ -f "$D/serve.exit" ]]; then exit 1; fi
  trap 'exit 0' TERM INT
  while true; do sleep 0.2 & wait $!; done
fi
exit 97
FAKE

cat > "$WORK/bin/curl" <<'FAKE'
#!/usr/bin/env bash
out=/dev/null; url=""; data=""; args="$*"
while [[ $# -gt 0 ]]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -w) shift 2 ;;
    --data|--data-binary|--data-raw) data="$2"; shift 2 ;;
    -H|-X|--max-time) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
if [[ "$data" == "@-" ]]; then data="$(cat)"; fi
echo "$url" >> "$D/curl.urls"
code=000; body=""
case "$url" in
  */functions/v1/api/health)
    code="$(cat "$D/health.code" 2>/dev/null || echo 401)"; body="{}" ;;
  */auth/v1/admin/users)
    echo "$data" > "$D/admin.req"; echo "$args" > "$D/admin.args"
    code="$(cat "$D/admin.code" 2>/dev/null || echo 200)"
    if [[ -f "$D/admin.unconfirmed" ]]; then body='{"id":"11111111-2222-3333-4444-555555555555","email_confirmed_at":null}'
    else body='{"id":"11111111-2222-3333-4444-555555555555","email_confirmed_at":"2026-12-19T00:00:00Z"}'; fi ;;
  */auth/v1/token*)
    echo "$data" > "$D/token.req"
    code="$(cat "$D/token.code" 2>/dev/null || echo 200)"
    if [[ -f "$D/token.no_token" ]]; then body='{"token_type":"bearer"}'
    else body='{"access_token":"aaa.bbb.ccc","token_type":"bearer"}'; fi ;;
  */functions/v1/api/noon/today)
    echo "$data" > "$D/noon.req"; echo "$args" > "$D/noon.args"
    code="$(cat "$D/noon.code" 2>/dev/null || echo 200)"
    if [[ -f "$D/noon.body" ]]; then
      body="$(cat "$D/noon.body")"
    else
      n="$(cat "$D/noon.cards" 2>/dev/null || echo 3)"
      st="$(cat "$D/noon.status" 2>/dev/null || echo ready)"
      ids=""; for ((i=0;i<n;i++)); do ids="$ids\"c$i\","; done
      body="{\"status\":\"$st\",\"planDate\":\"2026-12-19\",\"cardIds\":[${ids%,}]}"
    fi ;;
  *) code=599 ;;
esac
printf '%s' "$body" > "$out"
printf '%s' "$code"
FAKE

cat > "$WORK/bin/psql" <<'FAKE'
#!/usr/bin/env bash
echo "psql $*" >> "$D/calls"
f=""; prev=""
for a in "$@"; do [[ "$prev" == -f ]] && f="$a"; prev="$a"; done
[[ -n "$f" ]] && cp "$f" "$D/seed.sql"
printf '%s\n' "$@" > "$D/psql.args"
if [[ -f "$D/psql.fail" ]]; then echo "ERROR:  new row violates check constraint" >&2; exit 3; fi
n=3; prev=""; for a in "$@"; do [[ "$prev" == -v && "$a" == n=* ]] && n="${a#n=}"; prev="$a"; done
echo "seed cards=$n"
exit 0
FAKE

printf '#!/usr/bin/env bash\nexit 0\n' > "$WORK/bin/sleep"
chmod +x "$WORK/bin/"*

export FAKE_PUB="sb_publishable_FAKEPUBVALUE123"
export FAKE_SECRET="sb_secret_FAKESECRETVALUE456"

setup() {
  rm -rf "$WORK/d"; mkdir -p "$WORK/d/tmp"
  export D="$WORK/d" E2E_BACKEND_TMP="$WORK/d/tmp" E2E_BACKEND_SERVE_WAIT_S=3 E2E_BACKEND_HEALTH_TRIES=3
  export PATH="$WORK/bin:$REAL_PATH"
  : > "$D/calls"; : > "$D/curl.urls"
  GENV="$D/github_env"; : > "$GENV"
}
go() {
  set +e
  GITHUB_ENV="$GENV" bash "$SCRIPT" > "$D/out" 2>&1
  CODE=$?
  set -e
  if [[ -f "$D/serve.pid" ]]; then SERVE_PIDS+=("$(cat "$D/serve.pid")"); fi
}
serve_alive() { [[ -f "$D/serve.pid" ]] && kill -0 "$(cat "$D/serve.pid")" 2>/dev/null; }
env_lines() { wc -l < "$GENV" | tr -d ' '; }
password_written() { sed -n 's/^E2E_USER_PASSWORD=//p' "$GENV"; }

# check <id> <label> <want-exit> <want-env-lines> [extra...]
# extra: env-empty | alive | dead | out~RE | out!~RE | env~RE | <file under $D>:RE
check() {
  local id="$1" label="$2" want_code="$3" want_lines="$4"; shift 4
  local ok=1 c why=""
  [[ "$CODE" == "$want_code" ]] || ok=0
  [[ "$(env_lines)" == "$want_lines" ]] || ok=0
  for c in "$@"; do
    case "$c" in
      env-empty) [[ ! -s "$GENV" ]] || { ok=0; why="$why env-not-empty"; } ;;
      alive) serve_alive || { ok=0; why="$why serve-not-alive"; } ;;
      dead) serve_alive && { ok=0; why="$why serve-alive"; } ;;
      out~*) grep -Eq -- "${c#out~}" "$D/out" || { ok=0; why="$why missing[$c]"; } ;;
      out!~*) grep -Eq -- "${c#out!~}" "$D/out" && { ok=0; why="$why present[$c]"; } ;;
      env~*) grep -Eq -- "${c#env~}" "$GENV" || { ok=0; why="$why missing[$c]"; } ;;
      *) local f="${c%%:*}" re="${c#*:}"; { [[ -f "$D/$f" ]] && grep -Eq -- "$re" "$D/$f"; } || { ok=0; why="$why missing[$c]"; } ;;
    esac
  done
  local pw; pw="$(password_written)"
  if grep -Fq -- "$FAKE_SECRET" "$D/out" || grep -Fq -- "$FAKE_PUB" "$D/out"; then ok=0; why="$why key-in-output"; fi
  if [[ -n "$pw" ]] && grep -Fv -- "::add-mask::" "$D/out" | grep -Fq -- "$pw"; then ok=0; why="$why password-printed"; fi
  if grep -Eq 'SECRET_KEY=' "$GENV"; then ok=0; why="$why secret-in-env"; fi
  if [[ "$ok" == 1 ]]; then PASS=$((PASS+1)); echo "ok   [$id] $label (exit=$CODE env_lines=$(env_lines))"
  else
    FAIL=$((FAIL+1)); echo "FAIL [$id] $label: exit=$CODE env_lines=$(env_lines), want exit=$want_code env_lines=$want_lines;$why"
    sed 's/^/     /' "$D/out"; echo "     GITHUB_ENV names: $(cut -d= -f1 "$GENV" | paste -sd, -)"
  fi
  serve_alive && kill "$(cat "$D/serve.pid")" 2>/dev/null || true  # o004-allow: test cleanup between cases
  return 0
}
run_case() { local id="$1"; if [[ -n "$FILTER" && ! "$id" =~ $FILTER ]]; then return 0; fi; "$2"; }

c_tc3() { setup; echo 401 > "$D/health.code"; go
  check TC-3 "functions serve started with --no-verify-jwt --debug --env-file; health 401 accepted; dummy env has 4 origins" 0 5 alive \
    'serve.args:--no-verify-jwt' 'serve.args:--debug' 'serve.args:--env-file' \
    'serve.env:http://localhost:4173' 'serve.env:http://127\.0\.0\.1:4173' 'serve.env:http://localhost:4174' 'serve.env:http://127\.0\.0\.1:4174' \
    'serve.env:^GEMINI_API_KEY=dummy$' 'out~SERVE_READY'; }
c_tc3b() { setup; echo 200 > "$D/health.code"; go; check TC-3b "health 200 accepted" 0 5; }
c_tc3c() { setup; echo 404 > "$D/health.code"; go; check TC-3c "health 404 accepted" 0 5; }
c_tc4a() { setup; touch "$D/serve.no_serving"; go; check TC-4a "no 'Serving functions on': fails, nothing written, serve stopped" 1 0 env-empty dead 'out~never printed'; }
c_tc4b() { setup; echo 503 > "$D/health.code"; go; check TC-4b "health always 503: fails, nothing written, serve stopped" 1 0 env-empty dead 'out~health did not answer'; }
c_tc4c() { setup; touch "$D/serve.module_error"; go; check TC-4c "serve log module resolution error: fails" 1 0 env-empty dead; }
c_tc5() { setup; go
  check TC-5 "admin create with email_confirm true, sign-in ok" 0 5 'admin.req:"email_confirm": ?true' 'out~admin create user HTTP 200' 'out~password sign-in HTTP 200'; }
c_tc6a() { setup; echo 500 > "$D/admin.code"; go; check TC-6a "admin API 500: fails" 1 0 env-empty dead; }
c_tc6b() { setup; touch "$D/admin.unconfirmed"; go; check TC-6b "admin user not confirmed: fails" 1 0 env-empty dead; }
c_tc6c() { setup; echo 400 > "$D/token.code"; go; check TC-6c "sign-in 400: fails" 1 0 env-empty dead; }
c_tc6d() { setup; touch "$D/token.no_token"; go; check TC-6d "sign-in without access_token: fails" 1 0 env-empty dead; }
c_tc7() { setup; go
  check TC-7 "seed uses Taipei date, ready, frozen, N=3, own cards due today, valid NewsChunk items" 0 5 \
    "seed.sql:now\(\) at time zone 'Asia/Taipei'" "seed.sql:'ready'" 'seed.sql:noon_prepared_at' "seed.sql:'learning'" 'seed.sql:due_date' \
    'seed.sql:insert into public.news_article' 'seed.sql:"chunk":"take action"' 'seed.sql:"meaning_zh":' 'seed.sql:"sentence_index":0' \
    'seed.sql:noon_items' 'seed.sql:ON_ERROR_STOP' 'psql.args:^uid=11111111-2222-3333-4444-555555555555$' 'psql.args:^n=3$' 'psql.args:^ON_ERROR_STOP=1$'; }
c_tc8() { setup; touch "$D/psql.fail"; go; check TC-8 "psql seed fails: fails, nothing written" 1 0 env-empty dead 'out~seed failed'; }
c_tc9a() { setup; go; check TC-9a "noon/today 200 ready with N cards; body {}" 0 5 'noon.req:^\{\}$' 'out~noon/today ready, cardIds=3, N=3'; }
c_tc9b() { setup; echo failed > "$D/noon.status"; go; check TC-9b "noon/today status failed: fails" 1 0 env-empty dead; }
c_tc9c() { setup; echo 2 > "$D/noon.cards"; go; check TC-9c "noon/today cardIds length 2 != N: fails" 1 0 env-empty dead; }
c_tc9d() { setup; echo 500 > "$D/noon.code"
  printf '%s' "{\"error\":\"db_failed\",\"message\":\"select daily_plan failed\",\"leak\":\"Bearer tok12345 $FAKE_SECRET\"}" > "$D/noon.body"; go
  check TC-9d "noon/today HTTP 500: fails, prints redacted error body and serve log tail without tokens" 1 0 env-empty dead \
    'out~noon/today response body' 'out~select daily_plan failed' 'out~functions serve log \(tail\)' 'out~Serving functions on' 'out!~tok12345'; }
c_tc9e() { setup; echo pending > "$D/noon.status"; go; check TC-9e "noon/today status pending: fails" 1 0 env-empty dead; }
c_tc10() { setup; go
  local names; names="$(cut -d= -f1 "$GENV" | paste -sd, -)"
  check TC-10 "GITHUB_ENV has exactly the five E2E_* names; E2E_NOON_TOTAL=N; URL from status" 0 5 \
    'env~^E2E_SUPABASE_URL=http://127\.0\.0\.1:54321$' "env~^E2E_SUPABASE_PUBLISHABLE_KEY=$FAKE_PUB$" 'env~^E2E_USER_EMAIL=o048-e2e-[0-9]+-[0-9]+@example\.com$' 'env~^E2E_USER_PASSWORD=.{16,}$' 'env~^E2E_NOON_TOTAL=3$'
  if [[ "$names" != "E2E_SUPABASE_URL,E2E_SUPABASE_PUBLISHABLE_KEY,E2E_USER_EMAIL,E2E_USER_PASSWORD,E2E_NOON_TOTAL" ]]; then
    FAIL=$((FAIL+1)); echo "FAIL [TC-10b] GITHUB_ENV names/order: $names"
  else PASS=$((PASS+1)); echo "ok   [TC-10b] GITHUB_ENV names exactly: $names"; fi; }
c_tc11a() { setup; touch "$D/status.omit.PUBLISHABLE_KEY"; go; check TC-11a "status without PUBLISHABLE_KEY: fails" 1 0 env-empty; }
c_tc11b() { setup; touch "$D/status.omit.API_URL"; go; check TC-11b "status without API_URL: fails" 1 0 env-empty; }
c_tc11c() { setup; touch "$D/status.omit.DB_URL"; go; check TC-11c "status without DB_URL: fails" 1 0 env-empty; }
c_tc11d() { setup; touch "$D/status.fail"; go; check TC-11d "supabase status fails: fails" 1 0 env-empty; }
c_tc11e() { setup; set +e; env -u GITHUB_ENV bash "$SCRIPT" > "$D/out" 2>&1; CODE=$?; set -e
  check TC-11e "GITHUB_ENV unset: fails" 1 0 env-empty 'out~GITHUB_ENV is not set'; }
c_tc12() { setup; go
  local pw; pw="$(password_written)"
  check TC-12 "password masked with ::add-mask:: before use; keys not printed" 0 5
  if [[ -n "$pw" ]] && grep -Fxq -- "::add-mask::$pw" "$D/out"; then PASS=$((PASS+1)); echo "ok   [TC-12b] ::add-mask:: line carries the generated password"
  else FAIL=$((FAIL+1)); echo "FAIL [TC-12b] no ::add-mask:: line with the written password"; fi; }
c_tc13a() { setup; go; check TC-13a "success: script exits, background serve still running for the e2e step" 0 5 alive; }
c_tc13b() { setup; echo failed > "$D/noon.status"; go; check TC-13b "failure: background serve is stopped" 1 0 dead; }
c_tc13c() { setup; touch "$D/serve.exit"; go; check TC-13c "serve exits early without serving: fails" 1 0 env-empty; }

for pair in TC-3:c_tc3 TC-3b:c_tc3b TC-3c:c_tc3c TC-4a:c_tc4a TC-4b:c_tc4b TC-4c:c_tc4c TC-5:c_tc5 TC-6a:c_tc6a TC-6b:c_tc6b \
            TC-6c:c_tc6c TC-6d:c_tc6d TC-7:c_tc7 TC-8:c_tc8 TC-9a:c_tc9a TC-9b:c_tc9b TC-9c:c_tc9c TC-9d:c_tc9d TC-9e:c_tc9e \
            TC-10:c_tc10 TC-11a:c_tc11a TC-11b:c_tc11b TC-11c:c_tc11c TC-11d:c_tc11d TC-11e:c_tc11e TC-12:c_tc12 \
            TC-13a:c_tc13a TC-13b:c_tc13b TC-13c:c_tc13c; do
  run_case "${pair%%:*}" "${pair#*:}"
done

if [[ "$FAIL" -ne 0 || "$PASS" -eq 0 ]]; then
  echo "e2e-backend-setup-test: FAILED ($PASS ok, $FAIL failed)"
  exit 1
fi
echo "e2e-backend-setup-test: OK ($PASS checks)"
