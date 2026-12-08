import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lintTask, run } from './task-lint.mjs';
import { multiPathScopeItems } from './task-file.mjs';
import { lintText } from '../.github/scripts/fail-open-lint.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const BASE = read('./fixtures/tasks/O-901.md').split('\n').slice(0, -1);

const lint = (lines, id = 'O-901') => lintTask({ id, path: `${id}.md`, text: `${lines.join('\n')}\n` });
const rulesOf = (fs) => fs.map((f) => f.rule);
const idx = (lines, prefix) => lines.findIndex((l) => l.startsWith(prefix));
const insertAfter = (lines, prefix, extra) => {
  const out = [...lines];
  out.splice(idx(out, prefix) + 1, 0, ...extra);
  return out;
};
const dropSection = (lines, heading) => {
  const s = idx(lines, heading);
  let e = lines.findIndex((l, i) => i > s && l.startsWith('## '));
  if (e < 0) e = lines.length;
  return [...lines.slice(0, s), ...lines.slice(e)];
};
const block = (n, lang = 'text') => [`\`\`\`${lang}`, ...Array.from({ length: n }, (_, i) => `row ${String(i)}`), '```'];
const withBlocks = (...blocks) => insertAfter(BASE, '## 介面', blocks.flat());
const padTo = (lines, n) => insertAfter(lines, '## 背景', Array.from({ length: n - lines.length }, () => 'pad'));

describe('task-lint', () => {
  it('(AC-O8-1) (TC-1) minimal valid task passes with no findings', () => {
    expect(lint(BASE)).toEqual([]);
  });

  it('(AC-O8-1) (TC-2) docs/tasks/O-008.md lints clean (self check)', () => {
    const text = read('../docs/tasks/O-008.md');
    expect(lintTask({ id: 'O-008', path: 'docs/tasks/O-008.md', text })).toEqual([]);
  });

  it('(AC-O34-1) (TC-1) (TC-2) (TC-3) optional merge section: absent and exactly 是 pass; anything else -> TL-MERGE', () => {
    const withSec = (...body) => [...BASE, '## 合併 origin/main', ...body];
    expect(rulesOf(lint(BASE))).not.toContain('TL-MERGE');
    expect(lint(withSec('是'))).toEqual([]);
    for (const body of [['否'], [], ['origin/task/T-001'], ['是', '其他文字'], ['是，先確認']]) {
      expect(rulesOf(lint(withSec(...body))), body.join('/')).toContain('TL-MERGE');
    }
  });

  it('(AC-O8-2) (TC-3) title id differing from file name -> TL-TITLE on line 1', () => {
    const fs = lint(['# T-002：x', ...BASE.slice(1)], 'T-001');
    expect(fs.filter((f) => f.rule === 'TL-TITLE').map((f) => f.line)).toEqual([1]);
    expect(rulesOf(lint(['## no title', ...BASE.slice(1)]))).toContain('TL-TITLE');
  });

  it('(AC-O8-2) (TC-4) missing rules header or missing rule 7 -> TL-RULES', () => {
    expect(rulesOf(lint(BASE.filter((l) => !l.startsWith('> ## ⚠️'))))).toContain('TL-RULES');
    expect(rulesOf(lint(BASE.filter((l) => !l.startsWith('> 7.'))))).toContain('TL-RULES');
    expect(rulesOf(lint(BASE.map((l) => (l.startsWith('> 12.') ? '> 11. dup' : l))))).toContain('TL-RULES');
  });

  it('(AC-O8-2) (TC-5) missing ## 介面 -> TL-SECTION', () => {
    const fs = lint(dropSection(BASE, '## 介面'));
    expect(fs.filter((f) => f.rule === 'TL-SECTION')).toHaveLength(1);
  });

  it('(AC-O8-2) (TC-6) banned headings -> TL-HEADING with the heading line', () => {
    for (const title of ['## 本單特別規則', '### AC 對突變表']) {
      const lines = insertAfter(BASE, '## 背景', [title]);
      const hit = lint(lines).filter((f) => f.rule === 'TL-HEADING');
      expect(hit.map((f) => f.line)).toEqual([idx(lines, title) + 1]);
    }
  });

  it('(AC-O8-3) (TC-7) unclosed fence -> TL-FENCE at the opener', () => {
    const lines = insertAfter(BASE, '## 介面', ['```ts', 'type A = 1;']);
    const hit = lint(lines).filter((f) => f.rule === 'TL-FENCE');
    expect(hit.map((f) => f.line)).toEqual([idx(lines, '```ts') + 1]);
  });

  it('(AC-O8-3) (TC-8) single block: 15 lines pass, 16 lines fail TL-BLOCK-SIZE', () => {
    expect(lint(withBlocks(block(15)))).toEqual([]);
    expect(rulesOf(lint(withBlocks(block(16))))).toEqual(['TL-BLOCK-SIZE']);
  });

  it('(AC-O8-3) (TC-9) block total: 40 lines pass, 41 lines fail TL-BLOCK-TOTAL', () => {
    expect(lint(withBlocks(block(14), block(13), block(13)))).toEqual([]);
    expect(rulesOf(lint(withBlocks(block(14), block(14), block(13))))).toEqual(['TL-BLOCK-TOTAL']);
  });

  it('(AC-O8-3) (TC-10) SQL fences (any case) -> TL-SQL', () => {
    for (const lang of ['SQL', 'plpgsql', 'pgsql', 'psql']) {
      expect(rulesOf(lint(withBlocks(['```' + lang, 'select 1;', '```'])))).toEqual(['TL-SQL']);
    }
  });

  it('(AC-O8-3) (TC-11) implementation code in any fence -> TL-CODE', () => {
    for (const body of ['return x;', 'expect(a).toBe(b);', 'const f = () => {', 'INSERT INTO t values (1);']) {
      expect(rulesOf(lint(withBlocks(['```', body, '```'])))).toEqual(['TL-CODE']);
    }
  });

  it('(AC-O8-3) (TC-12) signatures are not mistaken for code', () => {
    expect(lint(withBlocks(['```ts', 'submit(x: A): B;', 'type R = { ok: true };', '```']))).toEqual([]);
  });

  it('(AC-O8-3) (TC-13) whole file: 250 lines pass, 251 lines fail TL-LINES', () => {
    expect(lint(padTo(BASE, 250))).toEqual([]);
    expect(rulesOf(lint(padTo(BASE, 251)))).toEqual(['TL-LINES']);
  });

  it('(AC-O8-4) (TC-14) banned phrases outside blocks -> TL-PHRASE', () => {
    for (const parts of [['照', '抄'], ['逐字', '寫出'], ['逐位', '元組'], ['逐字', '照貼'], ['自核', '數字']]) {
      const lines = insertAfter(BASE, '## 背景', [`請${parts.join('')}`]);
      expect(rulesOf(lint(lines))).toEqual(['TL-PHRASE']);
    }
  });

  it('(AC-O8-4) (TC-15) AC and TC table defects -> TL-AC or TL-TC', () => {
    const noAc = BASE.map((l) => (l.startsWith('- **AC-') ? '- 沒有編號' : l));
    expect(rulesOf(lint(noAc))).toContain('TL-AC');
    const dupTc = BASE.map((l) => (l.startsWith('| TC-2 ') ? l.replace('TC-2', 'TC-1') : l));
    expect(rulesOf(lint(dupTc))).toContain('TL-TC');
    const undefinedAc = BASE.map((l) => (l.startsWith('| TC-2 ') ? l.replace('AC-O901-2', 'AC-O901-9') : l));
    expect(rulesOf(lint(undefinedAc))).toContain('TL-TC');
    const acWithoutTc = insertAfter(BASE, '- **AC-O901-2**', ['- **AC-O901-3** 沒有測試']);
    expect(rulesOf(lint(acWithoutTc))).toEqual(['TL-TC']);
    const badHeader = BASE.map((l) => (l.startsWith('| TC | ') ? l.replace('對應 AC', '對應') : l));
    expect(rulesOf(lint(badHeader))).toContain('TL-TC');
    const dupAc = insertAfter(BASE, '- **AC-O901-2**', ['- **AC-O901-2** 重複']);
    expect(rulesOf(lint(dupAc))).toContain('TL-AC');
    const otherPrefix = insertAfter(BASE, '- **AC-O901-2**', ['- 說明 AC-T5-1']);
    expect(rulesOf(lint(otherPrefix))).toContain('TL-AC');
  });

  it('(AC-O8-4) (TC-16) several defects are all listed with the right count', () => {
    const lines = dropSection(withBlocks(['```sql', 'select 1;', '```']), '## 限制');
    const fs = lint(lines);
    expect(rulesOf(fs).sort()).toEqual(['TL-SECTION', 'TL-SQL']);
  });

  it('(AC-O8-4) (TC-17) file scope without ### 要做 -> TL-SCOPE', () => {
    const noDo = BASE.filter((l) => !l.startsWith('### 要做') && !l.startsWith('- `tooling/*.mjs`'));
    expect(rulesOf(lint(noDo))).toEqual(['TL-SCOPE']);
    const noItems = BASE.filter((l) => !l.startsWith('- `tooling/*.mjs`'));
    expect(rulesOf(lint(noItems))).toEqual(['TL-SCOPE']);
  });
});

// ---- O-035 ---------------------------------------------------------------
const mk = ({ id = 'O-901', branch = 'task/O-901', allow = ['tooling/*.mjs'], other = [], deny = ['apps/**'], ac = [], bg = [], withDo = true }) => {
  const out = [];
  for (const l of BASE) {
    if (l === '`task/O-901`') out.push(`\`${branch}\``);
    else if (l === '### 要做') out.push(...(withDo ? ['### 要做', ...allow.map((a) => `- \`${a}\`（新增）`)] : []));
    else if (l.startsWith('- `tooling/*.mjs`') || l.startsWith('- `apps/**`')) continue;
    else if (l === '### 範圍外') out.push(...(other.length > 0 ? ['### 其他角色', ...other.map((a) => `- \`${a}\``)] : []), '### 範圍外', ...deny.map((d) => `- \`${d}\``));
    else if (l === '## 背景') out.push(l, ...bg);
    else if (l.startsWith('- **AC-O901-2**')) out.push(l, ...ac);
    else out.push(l.replace('O-901', id));
  }
  return { id, path: `${id}.md`, text: `${out.join('\n')}\n` };
};
const lintCtx = (t, siblings = []) => lintTask(t, { siblings });
const only = (fs, rule) => fs.filter((f) => f.rule === rule);

describe('task-lint O-035', () => {
  const orig = mk({ id: 'O-901', allow: ['tooling/*.mjs'], deny: ['apps/**'] });
  const fix = (over) => mk({ id: 'O-901-fix1', ...over });

  it('(AC-O35-2) (TC-5) fix task deny over original allow, and the reverse direction, both -> TL-FIX-OVERLAP naming both tasks, patterns and lines', () => {
    const f = fix({ allow: ['docs/extra.md'], deny: ['tooling/**'] });
    const a = only(lintCtx(f, [orig]), 'TL-FIX-OVERLAP');
    expect(a).toHaveLength(1);
    expect(a[0].message).toContain('O-901-fix1');
    expect(a[0].message).toContain('O-901');
    expect(a[0].message).toContain('tooling/**');
    expect(a[0].message).toContain('tooling/*.mjs');
    expect(a[0].message).toMatch(/第 \d+ 行/);
    const b = only(lintCtx(orig, [f]), 'TL-FIX-OVERLAP');
    expect(b).toHaveLength(1);
  });

  it('(AC-O35-2) (TC-6) original deny over fix allow -> TL-FIX-OVERLAP', () => {
    const f = fix({ allow: ['apps/web/x.ts'], deny: ['docs/**'] });
    expect(only(lintCtx(f, [orig]), 'TL-FIX-OVERLAP')).toHaveLength(1);
    expect(only(lintCtx(orig, [f]), 'TL-FIX-OVERLAP')).toHaveLength(1);
  });

  it('(AC-O35-2) (TC-7) near-literal non-overlap and different branches pass', () => {
    const f = fix({ allow: ['tooling/x.test.mjs'], deny: ['tooling/x.mjs'] });
    const o = mk({ allow: ['tooling/x.test.mjs'], deny: ['tooling/x.mjs'] });
    expect(only(lintCtx(f, [o]), 'TL-FIX-OVERLAP')).toEqual([]);
    const other = fix({ branch: 'task/O-777', allow: ['docs/extra.md'], deny: ['tooling/**'] });
    expect(only(lintCtx(other, [orig]), 'TL-FIX-OVERLAP')).toEqual([]);
  });

  it('(AC-O35-2) (TC-8) QA test files in deny are not compared', () => {
    const f = fix({ allow: ['docs/x.md'], deny: ['apps/web/a.qa.test.ts', 'supabase/tests/qa_a.sql'] });
    const o = mk({ allow: ['apps/**', 'supabase/**'], deny: ['tooling/**'] });
    expect(only(lintCtx(f, [o]), 'TL-FIX-OVERLAP')).toEqual([]);
    const f2 = fix({ allow: ['docs/x.md'], deny: ['apps/web/a.ts'] });
    expect(only(lintCtx(f2, [o]), 'TL-FIX-OVERLAP')).toHaveLength(1);
  });

  it('(AC-O35-2) (TC-9) old-format task without 要做 is not subject to the overlap rule', () => {
    const f = fix({ allow: ['docs/extra.md'], deny: ['tooling/**'] });
    const old = mk({ withDo: false });
    expect(only(lintCtx(f, [old]), 'TL-FIX-OVERLAP')).toEqual([]);
    const f0 = fix({ withDo: false, deny: ['tooling/**'] });
    expect(only(lintCtx(f0, [orig]), 'TL-FIX-OVERLAP')).toEqual([]);
  });

  it('(AC-O35-3) (TC-10) the rules are off without a sibling context (legacy callers) and only the given file is judged', () => {
    const f = fix({ allow: ['docs/extra.md'], deny: ['tooling/**'], ac: ['- 需要 `docs/nowhere.md`'] });
    expect(only(lintTask(f), 'TL-PATH-IN-SCOPE')).toEqual([]);
    expect(only(lintCtx(orig, []), 'TL-FIX-OVERLAP')).toEqual([]);
  });

  it('(AC-O35-4) (TC-11) path in 驗收標準 not in own 要做/其他角色 -> TL-PATH-IN-SCOPE; same-branch union does not rescue it', () => {
    const t = mk({ ac: ['- 檢查 `docs/nowhere.md` 與 `tooling/a.mjs`'] });
    const hit = only(lintCtx(t, []), 'TL-PATH-IN-SCOPE');
    expect(hit.map((h) => h.message.split(' ')[0])).toEqual(['docs/nowhere.md']);
    const sibling = mk({ id: 'O-901-fix1', allow: ['docs/nowhere.md'] });
    expect(only(lintCtx(t, [sibling]), 'TL-PATH-IN-SCOPE')).toHaveLength(1);
    const ver = mk({}); ver.text = ver.text.replace('## 驗證方式\n範例。', '## 驗證方式\n跑 `docs/zzz.md`');
    expect(only(lintCtx(ver, []), 'TL-PATH-IN-SCOPE')).toHaveLength(1);
  });

  it('(AC-O35-4) (TC-12) path only in 背景 passes; tl-not-path suppresses', () => {
    expect(only(lintCtx(mk({ bg: ['看 `docs/nowhere.md`'] }), []), 'TL-PATH-IN-SCOPE')).toEqual([]);
    expect(only(lintCtx(mk({ ac: ['- `docs/nowhere.md` <!-- tl-not-path -->'] }), []), 'TL-PATH-IN-SCOPE')).toEqual([]);
  });

  it('(AC-O35-4) (TC-13) path in 其他角色 or covered by an allowed glob passes', () => {
    const t = mk({ other: ['tooling/qa-owner.mjs'], allow: ['docs/reports/**'], ac: ['- `tooling/qa-owner.mjs` `docs/reports/O-901.md` `tooling/*.mjs`'] });
    expect(only(lintCtx(t, []), 'TL-PATH-IN-SCOPE')).toEqual([]);
  });

  it('(AC-O35-5) (TC-14) 含文 mark whose path is unowned, even if listed in 範圍外 -> TL-ASSERT-OWNER', () => {
    const t = mk({ ac: ['- 含文：`apps/web/a.ts`「hello」'], deny: ['apps/**'] });
    expect(only(lintCtx(t, []), 'TL-ASSERT-OWNER')).toHaveLength(1);
  });

  it('(AC-O35-5) (TC-15) 含文 mark owned via 其他角色 passes without reading the file', () => {
    const t = mk({ other: ['.github/workflows/x.yml'], ac: ['- 含文：`.github/workflows/x.yml`「hello」'] });
    expect(only(lintCtx(t, []), 'TL-ASSERT-OWNER')).toEqual([]);
    expect(only(lintCtx(mk({ ac: ['- 說明 `含文：`＋路徑＋`「`字面'] }), []), 'TL-ASSERT-OWNER')).toEqual([]);
  });

  it('(AC-O35-7) (TC-17) weakened rules would be caught: each distinguishing case holds', () => {
    // 兩個方向都要查；QA 檔不算；本單未列路徑不得被聯集放行；標記必查
    expect(only(lintCtx(fix({ allow: ['docs/e.md'], deny: ['tooling/**'] }), [orig]), 'TL-FIX-OVERLAP')).toHaveLength(1);
    expect(only(lintCtx(orig, [fix({ allow: ['docs/e.md'], deny: ['tooling/**'] })]), 'TL-FIX-OVERLAP')).toHaveLength(1);
    expect(only(lintCtx(fix({ deny: ['x/a.qa.test.ts'] }), [mk({ allow: ['x/**'] })]), 'TL-FIX-OVERLAP')).toEqual([]);
    expect(only(lintCtx(mk({ ac: ['- `docs/q.md`'] }), [mk({ id: 'O-901-fix1', allow: ['docs/q.md'] })]), 'TL-PATH-IN-SCOPE')).toHaveLength(1);
    expect(only(lintCtx(mk({ ac: ['- 含文：`docs/q.md`「x」'], deny: ['docs/**'] }), []), 'TL-ASSERT-OWNER')).toHaveLength(1);
  });
});

// ---- O-045 ---------------------------------------------------------------
const PA = '`tooling/a.mjs`';
const PB = '`docs/b.md`';
const PC = '`apps/c.ts`';
const scoped = ({ doItems = ['- `tooling/*.mjs`（新增）'], other = [], deny = ['- `apps/**`'], bg = [] } = {}) => {
  const out = [];
  for (const l of BASE) {
    if (l.startsWith('- `tooling/*.mjs`')) out.push(...doItems);
    else if (l === '### 範圍外') out.push(...(other.length > 0 ? ['### 其他角色', ...other] : []), l, ...deny);
    else if (l.startsWith('- `apps/**`')) continue;
    else if (l === '## 背景') out.push(l, ...bg);
    else out.push(l);
  }
  return out;
};
const multiOf = (fs) => fs.filter((f) => f.rule === 'TL-SCOPE-MULTI');
const lintWithCtx = (lines) => lintTask({ id: 'O-901', path: 'O-901.md', text: `${lines.join('\n')}\n` }, { siblings: [] });

describe('task-lint O-045', () => {
  it('(AC-O45-1) (TC-1) (TC-2) three sections each report once with the item line; three paths listed in one message', () => {
    const lines = scoped({ doItems: [`- ${PA} ${PB}`], other: [`- ${PA} ${PB}`], deny: [`- ${PA} ${PB}`, `- ${PA} ${PB} ${PC}`] });
    const hits = multiOf(lint(lines));
    expect(hits).toHaveLength(4);
    expect(hits.map((h) => h.line)).toEqual([
      lines.indexOf(`- ${PA} ${PB}`) + 1,
      lines.indexOf(`- ${PA} ${PB}`, lines.indexOf('### 其他角色')) + 1,
      lines.indexOf(`- ${PA} ${PB}`, lines.indexOf('### 範圍外')) + 1,
      lines.indexOf(`- ${PA} ${PB} ${PC}`) + 1,
    ]);
    expect(hits[0]?.message).toContain('要做');
    expect(hits[1]?.message).toContain('其他角色');
    expect(hits[2]?.message).toContain('範圍外');
    for (const p of ['tooling/a.mjs', 'docs/b.md', 'apps/c.ts']) expect(hits[3]?.message).toContain(p);
  });

  it('(AC-O45-2) (TC-3) (TC-4) (TC-5) (TC-6) (TC-7) (TC-8) lint level: pass and fail boundaries', () => {
    const pass = [`- ${PA}（不改 ${PB}）`, `- ${PA} \`pnpm check\``, `- ${PA} ${PB} <!-- tl-not-path -->`, `- ${PA}（外（內 ${PB}）${PC}）`];
    expect(multiOf(lint(scoped({ doItems: pass })))).toEqual([]);
    const fail = [`- ${PA}（說明）${PB}`, `- ${PA} ${PB}`, `- ${PA}(說明) ${PB}`, `- ${PA} ${PA}`, `- [ ] ${PA} ${PB}`, `  - ${PA} ${PB}`, `- ${PA}（未閉合 ${PB}`];
    expect(multiOf(lint(scoped({ doItems: fail })))).toHaveLength(fail.length);
  });

  it('(AC-O45-2) (TC-9) the same writing in 背景, 驗收標準 and 驗證方式 is not reported by this rule', () => {
    const lines = scoped({ bg: [`- ${PA} ${PB}`] }).map((l) => (l.startsWith('- **AC-O901-2**') ? `${l} ${PA} ${PB}` : l));
    expect(multiOf(lint(lines))).toEqual([]);
    const ver = scoped().map((l) => (l === '範例。' ? `${PA} ${PB}` : l));
    expect(multiOf(lint(ver))).toEqual([]);
  });

  it('(AC-O45-3) (TC-11) the finding is the same with and without ctx', () => {
    const lines = scoped({ doItems: [`- ${PA} ${PB}`], deny: [`- ${PA} ${PB}`] });
    const without = multiOf(lint(lines));
    expect(without).toHaveLength(2);
    expect(multiOf(lintWithCtx(lines))).toEqual(without);
  });

  it('(AC-O45-3) (TC-10) CLI run(): failure line format, exit 1, error count and line ordering', () => {
    const phrase = `請${['照', '抄'].join('')}`;
    const lines = scoped({ doItems: [`- ${PA} ${PB}`], bg: [phrase] });
    const dir = mkdtempSync(join(tmpdir(), 'o045-'));
    const file = join(dir, 'O-901.md');
    writeFileSync(file, `${lines.join('\n')}\n`);
    try {
      const r = run([file]);
      expect(r.code).toBe(1);
      const out = r.stderr.trimEnd().split('\n');
      expect(out).toHaveLength(3);
      expect(out[0]).toMatch(new RegExp(`^task-lint: FAIL .*O-901\\.md:${String(lines.indexOf(phrase) + 1)}: TL-PHRASE: `));
      const multiLine = lines.indexOf(`- ${PA} ${PB}`) + 1;
      expect(out[1]).toMatch(new RegExp(`^task-lint: FAIL .*O-901\\.md:${String(multiLine)}: TL-SCOPE-MULTI: .*要做.*tooling/a\\.mjs.*docs/b\\.md`));
      expect(out[2]).toBe('task-lint: 2 error(s)');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('(AC-O45-5) (TC-13) distinguishing cases for each weakening hold at lint level', () => {
    expect(multiOf(lint(scoped({ deny: [`- ${PA} ${PB}`] })))).toHaveLength(1); // w1
    expect(multiOf(lint(scoped({ other: [`- ${PA} ${PB}`] })))).toHaveLength(1); // w2
    expect(multiOf(lint(scoped({ doItems: [`- ${PA} ${PB}`] })))).toHaveLength(1); // w3
    expect(multiOf(lint(scoped({ doItems: [`- ${PA}（說明）${PB}`] })))).toHaveLength(1); // w4
    expect(multiOf(lint(scoped({ doItems: [`- ${PA}（${PB} ${PC}）`] })))).toEqual([]); // w5
    expect(multiOf(lint(scoped({ doItems: [`- ${PA}（x ${PB}`] })))).toHaveLength(1); // w6
    expect(multiOf(lint(scoped({ doItems: [`- ${PA}(x) ${PB}`] })))).toHaveLength(1); // w7
    expect(multiOf(lint(scoped({ doItems: [`- ${PA} ${PB}${'x'.repeat(41)}<!-- tl-not-path -->`] })))).toHaveLength(1); // w8
    expect(multiOf(lint(scoped({ doItems: [`- ${PA} ${PB}`] })))).toHaveLength(1); // w9 (no ctx)
    expect(multiOf(lint(scoped({ bg: [`- ${PA} ${PB}`] })))).toEqual([]); // w10
    expect(multiOf(lint(scoped({ doItems: [`- ${PA} ${PB} ${PC}`] })))).toHaveLength(1); // w11
  });

  it('(AC-O45-6) (TC-14) O-008, O-901 fixture and O-045 stay clean; mutant anchors appear once; no fail-open', () => {
    expect(lint(BASE)).toEqual([]);
    for (const id of ['O-008', 'O-045']) {
      const text = read(`../docs/tasks/${id}.md`);
      expect(lintTask({ id, path: `docs/tasks/${id}.md`, text }), id).toEqual([]);
      expect(multiPathScopeItems(text), id).toEqual([]);
    }
    const files = { 'tooling/task-file.mjs': read('./task-file.mjs'), 'tooling/task-lint.mjs': read('./task-lint.mjs') };
    const mutants = JSON.parse(read('../docs/qa/mutants/O-034.json')).mutants.filter((m) => m.file in files);
    expect(mutants).toHaveLength(3);
    for (const m of mutants) expect(files[m.file].split(m.before).length - 1, m.id).toBe(1);
    for (const [name, text] of Object.entries(files)) expect(lintText(text, name), name).toEqual([]);
  });

  it('(AC-O45-7) (TC-15) every AC and TC id of this task appears in a test name carrying both; the report lists unrooted names', () => {
    const names = [];
    for (const f of ['./task-file.test.mjs', './task-lint.test.mjs']) {
      for (const m of read(f).matchAll(/^\s*it\('(\([^']*)'/gm)) if (m[1].includes('O45')) names.push(m[1]);
    }
    const tcAc = { 1: 1, 2: 1, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 2, 10: 3, 11: 3, 12: 4, 13: 5, 14: 6, 15: 7 };
    for (const [tc, ac] of Object.entries(tcAc)) {
      expect(names.some((n) => n.includes(`(AC-O45-${String(ac)})`) && n.includes(`(TC-${tc})`)), `TC-${tc}`).toBe(true);
    }
    for (let ac = 1; ac <= 7; ac += 1) expect(names.some((n) => n.includes(`(AC-O45-${String(ac)})`)), `AC-O45-${String(ac)}`).toBe(true);
    expect(read('../docs/reports/O-045.md')).toContain('不以根目錄開頭');
  });
});
