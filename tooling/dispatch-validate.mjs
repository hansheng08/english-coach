// O-036: dispatch checks run before Claude starts (gate job of claude-run-task.yml).
// Pure functions, Node built-ins only, no I/O. Bad input yields a problem list, never a throw.
// Problem strings start with a reason code: tasks_table_invalid, missing_tasks_row,
// prereq_unmerged, duplicate_run.

export const TASK_ID_RE = /^[TQOAP]-[0-9]{3}[a-z]?(-fix[1-9][0-9]*)?$/;
const TASK_ID_IN_TEXT_RE = /(?<![A-Za-z0-9-])[TQOAP]-[0-9]{3}[a-z]?(?:-fix[1-9][0-9]*)?(?![A-Za-z0-9-])/g;

export const TASKS_HEADER = ['編號', '標題', '依賴', 'AC／NFR', '相關 Q', '驗收方式（共通驗收以外）', 'QA', '狀態', '分支', 'PR'];

// Split a markdown table line into cells; `\|` stays inside a cell.
function splitRow(line) {
  let body = line.trim();
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '\\' && body[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function parseTasksTable(text) {
  if (typeof text !== 'string') return { ok: false, message: 'TASKS.md text is not a string' };
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => {
    if (!l.trim().startsWith('|')) return false;
    const c = splitRow(l);
    return c.length === TASKS_HEADER.length && c.every((v, i) => v === TASKS_HEADER[i]);
  });
  if (start < 0) return { ok: false, message: 'main table header (10 columns) not found in docs/TASKS.md' };
  const rows = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const raw = lines[i] ?? '';
    if (!raw.trim().startsWith('|')) break;
    const cells = splitRow(raw);
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const id = cells[0] ?? '';
    if (!TASK_ID_RE.test(id)) continue;
    if (cells.length !== TASKS_HEADER.length) {
      return { ok: false, message: `line ${i + 1}: row ${id} has ${cells.length} columns, expected ${TASKS_HEADER.length}` };
    }
    rows.push({ id, deps: cells[2] ?? '', status: cells[7] ?? '', line: i + 1 });
  }
  return { ok: true, rows };
}

export function isMergedStatus(status) {
  return typeof status === 'string' && /^完成/.test(status.trim());
}

export function dependencyIds(deps) {
  if (typeof deps !== 'string') return [];
  return [...new Set(deps.match(TASK_ID_IN_TEXT_RE) ?? [])];
}

export function resolveRow(rows, id) {
  const exact = rows.find((r) => r.id === id);
  if (exact) return exact;
  const parent = /^(.*)-fix[1-9][0-9]*$/.exec(id)?.[1];
  if (parent === undefined) return null;
  return rows.find((r) => r.id === parent) ?? null;
}

const FINISHED = new Set(['completed', 'cancelled']);

export function dispatchProblems({ taskId, tasksMdText, currentRunId, runs }) {
  const problems = [];
  const table = parseTasksTable(tasksMdText);
  if (!table.ok) {
    problems.push(`tasks_table_invalid: ${table.message}`);
  } else {
    const row = resolveRow(table.rows, taskId);
    if (!row) {
      problems.push(`missing_tasks_row: no row for ${taskId} (nor its parent) in docs/TASKS.md main table`);
    } else {
      const bad = [];
      const fixParent = /^(.*)-fix[1-9][0-9]*$/.exec(taskId)?.[1];
      for (const dep of dependencyIds(row.deps)) {
        if (dep === taskId || dep === fixParent) continue;
        const depRow = resolveRow(table.rows, dep);
        if (!depRow) bad.push(`${dep} (no row)`);
        else if (!isMergedStatus(depRow.status)) bad.push(`${dep} (status: ${depRow.status || 'empty'})`);
      }
      if (bad.length > 0) problems.push(`prereq_unmerged: prerequisites not merged: ${bad.join(', ')}`);
    }
  }
  const name = `run-task ${taskId}`;
  const older = (Array.isArray(runs) ? runs : [])
    .filter((r) => r.id !== currentRunId && !FINISHED.has(r.status) && (r.name === name || r.display_title === name))
    .map((r) => r.id)
    .filter((id) => id < currentRunId);
  if (older.length > 0) {
    problems.push(`duplicate_run: ${name} already active in run ${Math.min(...older)}; run ${currentRunId} must stop`);
  }
  return problems;
}
