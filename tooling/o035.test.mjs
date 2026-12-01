// O-035 vitest wrapper: runs the real task-lint CLI on a temp tasks dir and checks AC / TC names.
// Unit-level cases live in task-file.test.mjs, task-lint.test.mjs and scope-check.test.mjs.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { globOverlaps, isRepoPathMention } from './task-file.mjs';
import { run } from './task-lint.mjs';
import { checkScope } from './scope-check.mjs';

const fixture = readFileSync(new URL('./fixtures/tasks/O-901.md', import.meta.url), 'utf8');
const withScope = (id, branch, allow, deny, extra = '') =>
  fixture
    .replace('# O-901', `# ${id}`)
    .replace('`task/O-901`', `\`${branch}\``)
    .replace('- `tooling/*.mjs`（新增）', allow.map((a) => `- \`${a}\``).join('\n'))
    .replace('- `apps/**`', deny.map((d) => `- \`${d}\``).join('\n'))
    .replace('## 限制', `${extra}\n## 限制`);

const inTmp = (files, fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'o035-'));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe('O-035 wrapper', () => {
  it('(AC-O35-1) (TC-1) (TC-2) (TC-3) (TC-4) interface functions behave as specified', () => {
    expect(globOverlaps('a/**', 'a/b/c.ts')).toBe(true);
    expect(globOverlaps('a/x.ts', 'a/x.test.ts')).toBe(false);
    expect(isRepoPathMention('tooling/a.mjs')).toBe(true);
    expect(isRepoPathMention('pnpm check')).toBe(false);
  });

  it('(AC-O35-2) (TC-5) (TC-6) (TC-7) (TC-8) (TC-9) CLI fails a same-branch overlap in both directions and passes unrelated tasks', () => {
    const orig = withScope('O-901', 'task/O-901', ['tooling/*.mjs'], ['apps/**']);
    const fix = withScope('O-901-fix1', 'task/O-901', ['apps/web/x.ts'], ['docs/**']);
    const unrelated = withScope('O-902', 'task/O-902', ['apps/web/x.ts'], ['docs/**']);
    inTmp({ 'O-901.md': orig, 'O-901-fix1.md': fix, 'O-902.md': unrelated }, (dir) => {
      const r1 = run([join(dir, 'O-901.md')]);
      expect(r1.code).toBe(1);
      expect(r1.stderr).toContain('TL-FIX-OVERLAP');
      const r2 = run([join(dir, 'O-901-fix1.md')]);
      expect(r2.stderr).toContain('TL-FIX-OVERLAP');
      expect(run([join(dir, 'O-902.md')]).stderr).not.toContain('TL-FIX-OVERLAP');
    });
  });

  it('(AC-O35-3) (TC-10) only the given (changed) files are evaluated; an overlapping unchanged sibling does not fail the run', () => {
    const clean = withScope('O-901', 'task/O-901', ['tooling/*.mjs'], ['apps/**']);
    const legacyA = withScope('O-950', 'task/O-950', ['tooling/*.mjs'], ['docs/**']);
    const legacyB = withScope('O-950-fix1', 'task/O-950', ['docs/x.md'], ['apps/**']);
    inTmp({ 'O-901.md': clean, 'O-950.md': legacyA, 'O-950-fix1.md': legacyB }, (dir) => {
      const r = run([join(dir, 'O-901.md')]);
      expect(r.stderr).not.toContain('TL-FIX-OVERLAP');
      expect(r.code).toBe(0);
    });
  });

  it('(AC-O35-3) (TC-10) fails closed when the tasks directory cannot be read', () => {
    const r = run([join(tmpdir(), 'o035-does-not-exist', 'O-901.md')]);
    expect(r.code).toBe(1);
  });

  it('(AC-O35-4) (TC-11) (TC-12) (TC-13) path mentions must be owned by this task only', () => {
    const own = withScope('O-901', 'task/O-901', ['tooling/*.mjs'], ['apps/**'], '');
    const bad = own.replace('- **AC-O901-1** 第一個', '- **AC-O901-1** 第一個 `docs/nowhere.md`');
    const bg = own.replace('範例。', '看 `docs/nowhere.md`');
    inTmp({ 'O-901.md': bad, 'O-902.md': bg.replace('O-901', 'O-902') }, (dir) => {
      expect(run([join(dir, 'O-901.md')]).stderr).toContain('TL-PATH-IN-SCOPE');
      expect(run([join(dir, 'O-902.md')]).stderr).not.toContain('TL-PATH-IN-SCOPE');
    });
  });

  it('(AC-O35-5) (TC-14) (TC-15) 含文 marks need an owner in 要做 or 其他角色', () => {
    const own = withScope('O-901', 'task/O-901', ['tooling/*.mjs'], ['apps/**']);
    const unowned = own.replace('- **AC-O901-1** 第一個', '- **AC-O901-1** 含文：`apps/web/a.ts`「x」');
    const owned = own.replace('- **AC-O901-1** 第一個', '- **AC-O901-1** 含文：`tooling/a.mjs`「x」');
    inTmp({ 'O-901.md': unowned, 'O-902.md': owned.replace('O-901', 'O-902') }, (dir) => {
      expect(run([join(dir, 'O-901.md')]).stderr).toContain('TL-ASSERT-OWNER');
      expect(run([join(dir, 'O-902.md')]).stderr).not.toContain('TL-ASSERT-OWNER');
    });
  });

  it('(AC-O35-6) (TC-16) SC-DENY still fails and now names the task the deny came from', () => {
    const t = { id: 'O-901', path: 'O-901.md', text: withScope('O-901', 'task/O-901', ['tooling/*.mjs'], ['apps/**']) };
    const fs = checkScope({ branch: 'task/O-901', tasks: [t], changed: ['apps/a.ts'] });
    expect(fs.map((f) => f.rule)).toEqual(['SC-DENY']);
    expect(fs[0].message).toContain('O-901');
  });

  it('(AC-O35-7) (TC-17) mutation guards are pinned by the cases in task-lint.test.mjs', () => {
    const src = readFileSync(new URL('./task-lint.test.mjs', import.meta.url), 'utf8');
    expect(src).toContain('(AC-O35-7) (TC-17)');
  });

  it('(AC-O35-8) (TC-18) every AC-O35-1..8 and TC-1..18 appears in at least one it() name of this wrapper or its sibling tests', () => {
    const names = ['o035', 'task-file', 'task-lint', 'scope-check']
      .map((n) => readFileSync(new URL(`./${n}.test.mjs`, import.meta.url), 'utf8'))
      .join('\n')
      .match(/it\('[^\n]*/g)
      ?.join('\n') ?? '';
    for (let k = 1; k <= 8; k += 1) expect(names).toContain(`AC-O35-${String(k)})`);
    for (let k = 1; k <= 18; k += 1) expect(names).toContain(`(TC-${String(k)})`);
  });
});
