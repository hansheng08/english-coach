import { QUESTION_CATEGORIES, QuestionBankBatchSchema, err, newsWords, ok } from '@english-coach/contracts';
import type { QuestionBankBatch, Result, ValidationError, ValidationIssue } from '@english-coach/contracts';
import { sampleWithSeed } from '@english-coach/domain';

/** ARCHITECTURE §4.20 檢查規則的編號。 */
type Rule = 'QB1' | 'QB2' | 'QB3' | 'QB4' | 'QB5' | 'QB6';

const RULE_ORDER: Record<Rule, number> = { QB1: 1, QB2: 2, QB3: 3, QB4: 4, QB5: 5, QB6: 6 };

type Found = { readonly rule: Rule; readonly path: string; readonly detail: string; readonly id: string | null };

export const QUESTION_SAMPLE_SEED = 20261128;
export const QUESTION_SAMPLE_SIZE = 5;

const MIN_WORDS = 5;
const MAX_WORDS = 40;
const FIRST_BATCH_MIN_TOTAL = 30;
const FIRST_BATCH_MIN_PER_CATEGORY = 10;
const FILE_NAME = /^bank-([1-9][0-9]*)\.json$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function basename(fileName: string): string {
  return fileName.split(/[\\/]/).pop() ?? '';
}

function rawItems(data: unknown): readonly unknown[] {
  const items: unknown = isRecord(data) ? data['items'] : undefined;
  return Array.isArray(items) ? items : [];
}

function idOf(item: unknown): string | null {
  const id = isRecord(item) ? item['id'] : undefined;
  return typeof id === 'string' ? id : null;
}

/** QB5 的正規化：轉小寫 → 拿掉不是字母、數字、空白的字元 → 空白壓成一個 → trim。 */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** QB2：回傳 `text` 違反的每一點（空陣列表示合格）。 */
function textProblems(text: string): string[] {
  const problems: string[] = [];
  if (text.trim() !== text) problems.push('has outer whitespace');
  const words = newsWords(text).length;
  if (words < MIN_WORDS || words > MAX_WORDS) problems.push(`has ${String(words)} words, expected ${String(MIN_WORDS)} to ${String(MAX_WORDS)}`);
  if (/[\r\n]/.test(text)) problems.push('has a line break');
  if (text.includes('/')) problems.push('has "/"');
  if (!/[?.]$/.test(text)) problems.push('must end with "?" or "."');
  if (/\p{Script=Han}/u.test(text)) problems.push('has a Han character');
  return problems;
}

/** zod 的 issue 對應規則：`category` → QB1，其他 → QB2；path 只留到欄位層級。 */
function fromZod(path: readonly PropertyKey[], data: unknown): Found {
  const [head, index, field] = path;
  if (head === 'items' && typeof index === 'number' && typeof field === 'string') {
    const rule: Rule = field === 'category' ? 'QB1' : 'QB2';
    const detail = field === 'category' ? `category must be one of ${QUESTION_CATEGORIES.join(', ')}` : `${field} has the wrong shape`;
    return { rule, path: `items.${String(index)}.${field}`, detail, id: idOf(rawItems(data)[index]) };
  }
  if (head === 'items' && typeof index === 'number') {
    return { rule: 'QB2', path: `items.${String(index)}`, detail: 'item must be an object', id: idOf(rawItems(data)[index]) };
  }
  const where = head === 'batch' ? 'batch' : head === 'items' ? 'items' : 'batch';
  return { rule: 'QB2', path: where, detail: `${where} has the wrong shape`, id: null };
}

function itemChecks(data: unknown): Found[] {
  const found: Found[] = [];
  rawItems(data).forEach((item, i) => {
    if (!isRecord(item)) return;
    const text = item['text'];
    if (typeof text !== 'string') return;
    const problems = textProblems(text);
    if (problems.length > 0) found.push({ rule: 'QB2', path: `items.${String(i)}.text`, detail: `text ${problems.join('; ')}`, id: idOf(item) });
  });
  return found;
}

/** QB3：數量。只在 `batch` 是數字時檢查。 */
function countChecks(data: unknown): Found[] {
  const batch = isRecord(data) ? data['batch'] : undefined;
  if (typeof batch !== 'number') return [];
  const items = rawItems(data);
  if (batch !== 1) {
    return items.length >= 1 ? [] : [{ rule: 'QB3', path: 'items', detail: 'a batch after the first needs at least 1 question', id: null }];
  }
  const problems: string[] = [];
  if (items.length < FIRST_BATCH_MIN_TOTAL) problems.push(`batch 1 has ${String(items.length)} questions, needs at least ${String(FIRST_BATCH_MIN_TOTAL)}`);
  for (const category of QUESTION_CATEGORIES) {
    const n = items.filter((item) => isRecord(item) && item['category'] === category).length;
    if (n < FIRST_BATCH_MIN_PER_CATEGORY) problems.push(`${category} has ${String(n)}, needs at least ${String(FIRST_BATCH_MIN_PER_CATEGORY)}`);
  }
  return problems.length === 0 ? [] : [{ rule: 'QB3', path: 'items', detail: problems.join('; '), id: null }];
}

/** QB4、QB5：同批和所有批次之間不重複；先出現的那題不算錯，後出現的才回 issue。 */
function duplicateChecks(data: unknown, others: readonly QuestionBankBatch[]): Found[] {
  const found: Found[] = [];
  const ids = new Set<string>();
  const texts = new Set<string>();
  for (const other of others) {
    for (const item of other.items) {
      ids.add(item.id);
      texts.add(normalizeText(item.text));
    }
  }
  rawItems(data).forEach((item, i) => {
    if (!isRecord(item)) return;
    const id = idOf(item);
    if (id !== null) {
      if (ids.has(id)) found.push({ rule: 'QB4', path: `items.${String(i)}.id`, detail: 'duplicate id', id });
      ids.add(id);
    }
    const text = item['text'];
    if (typeof text === 'string') {
      const key = normalizeText(text);
      if (texts.has(key)) found.push({ rule: 'QB5', path: `items.${String(i)}.text`, detail: 'duplicate text after normalization', id });
      texts.add(key);
    }
  });
  return found;
}

/** QB6：`batch` 要等於檔名的 `<n>`，同一個 `batch` 只有一個檔案。 */
function batchChecks(input: { readonly fileName: string; readonly data: unknown }, others: readonly QuestionBankBatch[]): Found[] {
  const found: Found[] = [];
  const batch = isRecord(input.data) ? input.data['batch'] : undefined;
  const name = basename(input.fileName);
  const match = FILE_NAME.exec(name);
  if (match === null || (typeof batch === 'number' && Number(match[1]) !== batch)) {
    found.push({ rule: 'QB6', path: 'fileName', detail: `file name ${name} does not match batch`, id: null });
  }
  if (typeof batch === 'number' && others.some((o) => o.batch === batch)) {
    found.push({ rule: 'QB6', path: 'batch', detail: `batch ${String(batch)} already exists in another file`, id: null });
  }
  return found;
}

/**
 * ARCHITECTURE §4.20：題庫一批的檢查規則 QB1～QB6。`fileName` 只取 basename。
 * 全部 issue 一次回傳（依規則編號排序）；同一規則在同一個 path 只回一條。
 */
export function checkQuestionBatch(
  input: { readonly fileName: string; readonly data: unknown },
  others: readonly QuestionBankBatch[],
): Result<QuestionBankBatch, ValidationError> {
  const parsed = QuestionBankBatchSchema.safeParse(input.data);
  const found: Found[] = [
    ...(parsed.success ? [] : parsed.error.issues.map((issue) => fromZod(issue.path, input.data))),
    ...itemChecks(input.data),
    ...countChecks(input.data),
    ...duplicateChecks(input.data, others),
    ...batchChecks(input, others),
  ];
  found.sort((a, b) => RULE_ORDER[a.rule] - RULE_ORDER[b.rule]);

  const issues: ValidationIssue[] = [];
  const keys = new Set<string>();
  for (const f of found) {
    const key = `${f.rule}|${f.path}`;
    if (keys.has(key)) continue;
    keys.add(key);
    issues.push({ path: f.path, message: `${f.rule} ${f.detail}${f.id === null ? '' : ` (id ${f.id})`}` });
  }
  const first = issues[0];
  if (first !== undefined) return err({ kind: 'validation', issues, message: first.message });
  if (!parsed.success) {
    const message = 'QB2 input has the wrong shape';
    return err({ kind: 'validation', issues: [{ path: 'batch', message }], message });
  }
  return ok(parsed.data);
}

function sqlText(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/** ARCHITECTURE §4.20 的 migration 格式；決定性輸出，結尾一個換行。只做格式化，不驗證。 */
export function renderQuestionMigration(batch: QuestionBankBatch): string {
  const n = String(batch.batch);
  const header = `-- B-004 question bank batch ${n} (generated format: packages/seed-data/src/question-bank.ts renderQuestionMigration; source supabase/question-bank/bank-${n}.json).`;
  const insert = 'insert into public.question (id, source, category, text) values';
  const last = batch.items.length - 1;
  const rows = batch.items.map((item, i) => `  (${sqlText(item.id)}, 'bank', ${sqlText(item.category)}, ${sqlText(item.text)})${i === last ? ';' : ','}`);
  return `${[header, insert, ...rows].join('\n')}\n`;
}

function cell(s: string): string {
  return s.replace(/\|/g, '\\|');
}

/** ARCHITECTURE §4.20 的抽查樣本（Markdown 表格）；決定性輸出，結尾一個換行。只做格式化，不驗證。 */
export function renderQuestionSample(batch: QuestionBankBatch): string {
  const n = String(batch.batch);
  const picked = sampleWithSeed(batch.items, QUESTION_SAMPLE_SIZE, QUESTION_SAMPLE_SEED);
  const title = `# B-004 question bank batch ${n} sample (QUESTION_SAMPLE_SEED ${String(QUESTION_SAMPLE_SEED)}, ${String(picked.length)} of ${String(batch.items.length)}; source supabase/question-bank/bank-${n}.json)`;
  const rows = picked.map((item, i) => `| ${String(i + 1)} | ${cell(item.category)} | ${cell(item.text)} |`);
  return `${[title, '', '| # | category | text |', '|---|---|---|', ...rows].join('\n')}\n`;
}
