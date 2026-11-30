import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { acPrefix, globOverlaps, hasStringMarks, isRepoPathMention, matchGlob, mentionsInLintedSections, parseTaskFile } from './task-file.mjs';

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
