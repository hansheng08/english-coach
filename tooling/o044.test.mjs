// O-044: the run-task SKILL has an "## 結束前" section (no background work, save before exit).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { missingSkillSnippets, REQUIRED_SKILL_SNIPPETS } from '../.github/scripts/claude-permission-check.mjs';
import { lintText } from '../.github/scripts/fail-open-lint.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SKILL_PATH = '.claude/skills/run-task/SKILL.md';
const SELF_PATH = 'tooling/o044.test.mjs';
const skill = readFileSync(join(here, '..', SKILL_PATH), 'utf8');
const HEADING = '## 結束前';

function sectionOf(md) {
  const start = md.indexOf(`\n${HEADING}\n`);
  if (start < 0) return null;
  const rest = md.slice(start + 1 + HEADING.length);
  const next = rest.search(/\n## /);
  return next < 0 ? rest : rest.slice(0, next);
}

function stepNumbers(md) {
  return [...md.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
}

function frontmatter(md) {
  return md.split('\n---\n')[0] ?? '';
}

// Every claim the tests make about the new section, as a list of [name, predicate(md)].
const CLAIMS = [
  ['has section', (md) => sectionOf(md) !== null],
  ['section before 有畫面的任務', (md) => md.indexOf(HEADING) > 0 && md.indexOf(HEADING) < md.indexOf('## 有畫面的任務')],
  ['background ban', (md) => (sectionOf(md) ?? '').includes('run_in_background') && (sectionOf(md) ?? '').includes('背景 Bash')],
  ['foreground wait', (md) => (sectionOf(md) ?? '').includes('前景') && (sectionOf(md) ?? '').includes('稍後再做')],
  ['pushed before exit', (md) => /結束對話前.*commit 並 push/.test(sectionOf(md) ?? '')],
  ['steps 1..11', (md) => stepNumbers(md).join(',') === '1,2,3,4,5,6,7,8,9,10,11'],
  ['no resend words', (md) => !/拆開|改寫|繞過|換寫法/.test(sectionOf(md) ?? '')],
];

describe('O-044 SKILL 結束前', () => {
  it('(AC-O44-1) (TC-1) has the section and steps are exactly 1..11, frontmatter untouched', () => {
    expect(sectionOf(skill)).not.toBeNull();
    expect(stepNumbers(skill)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(frontmatter(skill)).toContain(
      'allowed-tools: Read, Write, Edit, Glob, Grep, Bash(git *), Bash(pnpm install --frozen-lockfile*), Bash(pnpm install --no-frozen-lockfile), Bash(pnpm check *), Bash(pnpm typecheck *), Bash(pnpm lint *), Bash(pnpm arch *), Bash(pnpm test *), Bash(pnpm e2e *), Bash(pnpm check:ac*), Bash(pnpm db:test*)',
    );
    expect(skill.indexOf(HEADING)).toBeLessThan(skill.indexOf('## 有畫面的任務'));
    expect(sectionOf(skill).trim().split('\n').length).toBeLessThanOrEqual(12);
  });

  it('(AC-O44-2) (TC-2) forbids background agents and background Bash, requires foreground wait', () => {
    const s = sectionOf(skill);
    for (const w of ['run_in_background', '背景 Bash', '前景', '必須等它回傳結果', '稍後再做']) expect(s).toContain(w);
  });

  it('(AC-O44-2) (TC-3) requires commit and push before exit, partial push, and 未完成事項', () => {
    const s = sectionOf(skill);
    for (const w of ['結束對話前', 'commit 並 push', '第 6 步三次獨立 Bash', '已完成的部分照常 commit 並 push', '未完成事項']) {
      expect(s).toContain(w);
    }
  });

  it('(AC-O44-2) (TC-4) other files still pushed when blocked; list paths and 權限被拒 when commit/push blocked', () => {
    const s = sectionOf(skill);
    for (const w of ['其他已完成的檔案仍要 commit 並 push', '未提交的檔案路徑', '權限被拒']) expect(s).toContain(w);
  });

  it('(AC-O44-3) (TC-5) existing clauses unchanged and required snippets present', () => {
    expect(missingSkillSnippets(skill)).toEqual([]);
    expect(REQUIRED_SKILL_SNIPPETS.length).toBeGreaterThan(0);
    for (const h of ['## 有畫面的任務', '## commit／push 與工具使用', '## 報告：權限被拒（必填）']) expect(skill).toContain(h);
    expect(skill).toContain('指令被權限擋下時，不得拆成幾條重送或換寫法繞過');
  });

  it('(AC-O44-3) (TC-6) new section never allows splitting, rewriting or bypassing a resend', () => {
    expect(sectionOf(skill)).not.toMatch(/拆開|改寫|繞過|換寫法|拆成/);
  });

  it('(AC-O44-4) (TC-7) every weakening makes at least one claim fail', () => {
    for (const [name, ok] of CLAIMS) expect(ok(skill), `baseline ${name}`).toBe(true);
    const sec = sectionOf(skill);
    const mutants = {
      removeSection: skill.replace(sec, '\n'),
      dropBackgroundBan: skill.replace('run_in_background', 'x'),
      dropBackgroundBash: skill.replace('背景 Bash', 'x'),
      dropPushBeforeExit: skill.replace('結束對話前', '稍後'),
      asStep12: skill.replace(HEADING, '12. 結束前'),
      allowResend: skill.replace(sec, `${sec}\n- 被擋時可拆開重送。\n`),
      allowRewrite: skill.replace(sec, `${sec}\n- 可改寫後再送。\n`),
      allowBypass: skill.replace(sec, `${sec}\n- 可繞過。\n`),
    };
    for (const [label, md] of Object.entries(mutants)) {
      const failed = CLAIMS.filter(([, ok]) => !ok(md)).map(([n]) => n);
      expect(failed.length, `mutant ${label} must fail a claim`).toBeGreaterThan(0);
    }
  });

  it('(AC-O44-5) (TC-8) test ids present and no unallowed fail-open patterns in this file', () => {
    const self = readFileSync(join(here, '..', SELF_PATH), 'utf8');
    for (const n of [1, 2, 3, 4, 5]) expect(self).toContain(`(AC-O44-${n})`);
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) expect(self).toContain(`(TC-${n})`);
    expect(lintText(self, SELF_PATH)).toEqual([]);
  });
});
