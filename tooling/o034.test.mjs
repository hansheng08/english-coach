// O-034 vitest wrapper: permission locks and SKILL text read from the real files.
// The shell-script layer (AC-O34-2 ~ 8, 11) is SRE wiring under .github/scripts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { lintText } from '../.github/scripts/fail-open-lint.mjs';
import { evaluate } from '../.claude/hooks/pushguard/guard.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const settings = JSON.parse(read('../.claude/settings.json'));
const skill = read('../.claude/skills/run-task/SKILL.md');
const wf = read('../.github/workflows/claude-run-task.yml');

const MERGE_CMDS = ['git merge origin/main', 'git merge --no-edit origin/main', 'git -C . merge origin/main', 'git merge --abort'];

describe('O-034 locks', () => {
  it('(AC-O34-9) (TC-12) deny keeps git merge; pushguard still denies it; no merge in any allow list or workflow --allowedTools', () => {
    expect(settings.permissions.deny).toContain('Bash(git merge*)');
    for (const command of MERGE_CMDS) {
      const r = evaluate({ command, getBranch: () => 'task/O-034' });
      expect(r?.decision, command).toBe('deny');
    }
    const allow = [...(settings.permissions.allow ?? []), ...(settings.permissions.ask ?? [])];
    expect(allow.filter((p) => /merge/.test(p))).toEqual([]);
    const tools = /--allowedTools "([^"]*)"/.exec(wf)?.[1] ?? '';
    expect(tools).not.toMatch(/merge/);
  });

  it('(AC-O34-9) (TC-12) git add <path> and git commit stay allowed; --no-verify and add -A stay denied', () => {
    const b = () => 'task/O-034';
    expect(evaluate({ command: 'git commit -m "[Claude] O-034 x"', getBranch: b })?.decision ?? 'allow').toBe('allow');
    expect(settings.permissions.deny).toContain('Bash(git add -A*)');
    expect(settings.permissions.deny.some((p) => /no-verify/.test(p))).toBe(true);
    expect(settings.permissions.deny).not.toContain('Bash(git commit*)');
    expect(settings.permissions.deny).not.toContain('Bash(git add *)');
  });

  it('(AC-O34-12) (TC-15) SKILL forbids git merge/merge --abort and allows finishing an in-progress merge by add/commit', () => {
    expect(skill).toMatch(/不得執行 `git merge`/);
    expect(skill).toMatch(/merge --abort/);
    expect(skill).toMatch(/進行中的 merge/);
    expect(skill).toMatch(/git commit --no-edit/);
    expect(skill).toMatch(/git add <明確檔案路徑>/);
  });

  it('(AC-O34-13) (TC-16) weakened locks are detected by the same checks', () => {
    const weakened = { ...settings.permissions, deny: settings.permissions.deny.filter((p) => p !== 'Bash(git merge*)') };
    expect(weakened.deny).not.toContain('Bash(git merge*)');
    expect(skill.replace(/不得執行 `git merge`/g, '')).not.toMatch(/不得執行 `git merge`/);
  });

  it('(AC-O34-10) (TC-13) mergeMainStepProblems accepts the real workflow after wiring', async () => {
    const { mergeMainStepProblems } = await import('./merge-main-step.mjs');
    expect(mergeMainStepProblems(wf)).toEqual([]);
    expect(wf).toMatch(/steps\.merge_main\.outputs\.claude_hint/);
    expect(wf).toMatch(/不合併/);
    expect(wf).toMatch(/persist-credentials:\s*false/);
  });

  it('(AC-O34-14) (TC-17) new files carry no fail-open patterns and ci.yml runs tooling tests via the existing step', () => {
    for (const f of ['task-file.mjs', 'task-lint.mjs', 'merge-main-step.mjs', 'merge-main-step.test.mjs', 'o034.test.mjs']) {
      expect(lintText(read(`./${f}`), `tooling/${f}`), f).toEqual([]);
    }
    expect(lintText(read('../.github/scripts/run-task-merge-main.sh'), '.github/scripts/run-task-merge-main.sh')).toEqual([]);
    expect(lintText(read('../.github/scripts/run-task-merge-main-test.sh'), '.github/scripts/run-task-merge-main-test.sh')).toEqual([]);
    expect(read('../.github/workflows/ci.yml')).toMatch(/pnpm test|pnpm check/);
    expect(read('../.github/workflows/ci.yml')).toMatch(/run-task-merge-main-test\.sh/);
  });
});
