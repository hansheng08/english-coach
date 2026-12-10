#!/usr/bin/env bash
# O-043: runs in claude-run-task.yml ("Salvage unpushed work") only when the
# Claude step or "Verify push triggered CI" already failed, and only from the
# trusted snapshot. Saves whatever the runner work tree holds that did not
# reach GitHub (T-036 run 47047833244: a background subagent was still
# editing when Claude ended its turn; nothing was committed or pushed and
# the whole run was lost when the runner stopped).
#
# Read-only: never changes the work tree, the index, HEAD or any ref, never
# talks to a remote and uses no token (GIT_OPTIONAL_LOCKS=0 keeps
# `git status` from rewriting the index). Never copies anything under .git/
# and never prints a remote URL. The job outcome is decided elsewhere
# (run-task-outcome.sh); this step cannot turn a failed run into a success.
#
# Env: TASK BRANCH PRE_HEAD SALVAGE_DIR GITHUB_OUTPUT; optional
#      GITHUB_STEP_SUMMARY, GITHUB_RUN_ID (summary text only).
# Output (GITHUB_OUTPUT, written last): saved=true|false.
# Files (SALVAGE_DIR, created only when there is something to save):
#   manifest.txt      key=value lines, file sizes and sha256, omitted paths
#   status.txt        git status --porcelain=v1 -uall
#   commits.patch     local commits PRE_HEAD..HEAD (format-patch; a plain
#                     binary diff PRE_HEAD..HEAD when the range has a merge
#                     or HEAD does not descend from PRE_HEAD)
#   worktree.patch    staged + unstaged changes to tracked files (vs HEAD)
#   untracked.tar.gz  untracked, not ignored files; secret-looking names
#                     (.env*, *.pem, *.key, id_rsa*) and nested repos are left
#                     out and only listed; over SALVAGE_MAX_UNTRACKED_BYTES
#                     (default 25 MiB) in total -> no tarball, paths listed
# Exit: 0 = handled (clean, saved, or saved with the tarball left out);
#       1 = invalid input or any git / tar failure (saved=true never written).
set -euo pipefail
export LC_ALL=C
export GIT_OPTIONAL_LOCKS=0
export GIT_PAGER=cat

die() { echo "run-task-salvage: ERROR: $*" >&2; exit 1; }

[[ "${TASK:-}" =~ ^[TQOAP]-[0-9]{3}[a-z]?(-fix[1-9][0-9]*)?$ ]] || die "invalid TASK"
[[ "${BRANCH:-}" =~ ^(task/[TQOAP]-[0-9]{3}[a-z]?|fix/Q-[0-9]{3}[a-z]?)$ ]] || die "invalid BRANCH"
[[ "${PRE_HEAD:-}" =~ ^[0-9a-f]{40}$ ]] || die "PRE_HEAD is not a 40-hex SHA"
[[ -n "${GITHUB_OUTPUT:-}" ]] || die "GITHUB_OUTPUT is not set"
[[ "${SALVAGE_DIR:-}" == /* ]] || die "SALVAGE_DIR must be an absolute path"
[[ ! -e "$SALVAGE_DIR" ]] || die "SALVAGE_DIR already exists"
MAX_BYTES="${SALVAGE_MAX_UNTRACKED_BYTES:-26214400}"
[[ "$MAX_BYTES" =~ ^[0-9]+$ ]] || die "SALVAGE_MAX_UNTRACKED_BYTES is not a number"

[[ "$(git rev-parse --is-inside-work-tree)" == "true" ]] || die "not inside a git work tree"
TOP="$(git rev-parse --show-toplevel)" || die "git rev-parse --show-toplevel failed"
cd "$TOP"
HEAD_SHA="$(git rev-parse --verify "HEAD^{commit}")" || die "cannot resolve HEAD"
git cat-file -e "${PRE_HEAD}^{commit}" || die "PRE_HEAD is not a commit in this repository"

WORK="$(mktemp -d)" || die "mktemp failed"
trap 'rm -rf "$WORK"' EXIT

git status --porcelain=v1 -uall > "$WORK/status.txt" || die "git status failed"
git rev-list --reverse "${PRE_HEAD}..HEAD" > "$WORK/commits.txt" || die "git rev-list failed"
COMMITS="$(wc -l < "$WORK/commits.txt" | tr -d ' ')"

summary() {
  [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] || return 0
  printf '%s\n' "$@" >> "$GITHUB_STEP_SUMMARY"
}

if [[ ! -s "$WORK/status.txt" && "$HEAD_SHA" == "$PRE_HEAD" ]]; then
  echo "run-task-salvage: work tree clean and HEAD == PRE_HEAD; nothing to save"
  summary "## Salvage unpushed work" "Nothing to save: work tree clean and no local commits."
  echo "saved=false" >> "$GITHUB_OUTPUT"
  exit 0
fi

OUT="$WORK/out"
mkdir "$OUT"
cp "$WORK/status.txt" "$OUT/status.txt"
MANIFEST="$OUT/manifest.txt"
{
  echo "task=${TASK}"
  echo "branch=${BRANCH}"
  echo "pre_head=${PRE_HEAD}"
  echo "head=${HEAD_SHA}"
  echo "commits=${COMMITS}"
} > "$MANIFEST"

# 1. Local commits.
if [[ "$COMMITS" -gt 0 ]]; then
  MERGES="$(git rev-list --merges --count "${PRE_HEAD}..HEAD")" || die "git rev-list --merges failed"
  if [[ "$MERGES" -eq 0 ]] && git merge-base --is-ancestor "$PRE_HEAD" HEAD; then
    git format-patch --stdout --binary "${PRE_HEAD}..HEAD" > "$OUT/commits.patch" || die "git format-patch failed"
    echo "commits_format=format-patch" >> "$MANIFEST"
  else
    git diff --binary --no-renames "$PRE_HEAD" HEAD > "$OUT/commits.patch" || die "git diff PRE_HEAD HEAD failed"
    echo "commits_format=diff" >> "$MANIFEST"
  fi
  git log --no-decorate --format='commit %H' "${PRE_HEAD}..HEAD" >> "$MANIFEST" || die "git log failed"
fi

# 2. Changes to tracked files (staged and unstaged) against HEAD.
git diff --binary --no-renames HEAD > "$WORK/worktree.patch" || die "git diff HEAD failed"
if [[ -s "$WORK/worktree.patch" ]]; then
  mv "$WORK/worktree.patch" "$OUT/worktree.patch"
fi

# 3. Untracked, not ignored files.
git ls-files --others --exclude-standard -z > "$WORK/untracked.z" || die "git ls-files failed"
: > "$WORK/keep.z"
TOTAL=0
KEPT=0
while IFS= read -r -d '' p; do
  if [[ "$p" == *$'\n'* ]]; then
    echo "omitted_bad_name=1" >> "$MANIFEST"
    continue
  fi
  if [[ "$p" == */ || "$p" == .git/* || "$p" == */.git/* ]]; then
    echo "omitted_nested_repo ${p}" >> "$MANIFEST"
    continue
  fi
  base="${p##*/}"
  case "$base" in
    .env*|*.pem|*.key|id_rsa*)
      echo "omitted_sensitive ${p}" >> "$MANIFEST"
      continue
      ;;
  esac
  size="$(stat -c %s -- "$p")" || die "stat failed"
  TOTAL=$((TOTAL + size))
  KEPT=$((KEPT + 1))
  printf '%s\0' "$p" >> "$WORK/keep.z"
done < "$WORK/untracked.z"

if [[ "$KEPT" -gt 0 ]]; then
  if [[ "$TOTAL" -gt "$MAX_BYTES" ]]; then
    echo "untracked_omitted_too_large total_bytes=${TOTAL} limit_bytes=${MAX_BYTES}" >> "$MANIFEST"
    while IFS= read -r -d '' p; do
      echo "untracked_omitted_too_large ${p}" >> "$MANIFEST"
    done < "$WORK/keep.z"
  else
    tar --create --gzip --file "$OUT/untracked.tar.gz" --no-recursion --null --files-from "$WORK/keep.z" \
      || die "tar failed"
  fi
fi

for f in status.txt commits.patch worktree.patch untracked.tar.gz; do
  [[ -f "$OUT/$f" ]] || continue
  sum="$(sha256sum "$OUT/$f")" || die "sha256sum failed"
  echo "file ${f} $(stat -c %s -- "$OUT/$f") ${sum%% *}" >> "$MANIFEST"
done

mv "$OUT" "$SALVAGE_DIR" || die "cannot create SALVAGE_DIR"
echo "run-task-salvage: saved to SALVAGE_DIR (commits=${COMMITS}, untracked kept=${KEPT})"
summary "## Salvage unpushed work" \
  "Saved: local commits=${COMMITS}, untracked files kept=${KEPT}." \
  "Artifact: run-task-salvage-${TASK}-${GITHUB_RUN_ID:-<run_id>} (7 days). See docs/RUNBOOK.md (O-043) to restore it."
echo "saved=true" >> "$GITHUB_OUTPUT"
