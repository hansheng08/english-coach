#!/usr/bin/env bash
# Asserted cases for run-task-merge-main.sh (O-034). Uses the REAL
# tooling/task-file.mjs and tooling/qa-owner.mjs on a throwaway git repo.
# Zero network. Each case asserts the exit code and merge / skip behaviour.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/run-task-merge-main.sh"
TOOLING="$(cd "$HERE/../.." && pwd)/tooling"
WF="$HERE/../workflows/claude-run-task.yml"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAIL=0

write_task() {
  local dest="$1" id="$2" branch="$3" merge="${4:-absent}"
  {
    printf '# %s：x\n\n## 分支\n`%s`\n\n## 檔案範圍\n### 要做\n- `tooling/*.mjs`\n' "$id" "$branch"
    if [[ "$merge" == "yes" ]]; then
      printf '\n## 合併 origin/main\n是\n'
    elif [[ "$merge" == "no" ]]; then
      printf '\n## 合併 origin/main\n否\n'
    fi
  } > "$dest"
}

init_repo() {
  local dir="$1"
  git init -q -b main "$dir"
  cd "$dir"
  git config user.email t@example.invalid
  git config user.name t
  mkdir -p docs/tasks
  write_task docs/tasks/T-980.md T-980 task/T-980 absent
  echo base > app.txt
  echo base > other.txt
  git add docs/tasks/T-980.md app.txt other.txt
  git commit -qm "M0"
  git update-ref refs/remotes/origin/main HEAD
}

# run_in <dir> <name> <want exit> [env...]
run_in() {
  local dir="$1" name="$2" want="$3"
  shift 3
  local rt="$WORK/rt"
  rm -rf "$rt"
  mkdir -p "$rt"
  : > "$WORK/gh_out"
  local main_before origin_before
  main_before="$(git -C "$dir" rev-parse refs/heads/main)"
  origin_before="$(git -C "$dir" rev-parse refs/remotes/origin/main 2>/dev/null || echo none)"
  local ec
  set +e
  env -i PATH="$PATH" HOME="$HOME" GIT_EDITOR=true \
    RUNNER_TEMP="$rt" GITHUB_OUTPUT="$WORK/gh_out" TOOLING_DIR="$TOOLING" \
    MAIN_URL="$dir" TASK=T-980 BRANCH=task/T-980 \
    "$@" bash "$SCRIPT" > "$WORK/out" 2>&1
  ec=$?
  set -e
  local main_after origin_after
  main_after="$(git -C "$dir" rev-parse refs/heads/main)"
  origin_after="$(git -C "$dir" rev-parse refs/remotes/origin/main 2>/dev/null || echo none)"
  if [[ "$main_after" != "$main_before" ]]; then
    echo "CASE FAIL: ${name}: refs/heads/main moved (${main_before:0:7} -> ${main_after:0:7})"
    cat "$WORK/out"
    FAIL=1
    return
  fi
  if [[ "$origin_after" != "$origin_before" ]]; then
    echo "CASE FAIL: ${name}: origin/main moved"
    cat "$WORK/out"
    FAIL=1
    return
  fi
  if [[ "$ec" -ne "$want" ]]; then
    echo "CASE FAIL: ${name}: exit=${ec} (want ${want})"
    cat "$WORK/out"
    FAIL=1
  else
    echo "CASE OK: ${name}: exit=${ec}"
  fi
}

expect_out() {
  local needle="$1" name="$2"
  if grep -qF "$needle" "$WORK/out"; then
    echo "CASE OK: ${name}: log has expected text"
  else
    echo "CASE FAIL: ${name}: missing '${needle}'"
    cat "$WORK/out"
    FAIL=1
  fi
}

expect_gh() {
  local needle="$1" name="$2"
  if grep -qF "$needle" "$WORK/gh_out"; then
    echo "CASE OK: ${name}: GITHUB_OUTPUT has ${needle}"
  else
    echo "CASE FAIL: ${name}: GITHUB_OUTPUT missing ${needle}"
    cat "$WORK/gh_out"
    FAIL=1
  fi
}


clean_throwaway() {
  if [[ -f .git/MERGE_HEAD ]]; then git merge --abort; fi
  git checkout -q -- .
}

# ---------- persist-credentials / frozen prompt bits ----------
if grep -Eq 'persist-credentials:[[:space:]]*true' "$WF" || ! grep -Eq 'persist-credentials:[[:space:]]*false' "$WF"; then
  echo "CASE FAIL: persist-credentials is not false in claude-run-task.yml"
  FAIL=1
else
  echo "CASE OK: persist-credentials stays false"
fi
if grep -q 'steps.merge_main.outputs.claude_hint' "$WF" && grep -q '不合併' "$WF"; then
  echo "CASE OK: (AC-O34-7) (AC-O34-12) (TC-15) prompt keeps 不合併 and interpolates claude_hint"
else
  echo "CASE FAIL: (AC-O34-7) (TC-15) prompt wiring missing"
  FAIL=1
fi

# ---------- shared fixture ----------
REPO="$WORK/repo"
init_repo "$REPO"
cd "$REPO"
M0="$(git rev-parse HEAD)"
git switch -q -c task/T-980
echo branch > app.txt
git add app.txt
git commit -qm "B1: branch work"
B1="$(git rev-parse HEAD)"
git update-ref refs/remotes/origin/task/T-980 "$B1"
git switch -q main
echo main1 > other.txt
git add other.txt
git commit -qm "M1: main only"
M1="$(git rev-parse HEAD)"
git update-ref refs/remotes/origin/main "$M1"

# TC-5: no flag, existing branch, detached at PRE_HEAD. No merge.
git switch -q --detach "$B1"
PRE_B1="$B1"
HEAD_BEFORE="$(git rev-parse HEAD)"
write_task "$WORK/rt-placeholder" T-980 task/T-980 absent
# linted file without flag
rm -rf "$WORK/rt0" && mkdir -p "$WORK/rt0"
write_task "$WORK/rt0/linted-task.md" T-980 task/T-980 absent
# put an old task file on the branch (no flag)
run_in "$REPO" "(AC-O34-3) (TC-5) no flag, existing branch -> no merge" 0 \
  RUNNER_TEMP="$WORK/rt0" PRE_HEAD="$PRE_B1"
expect_out "skip merge (flag=false; remote_branch=1)" "(AC-O34-3) (TC-5) skip log"
if [[ "$(git rev-parse HEAD)" == "$HEAD_BEFORE" ]]; then
  echo "CASE OK: (AC-O34-3) (TC-5) HEAD unchanged"
else
  echo "CASE FAIL: (AC-O34-3) (TC-5) HEAD changed"
  FAIL=1
fi
# linted task was restored
if [[ -f docs/tasks/T-980.md ]]; then
  echo "CASE OK: (AC-O34-3) linted task restored after skip"
else
  echo "CASE FAIL: (AC-O34-3) linted task not restored"
  FAIL=1
fi

# TC-4: MERGE_REF set -> refuse, no merge commit
git switch -q --detach "$B1"
rm -rf "$WORK/rt4" && mkdir -p "$WORK/rt4"
write_task "$WORK/rt4/linted-task.md" T-980 task/T-980 yes
HEAD_BEFORE="$(git rev-parse HEAD)"
run_in "$REPO" "(AC-O34-2) (TC-4) MERGE_REF of another branch is refused" 1 \
  RUNNER_TEMP="$WORK/rt4" PRE_HEAD="$B1" MERGE_REF=origin/task/T-980
expect_out "refusing MERGE_REF/MERGE_SHA" "(AC-O34-2) (TC-4) error"
if [[ "$(git rev-parse HEAD)" == "$HEAD_BEFORE" ]] && [[ ! -f .git/MERGE_HEAD ]]; then
  echo "CASE OK: (AC-O34-2) (TC-4) no merge commit or MERGE_HEAD"
else
  echo "CASE FAIL: (AC-O34-2) (TC-4) tree changed"
  FAIL=1
fi

# TC-6: no remote task branch, on main, flag true -> skip, main pointer stays
git switch -q main
rm -rf "$WORK/rt6" && mkdir -p "$WORK/rt6"
write_task "$WORK/rt6/linted-task.md" T-980 task/T-980 yes
# hide remote task branch
git update-ref -d refs/remotes/origin/task/T-980
MAIN_PTR="$(git rev-parse refs/heads/main)"
run_in "$REPO" "(AC-O34-4) (TC-6) no remote branch, on main, flag true -> skip" 0 \
  RUNNER_TEMP="$WORK/rt6" PRE_HEAD="$M1"
expect_out "skip merge (flag=true; remote_branch=0)" "(AC-O34-4) (TC-6) skip log"
if [[ "$(git rev-parse refs/heads/main)" == "$MAIN_PTR" ]] && [[ "$(git symbolic-ref --short HEAD)" == "main" ]]; then
  echo "CASE OK: (AC-O34-4) (TC-6) still on main, pointer unchanged"
else
  echo "CASE FAIL: (AC-O34-4) (TC-6) main moved or left"
  FAIL=1
fi
git update-ref refs/remotes/origin/task/T-980 "$B1"

# TC-7: remote task branch exists, but we are on main (same SHA as PRE_HEAD=main tip if we set PRE_HEAD to main? Need HEAD==PRE_HEAD and on main with remote existing.)
# Use a second id? PRE_HEAD must be current HEAD. Put task branch at M1 as well? No, task is at B1.
# To have HEAD==PRE_HEAD while on main: PRE_HEAD=M1, and we're on main. Remote task exists at B1.
# Then the script fails either "HEAD != PRE_HEAD" if we passed B1, or if we pass M1 as PRE_HEAD while on main with remote existing: HEAD==PRE_HEAD==M1, branch is main, remote exists -> die "existing task branch but HEAD is on main"
git switch -q main
rm -rf "$WORK/rt7" && mkdir -p "$WORK/rt7"
write_task "$WORK/rt7/linted-task.md" T-980 task/T-980 yes
run_in "$REPO" "(AC-O34-4) (TC-7) existing remote branch but HEAD is on main -> fail" 1 \
  RUNNER_TEMP="$WORK/rt7" PRE_HEAD="$M1"
expect_out "existing task branch task/T-980 but HEAD is on main" "(AC-O34-4) (TC-7) error"

# TC-9 already up to date: attach at a tip that already contains main (checkout B1, merge M1 cleanly first as setup? B1 is based on M0, M1 only changes other.txt -> clean merge)
clean_throwaway
git switch -q --detach "$B1"
rm -rf "$WORK/rt9" && mkdir -p "$WORK/rt9"
write_task "$WORK/rt9/linted-task.md" T-980 task/T-980 yes
run_in "$REPO" "(AC-O34-5) (AC-O34-6) (TC-8) (TC-9) flag true, detached PRE_HEAD, clean merge" 0 \
  RUNNER_TEMP="$WORK/rt9" PRE_HEAD="$B1"
expect_out "attached local task/T-980 at ${B1}" "(AC-O34-5) (TC-8) attached branch"
expect_out "merge ok" "(AC-O34-6) (TC-9) clean merge"
expect_gh "merge_state=clean" "(AC-O34-6) merge_state"
# named branch at merge result, first parent is B1 (PRE_HEAD)
if [[ "$(git symbolic-ref --short HEAD)" == "task/T-980" ]] \
  && git merge-base --is-ancestor "$B1" HEAD \
  && git merge-base --is-ancestor "$M1" HEAD; then
  echo "CASE OK: (AC-O34-5) (TC-8) on task/T-980, PRE_HEAD and main are ancestors"
else
  echo "CASE FAIL: (AC-O34-5) (TC-8) branch/ancestry after clean merge"
  git log --oneline -5
  FAIL=1
fi
# PRE_HEAD recorded value is still B1, not the new HEAD
if [[ "$(git rev-parse HEAD)" != "$B1" ]]; then
  echo "CASE OK: (AC-O34-11) (TC-14) HEAD moved past PRE_HEAD ${B1:0:7}"
else
  echo "CASE FAIL: (AC-O34-11) (TC-14) HEAD did not move"
  FAIL=1
fi
# linted file restored after merge
if grep -q '合併 origin/main' docs/tasks/T-980.md; then
  echo "CASE OK: (AC-O34-5) linted task restored after merge"
else
  echo "CASE FAIL: (AC-O34-5) linted task not restored after merge"
  cat docs/tasks/T-980.md
  FAIL=1
fi

# Already up to date: run again at the new tip with PRE_HEAD=current
clean_throwaway
CUR="$(git rev-parse HEAD)"
git switch -q --detach "$CUR"
rm -rf "$WORK/rt9b" && mkdir -p "$WORK/rt9b"
write_task "$WORK/rt9b/linted-task.md" T-980 task/T-980 yes
run_in "$REPO" "(AC-O34-6) (TC-9) already up to date" 0 \
  RUNNER_TEMP="$WORK/rt9b" PRE_HEAD="$CUR"
expect_out "merge ok" "(AC-O34-6) (TC-9) already up to date log"
if [[ "$(git rev-parse HEAD)" == "$CUR" ]]; then
  echo "CASE OK: (AC-O34-6) (TC-9) HEAD unchanged when already up to date"
else
  echo "CASE FAIL: (AC-O34-6) (TC-9) unexpected new commit"
  FAIL=1
fi

# Reads the linted file, not the worktree copy (worktree has no flag, linted has 是 — already covered).
# Inverse: linted absent-flag, worktree has 是 -> skip
clean_throwaway
git switch -q --detach "$B1"
# worktree task file with 是
write_task docs/tasks/T-980.md T-980 task/T-980 yes
rm -rf "$WORK/rtF" && mkdir -p "$WORK/rtF"
write_task "$WORK/rtF/linted-task.md" T-980 task/T-980 absent
HEAD_BEFORE="$(git rev-parse HEAD)"
run_in "$REPO" "(AC-O34-3) linted file without flag wins over worktree 是" 0 \
  RUNNER_TEMP="$WORK/rtF" PRE_HEAD="$B1"
if [[ "$(git rev-parse HEAD)" == "$HEAD_BEFORE" ]]; then
  echo "CASE OK: (AC-O34-3) did not merge when linted flag is false"
else
  echo "CASE FAIL: (AC-O34-3) merged despite linted flag false"
  FAIL=1
fi

# Dirty tree before merge -> fail
clean_throwaway
git switch -q --detach "$B1"
echo dirty >> app.txt
rm -rf "$WORK/rtD" && mkdir -p "$WORK/rtD"
write_task "$WORK/rtD/linted-task.md" T-980 task/T-980 yes
run_in "$REPO" "(AC-O34-5) dirty work tree refuses to merge" 1 \
  RUNNER_TEMP="$WORK/rtD" PRE_HEAD="$B1"
expect_out "work tree is dirty" "(AC-O34-5) dirty error"
git checkout -q -- app.txt

# TC-10 conflicts: change app.txt on main too
git switch -q main
echo main-app > app.txt
git add app.txt
git commit -qm "M2: conflict with branch"
M2="$(git rev-parse HEAD)"
git update-ref refs/remotes/origin/main "$M2"
clean_throwaway
git switch -q --detach "$B1"
rm -rf "$WORK/rt10" && mkdir -p "$WORK/rt10"
write_task "$WORK/rt10/linted-task.md" T-980 task/T-980 yes
run_in "$REPO" "(AC-O34-7) (TC-10) content conflict -> exit 0, MERGE_HEAD stays" 0 \
  RUNNER_TEMP="$WORK/rt10" PRE_HEAD="$B1"
expect_out "conflicts; leaving MERGE_HEAD" "(AC-O34-7) (TC-10) conflict log"
expect_out "app.txt" "(AC-O34-7) (TC-10) lists unmerged path"
expect_gh "merge_state=conflict" "(AC-O34-7) merge_state"
HINT='workflow 已開始合併 origin/main；用編輯、明確路徑的 git add、git commit --no-edit 或 -m 完成；不得執行 git merge 或 merge --abort；不得把 HEAD 重設回遠端舊尖端'
expect_gh "$HINT" "(AC-O34-7) (TC-15) claude_hint text"
if [[ -f .git/MERGE_HEAD ]] && [[ "$(git symbolic-ref --short HEAD)" == "task/T-980" ]]; then
  echo "CASE OK: (AC-O34-7) (TC-10) MERGE_HEAD present on task/T-980"
else
  echo "CASE FAIL: (AC-O34-7) (TC-10) MERGE_HEAD or branch missing"
  FAIL=1
fi
# linted restored even with conflicts
if grep -q '合併 origin/main' docs/tasks/T-980.md; then
  echo "CASE OK: (AC-O34-5) linted task restored after conflict"
else
  echo "CASE FAIL: (AC-O34-5) linted task missing after conflict"
  FAIL=1
fi
# leave a clean tree for later cases: abort the in-progress merge in the throwaway repo
git merge --abort
clean_throwaway

# TC-11 fetch failure
git switch -q --detach "$B1"
rm -rf "$WORK/rt11" && mkdir -p "$WORK/rt11"
write_task "$WORK/rt11/linted-task.md" T-980 task/T-980 yes
run_in "$REPO" "(AC-O34-8) (TC-11) fetching main fails -> exit 1" 1 \
  RUNNER_TEMP="$WORK/rt11" PRE_HEAD="$B1" MAIN_URL="$WORK/no-such-repo"
expect_out "main-fetch" "(AC-O34-8) (TC-11) main-fetch error"

# TC-11 no MAIN_URL and no GITHUB_REPOSITORY
clean_throwaway
git switch -q --detach "$B1"
rm -rf "$WORK/rt11b" && mkdir -p "$WORK/rt11b"
write_task "$WORK/rt11b/linted-task.md" T-980 task/T-980 yes
# run_in always sets MAIN_URL=$dir; override empty
run_in "$REPO" "(AC-O34-8) (TC-11) no MAIN_URL and no GITHUB_REPOSITORY -> exit 1" 1 \
  RUNNER_TEMP="$WORK/rt11b" PRE_HEAD="$B1" MAIN_URL=
expect_out "main-fetch: GITHUB_REPOSITORY" "(AC-O34-8) (TC-11) GITHUB_REPOSITORY error"

# TC-11 QA-owned conflict
git switch -q main
# reset app.txt conflict already on M2 vs B1; add QA file change on both
clean_throwaway
git switch -q --detach "$B1"
# rebuild a QA conflict on a new pair of commits from B1/M0...
# On branch tip B1, add a qa file; on main M2, add different content to the same qa file.
git switch -q -C task/T-980 "$B1"
mkdir -p tooling
echo qa-branch > tooling/x.qa.test.ts
git add tooling/x.qa.test.ts
git commit -qm "B2: qa file"
B2="$(git rev-parse HEAD)"
git update-ref refs/remotes/origin/task/T-980 "$B2"
git switch -q main
mkdir -p tooling
echo qa-main > tooling/x.qa.test.ts
git add tooling/x.qa.test.ts
git commit -qm "M3: qa file on main"
M3="$(git rev-parse HEAD)"
git update-ref refs/remotes/origin/main "$M3"
git switch -q --detach "$B2"
rm -rf "$WORK/rt11q" && mkdir -p "$WORK/rt11q"
write_task "$WORK/rt11q/linted-task.md" T-980 task/T-980 yes
run_in "$REPO" "(AC-O34-8) (TC-11) QA-owned conflict path -> exit 1" 1 \
  RUNNER_TEMP="$WORK/rt11q" PRE_HEAD="$B2"
expect_out "QA-owned path in unmerged list" "(AC-O34-8) (TC-11) QA error"
# should not have exited 0 leaving MERGE_HEAD as success; failure after merge started may still have MERGE_HEAD
# that's ok: step failed so Claude will not run.

# Invalid TASK / BRANCH / PRE_HEAD
if [[ -f .git/MERGE_HEAD ]]; then git merge --abort; fi
git switch -q --detach "$B2" >/dev/null 2>&1 || git switch -q --detach "$B1"
rm -rf "$WORK/rtI" && mkdir -p "$WORK/rtI"
write_task "$WORK/rtI/linted-task.md" T-980 task/T-980 yes
run_in "$REPO" "invalid TASK -> exit 1" 1 RUNNER_TEMP="$WORK/rtI" PRE_HEAD="$B1" TASK='T-980;x'
run_in "$REPO" "invalid BRANCH -> exit 1" 1 RUNNER_TEMP="$WORK/rtI" PRE_HEAD="$B1" BRANCH=main
run_in "$REPO" "bad PRE_HEAD -> exit 1" 1 RUNNER_TEMP="$WORK/rtI" PRE_HEAD=notasha

# ---------- mutations (AC-O34-13) (TC-16) ----------
kill_mutant() {
  local name="$1" want_behavior="$2"
  shift 2
  if [[ "$want_behavior" == "killed" ]]; then
    echo "CASE OK: (AC-O34-13) (TC-16) ${name}"
  else
    echo "CASE FAIL: (AC-O34-13) (TC-16) ${name} survived"
    FAIL=1
  fi
}

# Mutant: drop the flag check (treat every ticket as merge=true by setting MERGE_FLAG=true)
MUT="$WORK/mut-flag.sh"
python3 - "$SCRIPT" "$MUT" << 'PY'
import pathlib, sys
src = pathlib.Path(sys.argv[1]).read_text()
# Force the parsed flag to true after the node call assignment.
old = 'MERGE_FLAG="$(node --input-type=module -e \''
# Simpler: after the assignment line that writes MERGE_FLAG=..., append MERGE_FLAG=true
lines = src.splitlines(True)
out = []
for i,l in enumerate(lines):
    out.append(l)
    if l.startswith('MERGE_FLAG="$(') or (l.startswith("'") and i+1 < len(lines) and 'mergeOriginMain' in ''.join(lines[max(0,i-8):i+1])):
        pass
text = src
needle = "')\" || die \"cannot read mergeOriginMain of ${TASK}\"\n"
# find the end of the MERGE_FLAG assignment
idx = text.find('cannot read mergeOriginMain of ${TASK}"')
if idx < 0:
    raise SystemExit('needle not found')
end = text.find('\n', idx) + 1
text = text[:end] + 'MERGE_FLAG="true"\n' + text[end:]
pathlib.Path(sys.argv[2]).write_text(text)
PY
chmod +x "$MUT"
# no-flag case on B1 should now merge if mutant survives
# Reset repo to B1 detached, linted without flag, main is M3 (has other + app + qa changes vs B1 — messy).
# Use a fresh small repo for flag mutant to keep the merge clean.
MUTREPO="$WORK/mutrepo"
init_repo "$MUTREPO"
cd "$MUTREPO"
git switch -q -c task/T-980
echo branch > app.txt
git add app.txt && git commit -qm "b"
MB="$(git rev-parse HEAD)"
git update-ref refs/remotes/origin/task/T-980 "$MB"
git switch -q main
echo main1 > other.txt
git add other.txt && git commit -qm "m1"
git update-ref refs/remotes/origin/main HEAD
git switch -q --detach "$MB"
rm -rf "$WORK/rtM" && mkdir -p "$WORK/rtM"
write_task "$WORK/rtM/linted-task.md" T-980 task/T-980 absent
HEAD_BEFORE="$(git rev-parse HEAD)"
set +e
env -i PATH="$PATH" HOME="$HOME" GIT_EDITOR=true \
  RUNNER_TEMP="$WORK/rtM" GITHUB_OUTPUT="$WORK/gh_out" TOOLING_DIR="$TOOLING" \
  MAIN_URL="$MUTREPO" TASK=T-980 BRANCH=task/T-980 PRE_HEAD="$MB" \
  bash "$MUT" > "$WORK/out" 2>&1
mec=$?
set -e
if [[ "$(git rev-parse HEAD)" != "$HEAD_BEFORE" && "$mec" -eq 0 ]]; then
  kill_mutant "flag forced true -> merges without 是" killed
else
  echo "mutant flag output:"; cat "$WORK/out"
  kill_mutant "flag forced true -> merges without 是" survived
fi

# Mutant: drop MERGE_REF refusal
MUT2="$WORK/mut-ref.sh"
python3 - "$SCRIPT" "$MUT2" << 'PY'
import pathlib, sys
src = pathlib.Path(sys.argv[1]).read_text()
# remove the MERGE_REF / MERGE_SHA guard block
start = src.find('if [[ -n "${MERGE_REF:-}" || -n "${MERGE_SHA:-}" ]]; then')
if start < 0:
    raise SystemExit('guard not found')
end = src.find('fi\n', start) + 3
pathlib.Path(sys.argv[2]).write_text(src[:start] + src[end:])
PY
chmod +x "$MUT2"
cd "$MUTREPO"
clean_throwaway
git switch -q --detach "$MB"
rm -rf "$WORK/rtM2" && mkdir -p "$WORK/rtM2"
write_task "$WORK/rtM2/linted-task.md" T-980 task/T-980 yes
set +e
env -i PATH="$PATH" HOME="$HOME" GIT_EDITOR=true \
  RUNNER_TEMP="$WORK/rtM2" GITHUB_OUTPUT="$WORK/gh_out" TOOLING_DIR="$TOOLING" \
  MAIN_URL="$MUTREPO" TASK=T-980 BRANCH=task/T-980 PRE_HEAD="$MB" \
  MERGE_REF=origin/task/T-980 \
  bash "$MUT2" > "$WORK/out" 2>&1
mec=$?
set -e
if [[ "$mec" -ne 1 ]] || ! grep -q 'refusing MERGE_REF' "$WORK/out"; then
  # Good: the refusal is gone, mutant is killed by the TC-4 assertion.
  kill_mutant "MERGE_REF guard removed -> TC-4 no longer fails closed" killed
else
  cat "$WORK/out"
  kill_mutant "MERGE_REF guard removed -> TC-4 no longer fails closed" survived
fi

# Mutant: drop "on main" check
MUT3="$WORK/mut-main.sh"
python3 - "$SCRIPT" "$MUT3" << 'PY'
import pathlib, sys
src = pathlib.Path(sys.argv[1]).read_text()
start = src.find('if [[ "$remote_exists" -eq 1 && ( "$br" == "main" || "$br" == "master" ) ]]; then')
if start < 0:
    raise SystemExit('main guard not found')
end = src.find('fi\n', start) + 3
pathlib.Path(sys.argv[2]).write_text(src[:start] + src[end:])
PY
chmod +x "$MUT3"
cd "$MUTREPO"
clean_throwaway
git switch -q main
rm -rf "$WORK/rtM3" && mkdir -p "$WORK/rtM3"
write_task "$WORK/rtM3/linted-task.md" T-980 task/T-980 yes
MAIN_PTR="$(git rev-parse refs/heads/main)"
set +e
env -i PATH="$PATH" HOME="$HOME" GIT_EDITOR=true \
  RUNNER_TEMP="$WORK/rtM3" GITHUB_OUTPUT="$WORK/gh_out" TOOLING_DIR="$TOOLING" \
  MAIN_URL="$MUTREPO" TASK=T-980 BRANCH=task/T-980 PRE_HEAD="$(git rev-parse HEAD)" \
  bash "$MUT3" > "$WORK/out" 2>&1
mec=$?
set -e
if grep -q 'existing task branch task/T-980 but HEAD is on main' "$WORK/out"; then
  cat "$WORK/out"
  kill_mutant "main-branch guard removed" survived
else
  kill_mutant "main-branch guard removed" killed
fi
# ensure even the mutant did not move refs/heads/main? not required for kill.

# Mutant: treat conflicts as failure (exit 1 when MERGE_HEAD exists)
MUT4="$WORK/mut-conflict.sh"
python3 - "$SCRIPT" "$MUT4" << 'PY'
import pathlib, sys
src = pathlib.Path(sys.argv[1]).read_text()
src = src.replace('  write_out "$HINT" "conflict"\n  exit 0\n', '  write_out "$HINT" "conflict"\n  exit 1\n')
if 'exit 0\n' in src[src.find('conflicts; leaving MERGE_HEAD'):src.find('die "merge failed')]:
    # check replacement happened
    pass
if 'write_out "$HINT" "conflict"\n  exit 1\n' not in src:
    raise SystemExit('conflict exit mutation did not apply')
pathlib.Path(sys.argv[2]).write_text(src)
PY
chmod +x "$MUT4"
# conflict repo: both sides change app.txt
CON="$WORK/conrepo"
init_repo "$CON"
cd "$CON"
git switch -q -c task/T-980
echo branch > app.txt
git add app.txt && git commit -qm "b"
CB="$(git rev-parse HEAD)"
git update-ref refs/remotes/origin/task/T-980 "$CB"
git switch -q main
echo main-app > app.txt
git add app.txt && git commit -qm "m"
git update-ref refs/remotes/origin/main HEAD
git switch -q --detach "$CB"
rm -rf "$WORK/rtM4" && mkdir -p "$WORK/rtM4"
write_task "$WORK/rtM4/linted-task.md" T-980 task/T-980 yes
set +e
env -i PATH="$PATH" HOME="$HOME" GIT_EDITOR=true \
  RUNNER_TEMP="$WORK/rtM4" GITHUB_OUTPUT="$WORK/gh_out" TOOLING_DIR="$TOOLING" \
  MAIN_URL="$CON" TASK=T-980 BRANCH=task/T-980 PRE_HEAD="$CB" \
  bash "$MUT4" > "$WORK/out" 2>&1
mec=$?
set -e
if [[ "$mec" -eq 1 ]] && grep -q 'conflicts; leaving MERGE_HEAD' "$WORK/out"; then
  kill_mutant "conflict treated as failure (exit 1)" killed
else
  echo "mutant conflict output exit=${mec}"; cat "$WORK/out"
  kill_mutant "conflict treated as failure (exit 1)" survived
fi
# real script on same topology must exit 0
if [[ -f .git/MERGE_HEAD ]]; then git merge --abort; fi
clean_throwaway
git switch -q --detach "$CB"
rm -rf "$WORK/rtM4b" && mkdir -p "$WORK/rtM4b"
write_task "$WORK/rtM4b/linted-task.md" T-980 task/T-980 yes
set +e
env -i PATH="$PATH" HOME="$HOME" GIT_EDITOR=true \
  RUNNER_TEMP="$WORK/rtM4b" GITHUB_OUTPUT="$WORK/gh_out" TOOLING_DIR="$TOOLING" \
  MAIN_URL="$CON" TASK=T-980 BRANCH=task/T-980 PRE_HEAD="$CB" \
  bash "$SCRIPT" > "$WORK/out" 2>&1
mec=$?
set -e
if [[ "$mec" -eq 0 ]] && [[ -f .git/MERGE_HEAD ]]; then
  echo "CASE OK: (AC-O34-7) real script exits 0 on the same conflict topology"
else
  echo "CASE FAIL: real script on conflict topology exit=${mec}"
  cat "$WORK/out"
  FAIL=1
fi

if [[ "$FAIL" -ne 0 ]]; then
  echo "run-task-merge-main-test: FAILED"
  exit 1
fi
echo "run-task-merge-main-test: OK"
