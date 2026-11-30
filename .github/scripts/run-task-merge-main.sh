#!/usr/bin/env bash
# O-034: after "Check out existing task branch" and before Claude, merge
# job-fetched main into the existing task/fix branch when the dispatched
# task file has 「## 合併 origin/main」 with body 是.
# Never merges any other ref. Never updates refs/heads/main.
# Conflicts: exit 0, leave MERGE_HEAD, write claude_hint. Fetch failure,
# non-conflict merge failure, or a QA-owned path in the unmerged list: exit 1.
# Env: TASK BRANCH PRE_HEAD; optional TOOLING_DIR, RUNNER_TEMP, MAIN_URL,
#      GITHUB_REPOSITORY, GH_TOKEN, GITHUB_OUTPUT. MERGE_REF / MERGE_SHA
#      are rejected if set (AC-O34-2).
set -euo pipefail

TOOLING_DIR="${TOOLING_DIR:-tooling}"
OUT_DIR="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
LINTED="${OUT_DIR}/linted-task.md"
FRESH_MAIN_REF="refs/run-task/merge-main"
TASK_ID_RE='^[TQOAP]-[0-9]{3}[a-z]?(-fix[1-9][0-9]*)?$'
BRANCH_RE='^(task/[TQOAP]-[0-9]{3}[a-z]?|fix/Q-[0-9]{3}[a-z]?)$'
HINT='workflow 已開始合併 origin/main；用編輯、明確路徑的 git add、git commit --no-edit 或 -m 完成；不得執行 git merge 或 merge --abort；不得把 HEAD 重設回遠端舊尖端'

die() { echo "run-task-merge-main: ERROR: $*" >&2; exit 1; }
log() { echo "run-task-merge-main: $*"; }

# AC-O34-2: this script has no input for another ref.
if [[ -n "${MERGE_REF:-}" || -n "${MERGE_SHA:-}" ]]; then
  die "refusing MERGE_REF/MERGE_SHA; this script only merges job-fetched main"
fi

[[ "${TASK:-}" =~ $TASK_ID_RE ]] || die "invalid TASK '${TASK:-}'"
[[ "${BRANCH:-}" =~ $BRANCH_RE ]] || die "BRANCH '${BRANCH:-}' is not task/<id> or fix/Q-<nnn>"
[[ "${PRE_HEAD:-}" =~ ^[0-9a-f]{40}$ ]] || die "PRE_HEAD '${PRE_HEAD:-}' is not a 40-hex SHA"

export GIT_EDITOR="${GIT_EDITOR:-true}"
export GIT_MERGE_AUTOEDIT=no

write_out() {
  local hint="$1" state="$2"
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
    if [[ -n "$hint" ]]; then
      printf 'claude_hint<<O34_HINT_EOF\n%s\nO34_HINT_EOF\n' "$hint" >> "$GITHUB_OUTPUT"
    else
      printf 'claude_hint=\n' >> "$GITHUB_OUTPUT"
    fi
    printf 'merge_state=%s\n' "$state" >> "$GITHUB_OUTPUT"
  fi
}

current_branch() {
  if name="$(git symbolic-ref --quiet --short HEAD)"; then
    printf '%s\n' "$name"
  else
    printf '\n'
  fi
}

restore_linted() {
  if [[ -f "$LINTED" ]]; then
    mkdir -p docs/tasks
    cp "$LINTED" "docs/tasks/${TASK}.md"
    log "restored linted docs/tasks/${TASK}.md"
  fi
}

flag_file="$LINTED"
if [[ ! -f "$flag_file" ]]; then
  flag_file="docs/tasks/${TASK}.md"
fi
[[ -f "$flag_file" ]] || die "task file ${flag_file} does not exist"

TASK_FILE_MJS="$(cd "$TOOLING_DIR" && pwd)/task-file.mjs"
MERGE_FLAG="$(node --input-type=module -e '
const [mod, file, id] = process.argv.slice(1);
const { readFileSync } = await import("node:fs");
const { parseTaskFile } = await import(mod);
const text = readFileSync(file, "utf8");
process.stdout.write(parseTaskFile({ id, path: file, text }).mergeOriginMain ? "true" : "false");
' "$TASK_FILE_MJS" "$flag_file" "$TASK")" || die "cannot read mergeOriginMain of ${TASK}"

remote_exists=0
if git rev-parse --verify -q "refs/remotes/origin/${BRANCH}^{commit}" >/dev/null; then
  remote_exists=1
fi
br="$(current_branch)"

skip_merge=0
if [[ "$MERGE_FLAG" != "true" || "$remote_exists" -eq 0 ]]; then
  skip_merge=1
fi

if [[ "$remote_exists" -eq 1 && ( "$br" == "main" || "$br" == "master" ) ]]; then
  die "existing task branch ${BRANCH} but HEAD is on ${br}"
fi

if [[ "$skip_merge" -eq 1 ]]; then
  log "skip merge (flag=${MERGE_FLAG}; remote_branch=${remote_exists})"
  restore_linted
  write_out "" "skipped"
  exit 0
fi

HEAD_NOW="$(git rev-parse --verify 'HEAD^{commit}')" || die "cannot resolve HEAD"
if [[ "$HEAD_NOW" != "$PRE_HEAD" ]]; then
  die "HEAD ${HEAD_NOW} != PRE_HEAD ${PRE_HEAD}"
fi

git switch -C "$BRANCH"
if [[ "$(git rev-parse --verify 'HEAD^{commit}')" != "$PRE_HEAD" ]]; then
  die "after attaching ${BRANCH}, HEAD != PRE_HEAD"
fi
if [[ "$(current_branch)" != "$BRANCH" ]]; then
  die "failed to attach local branch ${BRANCH}"
fi
log "attached local ${BRANCH} at ${PRE_HEAD}"

if [[ -n "$(git status --porcelain)" ]]; then
  die "work tree is dirty; refusing to merge"
fi

if [[ -z "${MAIN_URL:-}" ]]; then
  [[ "${GITHUB_REPOSITORY:-}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "main-fetch: GITHUB_REPOSITORY '${GITHUB_REPOSITORY:-}' is not owner/repo"
  MAIN_URL="https://github.com/${GITHUB_REPOSITORY}.git"
fi
if ! GIT_TERMINAL_PROMPT=0 git -c credential.helper= -c 'credential.helper=!gh auth git-credential' \
     fetch --no-tags --quiet "$MAIN_URL" "+refs/heads/main:${FRESH_MAIN_REF}"; then
  die "main-fetch: cannot fetch main from ${MAIN_URL%%\?*}"
fi
FRESH_MAIN="$(git rev-parse --verify "${FRESH_MAIN_REF}^{commit}")" || die "main-fetch: ${FRESH_MAIN_REF} does not resolve"
log "fresh main ${FRESH_MAIN}"

MERGE_OUT="${OUT_DIR}/run-task-merge-main.out"
set +e
git merge --no-edit "$FRESH_MAIN" > "$MERGE_OUT" 2>&1
MERGE_EC=$?
set -e
cat "$MERGE_OUT"

if [[ "$MERGE_EC" -eq 0 ]]; then
  log "merge ok (clean or already up to date)"
  restore_linted
  write_out "" "clean"
  exit 0
fi

if [[ -f .git/MERGE_HEAD ]]; then
  mapfile -t unmerged < <(git diff --name-only --diff-filter=U)
  if [[ "${#unmerged[@]}" -gt 0 ]]; then
    QA_MOD="$(cd "$TOOLING_DIR" && pwd)/qa-owner.mjs"
    QA_HIT="$(node --input-type=module -e '
const [mod, ...paths] = process.argv.slice(1);
const { isQaOwned } = await import(mod);
for (const p of paths) {
  if (isQaOwned(p)) process.stdout.write(`${p}\n`);
}
' "$QA_MOD" "${unmerged[@]}")" || die "cannot check QA-owned paths"
    if [[ -n "$QA_HIT" ]]; then
      die "QA-owned path in unmerged list: ${QA_HIT//$'\n'/, }"
    fi
  fi
  log "conflicts; leaving MERGE_HEAD"
  printf 'unmerged:\n'
  printf '%s\n' "${unmerged[@]}"
  restore_linted
  write_out "$HINT" "conflict"
  exit 0
fi

die "merge failed (not a conflict), exit ${MERGE_EC}"
