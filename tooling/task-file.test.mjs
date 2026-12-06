import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { acPrefix, globOverlaps, hasStringMarks, isRepoPathMention, matchGlob, mentionsInLintedSections, multiPathScopeItems, parseTaskFile } from './task-file.mjs';
import { checkScope } from './scope-check.mjs';

describe('task-file', () => {
  it('(AC-O8-5) (TC-20) matchGlob: * and ? stay inside a segment, ** crosses segments', () => {
    expect(matchGlob('tooling/*.mjs', 'tooling/a.mjs')).toBe(true);
    expect(matchGlob('tooling/*.mjs', 'tooling/sub/a.mjs')).toBe(false);
    expect(matchGlob('tooling/**', 'tooling/sub/a.mjs')).toBe(true);
    expect(matchGlob('a/**/b', 'a/b')).toBe(true);
    expect(matchGlob('a.b', 'aXb')).toBe(false);
    expect(matchGlob('vitest.config.ts', 'vitest.config.ts')).toBe(true);
  });

  it('(AC-O35-1) (TC-1) globOverlaps: four overlapping pairs true, a/x.ts vs a/x.test.ts false, bad input false', () => {
    expect(globOverlaps('a/**', 'a/b/c.ts')).toBe(true);
    expect(globOverlaps('a/*.ts', 'a/b.ts')).toBe(true);
    expect(globOverlaps('a/**', 'a/b/**')).toBe(true);
    expect(globOverlaps('a/x.ts', 'a/x.ts')).toBe(true);
    expect(globOverlaps('a/x.ts', 'a/x.test.ts')).toBe(false);
    expect(globOverlaps('a/*.ts', 'a/b/c.ts')).toBe(false);
    expect(globOverlaps('a/**/b.ts', 'a/b.ts')).toBe(true);
    expect(globOverlaps('**/*.qa.test.ts', 'apps/web/x.ts')).toBe(false);
    expect(globOverlaps('a?.ts', 'ab.ts')).toBe(true);
    expect(globOverlaps('a?.ts', 'a/.ts')).toBe(false);
    expect(globOverlaps(undefined, 'a')).toBe(false);
    expect(globOverlaps('', '')).toBe(false);
  });

  it('(AC-O35-1) (TC-2) isRepoPathMention rejects commands, unrooted names, branch names, spaces, URLs', () => {
    for (const t of ['pnpm check', 'git push -u origin task/O-035', 'foo/bar.ts', 'docs/o-035-o-036', 'docs/tasks/ x', 'https://docs/x.md', 'isQaTestFile', 'a.md', '', 'docs', 'tooling/task file.mjs']) {
      expect(isRepoPathMention(t), t).toBe(false);
    }
    expect(isRepoPathMention(undefined)).toBe(false);
  });

  it('(AC-O35-1) (TC-3) isRepoPathMention accepts root files, rooted files, rooted globs, directories', () => {
    for (const t of ['CLAUDE.md', 'package.json', '.gitleaksignore', 'tooling/task-file.mjs', 'docs/tasks/O-035.md', 'apps/**', 'packages/contracts/*', 'tooling/', 'docs/tasks', 'docs/adr', 'test/a?.ts', '.github/workflows/x.yml']) {
      expect(isRepoPathMention(t), t).toBe(true);
    }
  });

  it('(AC-O35-1) (TC-4) mentionsInLintedSections: only three sections, outside fences, suppression within 40 chars', () => {
    const text = [
      '# X', '## 背景', '`tooling/bg.mjs`', '## 驗收標準', '- `tooling/a.mjs` 與 `docs/tasks/`',
      '```', '`tooling/fenced.mjs`', '```', '- `tooling/s.mjs` <!-- tl-not-path -->', `- \`tooling/far.mjs\`${' '.repeat(41)}<!-- tl-not-path -->`,
      '## 測試案例', '| `apps/**` |', '## 限制', '`tooling/lim.mjs`', '## 驗證方式', '`pnpm check` `package.json`', '',
    ].join('\n');
    expect(mentionsInLintedSections(text).map((m) => [m.path, m.line])).toEqual([
      ['tooling/a.mjs', 5], ['docs/tasks/', 5], ['tooling/far.mjs', 10], ['apps/**', 12], ['package.json', 16],
    ]);
    expect(mentionsInLintedSections(undefined)).toEqual([]);
  });

  it('(AC-O35-5) (TC-14) hasStringMarks finds exact marks outside fences only', () => {
    const text = ['- 含文：`a/b.ts`「hello」', '```', '含文：`c/d.ts`「no」', '```', '說明 `含文：`＋路徑＋`「`字面', ''].join('\n');
    expect(hasStringMarks(text)).toEqual([{ path: 'a/b.ts', literal: 'hello', line: 1 }]);
    expect(hasStringMarks(undefined)).toEqual([]);
  });

  it('(AC-O34-1) (TC-1) (TC-2) (TC-3) mergeOriginMain is true only for a section whose body is exactly one line 是', () => {
    const base = readFileSync(new URL('./fixtures/tasks/O-901.md', import.meta.url), 'utf8');
    const parse = (extra) => parseTaskFile({ id: 'O-901', path: 'O-901.md', text: `${base}${extra}` }).mergeOriginMain;
    expect(parse('')).toBe(false);
    expect(parse('\n## 合併 origin/main\n是\n')).toBe(true);
    expect(parse('\n## 合併 origin/main\n\n是\n\n')).toBe(true);
    for (const body of ['否', '', 'origin/task/T-001', '是\n其他文字', '是，但先確認', '是\n是']) {
      expect(parse(`\n## 合併 origin/main\n${body}\n`), body).toBe(false);
    }
  });

  it('(AC-O8-4) (TC-15) acPrefix maps task ids to AC prefixes', () => {
    expect(acPrefix('T-023')).toBe('T23');
    expect(acPrefix('T-012-fix1')).toBe('T12');
    expect(acPrefix('O-008')).toBe('O8');
  });

  it('(AC-O8-1) (TC-1) parseTaskFile extracts branch, ACs, TC rows and scope lists', () => {
    const text = readFileSync(new URL('./fixtures/tasks/O-901.md', import.meta.url), 'utf8');
    const p = parseTaskFile({ id: 'O-901', path: 'O-901.md', text });
    expect(p.branch).toBe('task/O-901');
    expect(p.acIds).toEqual(['AC-O901-1', 'AC-O901-2']);
    expect(p.tcRows.map((r) => [r.tc, r.acs])).toEqual([['TC-1', ['AC-O901-1']], ['TC-2', ['AC-O901-2']]]);
    expect(p.allow).toEqual(['tooling/*.mjs']);
    expect(p.deny).toEqual(['apps/**']);
  });

  it('(AC-O8-1) (TC-2) parseTaskFile reads this repo task file', () => {
    const text = readFileSync(new URL('../docs/tasks/O-008.md', import.meta.url), 'utf8');
    const p = parseTaskFile({ id: 'O-008', path: 'docs/tasks/O-008.md', text });
    expect(p.branch).toBe('task/O-008');
    expect(p.acIds).toHaveLength(8);
    expect(p.tcRows).toHaveLength(27);
    expect(p.allow).toContain('tooling/task-file.mjs');
    expect(p.deny).toContain('apps/**');
  });
});

// ---- O-045 ---------------------------------------------------------------
const scopeText = ({ doItems = [], other = [], deny = [], extra = [] } = {}) =>
  [
    '# O-902：x',
    '## 背景',
    ...extra,
    '## 檔案範圍',
    '### 要做',
    ...doItems,
    '### 其他角色（Claude Code 不改）',
    ...other,
    '### 範圍外',
    ...deny,
    '## 限制',
    '',
  ].join('\n');
const multi = (o) => multiPathScopeItems(scopeText(o));
const A = '`tooling/a.mjs`';
const B = '`docs/b.md`';
const C = '`apps/c.ts`';

describe('multiPathScopeItems O-045', () => {
  it('(AC-O45-1) (TC-1) two root paths outside parens in 要做 -> one entry with the item line', () => {
    const r = multi({ doItems: [`- ${A}`, `- ${A} 和 ${B}`] });
    expect(r).toEqual([{ section: '要做', line: 6, paths: ['tooling/a.mjs', 'docs/b.md'] }]);
  });

  it('(AC-O45-1) (TC-2) all three sections are checked, one entry per item, three paths listed once', () => {
    const r = multi({ doItems: [`- ${A} ${B}`], other: [`- ${A} ${B}`], deny: [`- ${A} ${B}`, `- ${A} ${B} ${C}`] });
    expect(r.map((x) => x.section)).toEqual(['要做', '其他角色', '範圍外', '範圍外']);
    expect(r.map((x) => x.line)).toEqual([5, 7, 9, 10]);
    expect(r[3]?.paths).toEqual(['tooling/a.mjs', 'docs/b.md', 'apps/c.ts']);
    expect(multiPathScopeItems(undefined)).toEqual([]);
    expect(multiPathScopeItems('# no scope\n')).toEqual([]);
  });

  it('(AC-O45-2) (TC-3) single path and a path inside a closed 全形 paren pass', () => {
    expect(multi({ doItems: [`- ${A}（新增）`, `- ${A}（不改 ${B}）`] })).toEqual([]);
  });

  it('(AC-O45-2) (TC-4) path after the closing paren, no paren, and 半形 paren all fail', () => {
    const r = multi({ doItems: [`- ${A}（說明）再加 ${B}`, `- ${A} ${B}`, `- ${A}(說明) ${B}`, `- ${A}(說明 ${B})`] });
    expect(r).toHaveLength(4);
    expect(r[0]?.paths).toEqual(['tooling/a.mjs', 'docs/b.md']);
  });

  it('(AC-O45-2) (TC-5) second backtick that is a command, has spaces or is an unrooted name passes', () => {
    expect(multi({ doItems: [`- ${A} \`pnpm check\``, `- ${A} \`tooling/x y.mjs\``, `- ${A} \`task-file.test.mjs\``] })).toEqual([]);
  });

  it('(AC-O45-2) (TC-6) tl-not-path within 40 chars passes, beyond 40 chars fails', () => {
    const near = `- ${A} ${B} <!-- tl-not-path -->`;
    const far = `- ${A} ${B}${'x'.repeat(41)}<!-- tl-not-path -->`;
    expect(multi({ doItems: [near] })).toEqual([]);
    expect(multi({ doItems: [far] })).toHaveLength(1);
  });

  it('(AC-O45-2) (TC-7) same path twice, checkbox item and indented item all fail', () => {
    const r = multi({ doItems: [`- ${A} ${A}`, `- [ ] ${A} ${B}`, `  - ${A} ${B}`, `- [x] ${A} ${B}`] });
    expect(r).toHaveLength(4);
    expect(r[0]?.paths).toEqual(['tooling/a.mjs', 'tooling/a.mjs']);
  });

  it('(AC-O45-2) (TC-8) nested inner path is explanation when outer closes; unclosed paren hides nothing', () => {
    expect(multi({ doItems: [`- ${A}（外 （內 ${B}） 外 ${C}）`] })).toEqual([]);
    expect(multi({ doItems: [`- ${A}（未閉合 ${B}`] })).toHaveLength(1);
    expect(multi({ doItems: [`- ${A}（外 （內 ${B}） ${C}`] })).toHaveLength(1);
    expect(multi({ doItems: [`- ${A}） ${B}`] })).toHaveLength(1);
  });

  it('(AC-O45-2) (TC-9) the same two-path writing in other sections is not reported', () => {
    const t = scopeText({ extra: [`- ${A} ${B}`] }).replace('## 限制', `## 驗收標準\n- ${A} ${B}\n## 驗證方式\n- ${A} ${B}\n## 限制`);
    expect(multiPathScopeItems(t)).toEqual([]);
  });

  it('(AC-O45-5) (TC-13) distinguishing cases for each weakening w1-w11 hold', () => {
    expect(multi({ deny: [`- ${A} ${B}`] })).toHaveLength(1); // w1
    expect(multi({ other: [`- ${A} ${B}`] })).toHaveLength(1); // w2
    expect(multi({ doItems: [`- ${A} ${B}`] })[0]?.paths).toHaveLength(2); // w3
    expect(multi({ doItems: [`- ${A}（說明）${B}`] })).toHaveLength(1); // w4
    expect(multi({ doItems: [`- ${A}（${B} ${C}）`] })).toEqual([]); // w5
    expect(multi({ doItems: [`- ${A}（x ${B}`] })).toHaveLength(1); // w6
    expect(multi({ doItems: [`- ${A}(x) ${B}`] })).toHaveLength(1); // w7 (半形括號不算分界)
    expect(multi({ doItems: [`- ${A}(${B})`] })).toHaveLength(1); // w7 (半形括號內仍算)
    expect(multi({ doItems: [`- ${A} ${B} <!-- tl-not-path -->`] })).toEqual([]); // w8
    expect(multi({ doItems: [`- ${A} ${B}${'x'.repeat(41)}<!-- tl-not-path -->`] })).toHaveLength(1); // w8 (視窗放大到整行)
    expect(multi({ doItems: [`- ${A} ${B} ${C}`] })).toHaveLength(1); // w11
  });

  it('(AC-O45-4) (TC-12) parseTaskFile keeps only the first path per item and checkScope still rejects the second path', () => {
    const text = [
      '# O-902：x',
      '## 分支',
      '`task/O-902`',
      '## 檔案範圍',
      '### 要做',
      `- ${A} ${B}`,
      '### 範圍外',
      '- 不要改 `apps/**` 與 `packages/**`',
      '',
    ].join('\n');
    const task = { id: 'O-902', path: 'docs/tasks/O-902.md', text };
    const p = parseTaskFile(task);
    expect(p.allow).toEqual(['tooling/a.mjs']);
    expect(p.deny).toEqual(['apps/**']);
    expect(p.allowEntries).toEqual([{ path: 'tooling/a.mjs', line: 6 }]);
    expect(p.denyEntries).toEqual([{ path: 'apps/**', line: 8 }]);
    const out = checkScope({ branch: 'task/O-902', tasks: [task], changed: ['docs/b.md'] });
    expect(out.map((f) => f.rule)).toEqual(['SC-OUT']);
    expect(checkScope({ branch: 'task/O-902', tasks: [task], changed: ['tooling/a.mjs'] })).toEqual([]);
  });
});
