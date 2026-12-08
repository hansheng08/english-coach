// 任務單解析與 CLI 共用工具（O-008）。只用 node: 內建模組；解析函式不丟例外。
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const AC_ANY_RE = /AC-([A-Za-z]+\d+)-(\d+)/g;

export function splitLines(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// "T-023"→"T23"、"T-012-fix1"→"T12"、"O-008"→"O8"
export function acPrefix(id) {
  const m = /^([A-Za-z]+)-(\d+)/.exec(id);
  if (m === null) return id.replace(/[^A-Za-z0-9]/g, '');
  return `${(m[1] ?? '').toUpperCase()}${String(Number(m[2]))}`;
}

// "T-015-fix1"→"T-015"、"O-012"→"O-012"、不合格→null
export function baseTaskId(id) {
  if (typeof id !== 'string') return null;
  const m = /^([TQOAP]-\d{3}[a-z]?)(?:-fix[1-9]\d*)?$/.exec(id);
  return m === null ? null : (m[1] ?? null);
}

export function mutantsPathFor(id) {
  const base = baseTaskId(id);
  return base === null ? null : `docs/qa/mutants/${base}.json`;
}

// "task/T-023"→"T-023"、"fix/Q-012"→"Q-012"、其他→null
export function branchId(branch) {
  if (typeof branch !== 'string') return null;
  const m = /^(?:task\/([TQOAP]-\d{3}[a-z]?)|fix\/(Q-\d{3}[a-z]?))$/.exec(branch);
  if (m === null) return null;
  return m[1] ?? m[2] ?? null;
}

// `**` 可跨 `/`（含零層）；`*`、`?` 不跨 `/`；其餘逐字比對。
export function matchGlob(pattern, path) {
  let re = '';
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      const atSegmentStart = i === 0 || pattern[i - 1] === '/';
      if (atSegmentStart && pattern[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 3;
      } else {
        re += '.*';
        i += 2;
      }
    } else if (c === '*') {
      re += '[^/]*';
      i += 1;
    } else if (c === '?') {
      re += '[^/]';
      i += 1;
    } else {
      re += (c ?? '').replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
      i += 1;
    }
  }
  return new RegExp(`^${re}$`).test(path);
}

// 掃描程式碼區塊。回傳 blocks 與每行是否在區塊內（含開關行）。
export function scanFences(lines) {
  const blocks = [];
  const inFence = new Array(lines.length).fill(false);
  let cur = null;
  lines.forEach((text, idx) => {
    const m = FENCE_RE.exec(text);
    if (cur === null) {
      if (m !== null) {
        const marker = m[1] ?? '';
        const info = (m[2] ?? '').trim();
        cur = {
          open: idx + 1,
          char: marker[0],
          len: marker.length,
          lang: (/^[\w+-]+/.exec(info)?.[0] ?? '').toLowerCase(),
          content: [],
          closed: false,
        };
        inFence[idx] = true;
      }
      return;
    }
    inFence[idx] = true;
    const isClose = m !== null && (m[1] ?? '')[0] === cur.char && (m[1] ?? '').length >= cur.len && (m[2] ?? '').trim() === '';
    if (isClose) {
      cur.closed = true;
      blocks.push(cur);
      cur = null;
    } else {
      cur.content.push({ n: idx + 1, text });
    }
  });
  if (cur !== null) blocks.push(cur);
  return { blocks, inFence };
}

// 取得以 `prefix` 開頭的二級標題（區塊外）到下一個二級標題之間的範圍。回傳 0 起算索引。
export function findSection(lines, inFence, prefix) {
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (!inFence[i] && (lines[i] ?? '').startsWith(prefix) && (lines[i] ?? '').startsWith('## ')) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (!inFence[i] && (lines[i] ?? '').startsWith('## ')) {
      end = i;
      break;
    }
  }
  return { start, end };
}

// 在二級區間內找以 `prefix` 開頭的三級標題範圍。
function findSub(lines, inFence, sec, prefix) {
  let start = -1;
  for (let i = sec.start + 1; i < sec.end; i += 1) {
    if (!inFence[i] && (lines[i] ?? '').startsWith(prefix) && (lines[i] ?? '').startsWith('### ')) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  let end = sec.end;
  for (let i = start + 1; i < sec.end; i += 1) {
    if (!inFence[i] && (lines[i] ?? '').startsWith('### ')) {
      end = i;
      break;
    }
  }
  return { start, end };
}

const LIST_ITEM_RE = /^\s*- (?:\[[ xX]\] )?(.*)$/;

function firstBacktick(text) {
  const m = /`([^`]+)`/.exec(text);
  return m === null ? null : (m[1] ?? null);
}

function listBackticks(lines, sub) {
  const out = [];
  if (sub === null) return out;
  for (let i = sub.start + 1; i < sub.end; i += 1) {
    const item = LIST_ITEM_RE.exec(lines[i] ?? '');
    if (item === null) continue;
    const p = firstBacktick(item[1] ?? '');
    if (p !== null) out.push({ path: p, line: i + 1 });
  }
  return out;
}

export const TC_HEADER = ['TC', '對應 AC', '情境', '輸入', '預期輸出／錯誤'];

export function splitRow(line) {
  const cells = line.trim().split('|').map((c) => c.trim());
  if (cells[0] === '') cells.shift();
  if (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
  return cells;
}

// 解析測試案例表。回傳 { headerOk, headerLine, rows }。
export function parseTcTable(lines, inFence) {
  const sec = findSection(lines, inFence, '## 測試案例');
  const result = { sectionFound: sec !== null, headerOk: false, headerLine: sec === null ? 1 : sec.start + 1, rows: [] };
  if (sec === null) return result;
  let i = sec.start + 1;
  while (i < sec.end && !(lines[i] ?? '').trimStart().startsWith('|')) i += 1;
  if (i >= sec.end) return result;
  const header = splitRow(lines[i] ?? '');
  result.headerLine = i + 1;
  result.headerOk = header.length === TC_HEADER.length && header.every((c, k) => c === TC_HEADER[k]);
  if (!result.headerOk) return result;
  i += 1;
  for (; i < sec.end; i += 1) {
    const text = lines[i] ?? '';
    if (!text.trimStart().startsWith('|')) break;
    const cells = splitRow(text);
    if (cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const acs = [...(cells[1] ?? '').matchAll(AC_ANY_RE)].map((m) => m[0]);
    result.rows.push({ tc: cells[0] ?? '', acs, line: i + 1 });
  }
  return result;
}

export const MERGE_SECTION = '## 合併 origin/main';

// O-034：可選段「## 合併 origin/main」。無該段回 null；有則 valid 僅當本文（略過空行）恰好一行「是」。
export function mergeSection(lines, inFence) {
  const sec = findSection(lines, inFence, MERGE_SECTION);
  if (sec === null) return null;
  const body = lines.slice(sec.start + 1, sec.end).map((l) => l.trim()).filter((l) => l !== '');
  return { line: sec.start + 1, valid: body.length === 1 && body[0] === '是' };
}

// 解析任務單。不丟例外。額外欄位（hasDo、acDefs 等）供 lint 與 scope-check 使用。
export function parseTaskFile(task) {
  const lines = splitLines(task.text);
  const { inFence } = scanFences(lines);
  const prefix = acPrefix(task.id);

  let branch = null;
  const branchSec = findSection(lines, inFence, '## 分支');
  if (branchSec !== null) {
    for (let i = branchSec.start + 1; i < branchSec.end; i += 1) {
      const p = firstBacktick(lines[i] ?? '');
      if (p !== null) {
        branch = p;
        break;
      }
    }
  }

  const acDefs = [];
  const acSec = findSection(lines, inFence, '## 驗收標準');
  if (acSec !== null) {
    const defRe = new RegExp(`AC-${prefix}-\\d+`);
    for (let i = acSec.start + 1; i < acSec.end; i += 1) {
      if (inFence[i]) continue;
      const item = LIST_ITEM_RE.exec(lines[i] ?? '');
      if (item === null) continue;
      const m = defRe.exec(item[1] ?? '');
      if (m !== null) acDefs.push({ id: m[0], line: i + 1 });
    }
  }

  const tc = parseTcTable(lines, inFence);

  const allow = [];
  const deny = [];
  const allowEntries = [];
  const denyEntries = [];
  let hasDo = false;
  const scopeSec = findSection(lines, inFence, '## 檔案範圍');
  if (scopeSec !== null) {
    const doSub = findSub(lines, inFence, scopeSec, '### 要做');
    hasDo = doSub !== null;
    for (const e of listBackticks(lines, doSub)) allowEntries.push(e);
    for (const e of listBackticks(lines, findSub(lines, inFence, scopeSec, '### 其他角色'))) allowEntries.push(e);
    for (const e of listBackticks(lines, findSub(lines, inFence, scopeSec, '### 範圍外'))) denyEntries.push(e);
    for (const e of allowEntries) allow.push(e.path);
    for (const e of denyEntries) deny.push(e.path);
  }

  const merge = mergeSection(lines, inFence);

  return {
    id: task.id,
    branch,
    mergeOriginMain: merge !== null && merge.valid,
    acIds: acDefs.map((d) => d.id),
    tcRows: tc.rows.map((r) => ({ tc: r.tc, acs: r.acs, line: r.line })),
    allow,
    deny,
    allowEntries,
    denyEntries,
    hasDo,
    acDefs,
    hasTcHeader: tc.headerOk,
  };
}

// ---- O-035：範圍一致性 ------------------------------------------------------

const GENERIC_CHAR = '\u0001'; // 代表「任何不在兩個 pattern 內的非 / 字元」

// 與 matchGlob 同一套語意的 token 化。
function globTokens(pattern) {
  const tokens = [];
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      const atSegmentStart = i === 0 || pattern[i - 1] === '/';
      if (atSegmentStart && pattern[i + 2] === '/') {
        tokens.push({ k: 'dirs' });
        i += 3;
      } else {
        tokens.push({ k: 'any' });
        i += 2;
      }
    } else if (c === '*') {
      tokens.push({ k: 'star' });
      i += 1;
    } else if (c === '?') {
      tokens.push({ k: 'one' });
      i += 1;
    } else {
      tokens.push({ k: 'lit', c });
      i += 1;
    }
  }
  return tokens;
}

// NFA：states[i] = { eps: number[], on: { test(ch): boolean, to: number }[] }；接受態是 tokens.length。
function globNfa(pattern) {
  const tokens = globTokens(pattern);
  const states = tokens.map(() => ({ eps: [], on: [] }));
  states.push({ eps: [], on: [] });
  tokens.forEach((t, i) => {
    const s = states[i];
    if (t.k === 'lit') s.on.push({ test: (ch) => ch === t.c, to: i + 1 });
    else if (t.k === 'one') s.on.push({ test: (ch) => ch !== '/', to: i + 1 });
    else if (t.k === 'star') {
      s.eps.push(i + 1);
      s.on.push({ test: (ch) => ch !== '/', to: i });
    } else if (t.k === 'any') {
      s.eps.push(i + 1);
      s.on.push({ test: () => true, to: i });
    } else {
      s.eps.push(i + 1);
      const loop = states.length;
      states.push({ eps: [], on: [{ test: () => true, to: loop }, { test: (ch) => ch === '/', to: i + 1 }] });
      s.on.push({ test: () => true, to: loop });
    }
  });
  return { states, accept: tokens.length };
}

function closure(nfa, set) {
  const out = new Set(set);
  const stack = [...set];
  while (stack.length > 0) {
    const s = stack.pop();
    for (const e of nfa.states[s]?.eps ?? []) {
      if (!out.has(e)) {
        out.add(e);
        stack.push(e);
      }
    }
  }
  return out;
}

function stepNfa(nfa, set, ch) {
  const next = new Set();
  for (const s of set) for (const tr of nfa.states[s]?.on ?? []) if (tr.test(ch)) next.add(tr.to);
  return closure(nfa, next);
}

// 存在一條路徑能同時被兩個 pattern 以 matchGlob 命中。壞輸入回 false。
export function globOverlaps(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a === '' || b === '') return false;
  const na = globNfa(a);
  const nb = globNfa(b);
  const alphabet = new Set([GENERIC_CHAR, '/']);
  for (const ch of a + b) if (ch !== '*' && ch !== '?') alphabet.add(ch);
  const key = (x, y) => `${[...x].sort((p, q) => p - q).join(',')}|${[...y].sort((p, q) => p - q).join(',')}`;
  const start = [closure(na, [0]), closure(nb, [0])];
  const seen = new Set([key(start[0], start[1])]);
  const queue = [start];
  while (queue.length > 0) {
    const [x, y] = queue.shift();
    if (x.has(na.accept) && y.has(nb.accept)) return true;
    for (const ch of alphabet) {
      const nx = stepNfa(na, x, ch);
      const ny = stepNfa(nb, y, ch);
      if (nx.size === 0 || ny.size === 0) continue;
      const k = key(nx, ny);
      if (!seen.has(k)) {
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
  }
  return false;
}

const ROOT_DIRS = ['.github/', '.claude/', 'docs/', 'tooling/', 'apps/', 'packages/', 'supabase/', 'test/'];
const ROOT_FILES = new Set([
  'CLAUDE.md',
  'README.md',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.base.json',
  'tsconfig.json',
  'eslint.config.js',
  '.dependency-cruiser.cjs',
  '.gitignore',
  '.gitleaks.toml',
  '.gitleaksignore',
  'playwright.config.ts',
  'vitest.config.ts',
]);
const DOCS_SUBDIRS = new Set(['tasks', 'reports', 'design', 'qa', 'adr']);
const NOT_PATH_MARK = '<!-- tl-not-path -->';
const NOT_PATH_WINDOW = 40;

export function isRepoPathMention(token) {
  if (typeof token !== 'string') return false;
  const t = token.trim();
  if (t === '' || /\s/.test(t) || /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(t)) return false;
  if (ROOT_FILES.has(t)) return true;
  const root = ROOT_DIRS.find((d) => t.startsWith(d));
  if (root === undefined) return false;
  if (t === root) return true;
  const rest = t.slice(root.length);
  if (root === 'docs/' && !rest.includes('/') && !rest.includes('.') && !/[*?]/.test(rest)) return DOCS_SUBDIRS.has(rest);
  const last = t.split('/').pop() ?? '';
  return t.endsWith('/') || last.includes('.') || /[*?]/.test(t);
}

function linted(lines, inFence) {
  const ranges = [];
  for (const h of ['## 驗收標準', '## 測試案例', '## 驗證方式']) {
    const sec = findSection(lines, inFence, h);
    if (sec !== null) ranges.push(sec);
  }
  return ranges;
}

// 只看驗收標準、測試案例、驗證方式三節（區塊外）的反引號 token。
export function mentionsInLintedSections(text) {
  const out = [];
  if (typeof text !== 'string') return out;
  const lines = splitLines(text);
  const { inFence } = scanFences(lines);
  for (const sec of linted(lines, inFence)) {
    for (let i = sec.start + 1; i < sec.end; i += 1) {
      if (inFence[i]) continue;
      const line = lines[i] ?? '';
      for (const m of line.matchAll(/`([^`]+)`/g)) {
        const after = line.slice(m.index + m[0].length, m.index + m[0].length + NOT_PATH_WINDOW);
        if (after.includes(NOT_PATH_MARK)) continue;
        if (isRepoPathMention(m[1] ?? '')) out.push({ path: (m[1] ?? '').trim(), line: i + 1 });
      }
    }
  }
  return out;
}

// O-045：全形括號配對成功的最外層區段（說明區）。未閉合的「（」不構成說明區；多餘的「）」忽略。
function noteRegions(s) {
  const pairs = [];
  const open = [];
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '（') open.push(i);
    else if (s[i] === '）' && open.length > 0) pairs.push({ from: open.pop(), to: i });
  }
  return pairs.filter((p) => !pairs.some((q) => q !== p && q.from < p.from && p.to < q.to));
}

// O-045：「檔案範圍」三個小節的清單項，若在全形括號外有 ≥ 2 個路徑反引號就回報。不丟例外。
export function multiPathScopeItems(text) {
  const out = [];
  if (typeof text !== 'string') return out;
  const lines = splitLines(text);
  const { inFence } = scanFences(lines);
  const scopeSec = findSection(lines, inFence, '## 檔案範圍');
  if (scopeSec === null) return out;
  for (const [prefix, section] of [['### 要做', '要做'], ['### 其他角色', '其他角色'], ['### 範圍外', '範圍外']]) {
    const sub = findSub(lines, inFence, scopeSec, prefix);
    if (sub === null) continue;
    for (let i = sub.start + 1; i < sub.end; i += 1) {
      const item = LIST_ITEM_RE.exec(lines[i] ?? '');
      if (item === null) continue;
      const body = item[1] ?? '';
      const regions = noteRegions(body);
      const paths = [];
      for (const m of body.matchAll(/`([^`]+)`/g)) {
        if (regions.some((r) => r.from < m.index && m.index < r.to)) continue;
        const after = body.slice(m.index + m[0].length, m.index + m[0].length + NOT_PATH_WINDOW);
        if (after.includes(NOT_PATH_MARK)) continue;
        if (isRepoPathMention(m[1] ?? '')) paths.push((m[1] ?? '').trim());
      }
      if (paths.length >= 2) out.push({ section, line: i + 1, paths });
    }
  }
  return out;
}

// 含文標記：區塊外 `含文：`路徑`「字面」`。
export function hasStringMarks(text) {
  const out = [];
  if (typeof text !== 'string') return out;
  const lines = splitLines(text);
  const { inFence } = scanFences(lines);
  lines.forEach((line, i) => {
    if (inFence[i]) return;
    for (const m of line.matchAll(/含文：`([\x21-\x5f\x61-\x7e]+)`「([^」]*)」/g)) {
      out.push({ path: m[1] ?? '', literal: m[2] ?? '', line: i + 1 });
    }
  });
  return out;
}

// ---- CLI 共用 -------------------------------------------------------------

export function isMain(metaUrl) {
  const entry = process.argv[1];
  if (typeof entry !== 'string' || entry === '') return false;
  return metaUrl === pathToFileURL(resolve(entry)).href;
}

export function failure(tool, findings) {
  const lines = findings.map((f) => `${tool}: FAIL ${f.file}:${String(f.line)}: ${f.rule}: ${f.message}`);
  lines.push(`${tool}: ${String(findings.length)} error(s)`);
  return { code: 1, stdout: '', stderr: `${lines.join('\n')}\n` };
}

export function success(tool, targets) {
  return { code: 0, stdout: `${targets.map((t) => `${tool}: OK ${t}`).join('\n')}\n`, stderr: '' };
}

export function usageFailure(tool, rule, message) {
  return failure(tool, [{ file: '-', line: 0, rule, message }]);
}

// 只接受 `--name value` 與 `--name=value`；未知選項、缺值、重複都算 USAGE。
export function parseArgs(argv, { options, positional }) {
  const values = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = eq < 0 ? arg.slice(2) : arg.slice(2, eq);
      if (!options.includes(name)) return { ok: false, message: `unknown option --${name}` };
      if (name in values) return { ok: false, message: `duplicate option --${name}` };
      let value;
      if (eq >= 0) {
        value = arg.slice(eq + 1);
      } else {
        value = argv[i + 1];
        i += 1;
      }
      if (typeof value !== 'string' || value === '' || (eq < 0 && value.startsWith('--'))) {
        return { ok: false, message: `option --${name} needs a value` };
      }
      values[name] = value;
    } else if (positional) {
      positionals.push(arg);
    } else {
      return { ok: false, message: `unexpected argument ${arg}` };
    }
  }
  return { ok: true, values, positionals };
}

export function readText(path) {
  try {
    return { ok: true, text: readFileSync(path, 'utf8') };
  } catch (e) {
    return { ok: false, message: `cannot read ${path}: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export function loadTasks(dir) {
  let names;
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.md')).sort();
  } catch (e) {
    return { ok: false, message: `cannot read tasks dir ${dir}: ${e instanceof Error ? e.message : String(e)}` };
  }
  const tasks = [];
  for (const name of names) {
    const path = join(dir, name);
    const r = readText(path);
    if (!r.ok) return r;
    tasks.push({ id: basename(name, '.md'), path, text: r.text });
  }
  return { ok: true, tasks };
}

export function tasksForBranch(branch, tasks) {
  return tasks.map((t) => ({ task: t, parsed: parseTaskFile(t) })).filter((x) => x.parsed.branch === branch);
}

// CLI 進入點：任何未捕捉的例外都轉成 exit 1。
export function runCli(tool, run) {
  let result;
  try {
    result = run(process.argv.slice(2));
  } catch (e) {
    result = usageFailure(tool, 'INPUT', `unexpected error: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (result.stdout !== '') process.stdout.write(result.stdout);
  if (result.stderr !== '') process.stderr.write(result.stderr);
  process.exitCode = result.code === 0 ? 0 : 1;
}
