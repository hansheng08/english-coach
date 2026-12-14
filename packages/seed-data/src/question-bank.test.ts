import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { QUESTION_CATEGORIES } from '@english-coach/contracts';
import type { BankQuestion, QuestionBankBatch } from '@english-coach/contracts';
import { mulberry32, sampleWithSeed, seedFromString } from '@english-coach/domain';
import * as seedData from './index.ts';
import { checkQuestionBatch, renderQuestionMigration, renderQuestionSample } from './question-bank.ts';

// ---------- helpers ----------

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function question(n: number, category: BankQuestion['category'] = 'intro', text = `Please describe the project number ${String(n)}.`): BankQuestion {
  return { id: uuid(n), category, text };
}

/** 合格的第 1 批：三類各 10 題。 */
function goodBatch(): QuestionBankBatch {
  return { batch: 1, items: QUESTION_CATEGORIES.flatMap((category, c) => Array.from({ length: 10 }, (_, i) => question(c * 10 + i + 1, category))) };
}

function withItem0(patch: Partial<BankQuestion>): QuestionBankBatch {
  const b = goodBatch();
  return { ...b, items: b.items.map((item, i) => (i === 0 ? { ...item, ...patch } : item)) };
}

function issuesOf(data: unknown, others: readonly QuestionBankBatch[] = [], fileName = 'bank-1.json'): { rule: string; path: string; message: string }[] {
  const r = checkQuestionBatch({ fileName, data }, others);
  return r.ok ? [] : r.error.issues.map((i) => ({ rule: i.message.split(' ')[0] ?? '', path: i.path, message: i.message }));
}

function rules(issues: readonly { rule: string }[]): string[] {
  return issues.map((i) => i.rule);
}

// ---------- 規則 ----------

describe('checkQuestionBatch rules QB1–QB6', () => {
  it('(AC-T66-1) (TC-1) QB1: a category outside the three gives one QB1 with the question id', () => {
    const broken = withItem0({ category: 'coding' as never });
    const data = { ...broken, items: [...broken.items, question(31, 'intro')] };
    const r = checkQuestionBatch({ fileName: 'bank-1.json', data }, []);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.kind).toBe('validation');
    expect(r.error.issues).toHaveLength(1);
    expect(r.error.issues[0]?.message.startsWith('QB1 ')).toBe(true);
    expect(r.error.issues[0]?.message).toContain(uuid(1));
    expect(r.error.issues[0]?.path).toBe('items.0.category');
  });

  it('(AC-T66-1) (TC-2) QB2: outer space, 4 or 41 words, line break, "/", wrong ending, Han each give one QB2', () => {
    const words = (n: number): string => `Tell ${'more '.repeat(n - 2)}now.`;
    const bad = [' Tell me about your work.', 'Tell me about your work. ', words(4), words(41), 'Tell me about\nyour work.', 'Tell me about your work and/or school.', 'Tell me about your work!', 'Tell me about 你好 your work.'];
    for (const text of bad) {
      const issues = issuesOf(withItem0({ text })).filter((i) => i.path === 'items.0.text');
      expect(rules(issues), JSON.stringify(text)).toEqual(['QB2']);
      expect(issues[0]?.message, JSON.stringify(text)).toContain(uuid(1));
    }
    for (const text of [words(5), words(40), 'Why do you want this job?']) {
      expect(rules(issuesOf(withItem0({ text }))), text).toEqual([]);
    }
  });

  it('(AC-T66-2) (TC-3) QB3: first batch needs 30 questions and 10 per category; later batches need 1', () => {
    const g = goodBatch();
    expect(rules(issuesOf({ ...g, items: g.items.slice(1) }))).toEqual(['QB3']);
    const lacking = { ...g, items: g.items.map((item, i) => (i === 25 ? { ...item, category: 'behavioral' as const } : item)) };
    expect(rules(issuesOf(lacking))).toEqual(['QB3']);
    expect(rules(issuesOf({ batch: 2, items: [] }, [g], 'bank-2.json'))).toEqual(['QB3']);
    expect(issuesOf({ batch: 2, items: [question(100)] }, [g], 'bank-2.json')).toEqual([]);
    expect(checkQuestionBatch({ fileName: 'bank-1.json', data: g }, []).ok).toBe(true);
  });

  it('(AC-T66-3) (TC-4) QB4: the same id in one batch or in others gives QB4 with that id', () => {
    const g = goodBatch();
    const dupInBatch = { ...g, items: g.items.map((item, i) => (i === 1 ? { ...item, id: uuid(1) } : item)) };
    const a = issuesOf(dupInBatch);
    expect(rules(a)).toEqual(['QB4']);
    expect(a[0]?.message).toContain(uuid(1));
    const other: QuestionBankBatch = { batch: 2, items: [question(1, 'technical', 'Explain a cache.')] };
    const b = issuesOf(g, [other]);
    expect(rules(b)).toEqual(['QB4']);
    expect(b[0]?.message).toContain(uuid(1));
  });

  it('(AC-T66-3) (TC-5) QB5: texts that differ only by case, punctuation or spaces give QB5', () => {
    const g = goodBatch();
    const first = withItem0({ text: 'Tell me all about yourself.' });
    const dup = { ...first, items: first.items.map((item, i) => (i === 1 ? { ...item, text: 'tell me, all about   yourself?' } : item)) };
    const a = issuesOf(dup);
    expect(rules(a)).toEqual(['QB5']);
    expect(a[0]?.path).toBe('items.1.text');
    expect(a[0]?.message).toContain(uuid(2));
    const other: QuestionBankBatch = { batch: 2, items: [{ id: uuid(99), category: 'intro', text: 'Please describe the PROJECT number 1?' }] };
    expect(rules(issuesOf(g, [other]))).toEqual(['QB5']);
  });

  it('(AC-T66-4) (TC-6) QB6: file name must match batch, and a batch number has one file', () => {
    const g = goodBatch();
    expect(rules(issuesOf(g, [], 'bank-2.json'))).toEqual(['QB6']);
    expect(rules(issuesOf(g, [], 'batch-1.json'))).toEqual(['QB6']);
    const other: QuestionBankBatch = { batch: 1, items: [question(500, 'technical', 'Explain a cache.')] };
    expect(rules(issuesOf(g, [other]))).toEqual(['QB6']);
    expect(issuesOf(g, [], 'supabase/question-bank/bank-1.json')).toEqual([]);
  });

  it('(AC-T66-5) (TC-7) every issue comes back at once as a ValidationError; a good batch is ok', () => {
    const base = goodBatch();
    const g = { ...base, items: [...base.items, question(31, 'intro')] };
    const items = g.items.map((item, i): unknown => {
      if (i === 0) return { ...item, category: 'coding' };
      if (i === 1) return { ...item, text: 'Too short.' };
      if (i === 2) return { ...item, id: uuid(4) };
      return item;
    });
    const r = checkQuestionBatch({ fileName: 'bank-1.json', data: { ...g, items } }, []);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.kind).toBe('validation');
    expect(r.error.issues.map((i) => i.message.split(' ')[0])).toEqual(['QB1', 'QB2', 'QB4']);
    expect(r.error.message).toBe(r.error.issues[0]?.message);
    const good = checkQuestionBatch({ fileName: 'bank-1.json', data: g }, []);
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.value).toEqual(g);
  });

  it('(AC-T66-5) (TC-7) a wrong shape is a ValidationError too, not a throw', () => {
    for (const data of [null, 'x', { batch: 1 }, { batch: 'one', items: [] }, { batch: 1, items: [1] }]) {
      const r = checkQuestionBatch({ fileName: 'bank-1.json', data }, []);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.kind).toBe('validation');
    }
  });
});

// ---------- 產生器 ----------

describe('renderQuestionMigration and renderQuestionSample', () => {
  it('(AC-T66-6) (TC-8) migration matches the template, with quotes doubled and no extra columns', () => {
    const batch: QuestionBankBatch = {
      batch: 3,
      items: [
        { id: '00000000-0000-4000-8000-000000000001', category: 'intro', text: "Tell me about what you've built." },
        { id: '00000000-0000-4000-8000-000000000002', category: 'technical', text: 'Explain how a cache works.' },
      ],
    };
    const expected = [
      '-- B-004 question bank batch 3 (generated format: packages/seed-data/src/question-bank.ts renderQuestionMigration; source supabase/question-bank/bank-3.json).',
      'insert into public.question (id, source, category, text) values',
      "  ('00000000-0000-4000-8000-000000000001', 'bank', 'intro', 'Tell me about what you''ve built.'),",
      "  ('00000000-0000-4000-8000-000000000002', 'bank', 'technical', 'Explain how a cache works.');",
      '',
    ].join('\n');
    const out = renderQuestionMigration(batch);
    expect(out).toBe(expected);
    expect(out).not.toMatch(/on conflict|user_id|resume_id|cited_experience|retired/);
  });

  it('(AC-T66-7) (TC-9) sample has 5 rows picked by sampleWithSeed(items, 5, 20261128) and is stable', () => {
    const batch = goodBatch();
    const out = renderQuestionSample(batch);
    expect(renderQuestionSample(batch)).toBe(out);
    const lines = out.trimEnd().split('\n');
    expect(lines[2]).toBe('| # | category | text |');
    const rows = lines.slice(4);
    expect(rows).toHaveLength(5);
    const picked = sampleWithSeed(batch.items, 5, 20261128);
    expect(rows).toEqual(picked.map((q, i) => `| ${String(i + 1)} | ${q.category} | ${q.text} |`));
    expect(seedData.QUESTION_SAMPLE_SEED).toBe(20261128);
  });
});

// ---------- drift ----------

const BANK_JSON = /^bank-([1-9][0-9]*)\.json$/;
const SAMPLE_NAME = /^bank-([1-9][0-9]*)\.sample\.md$/;
const MIGRATION_SUFFIX = /_b004_question_bank_([1-9][0-9]*)\.sql$/;

/** 回傳失敗訊息（空陣列表示通過）。 */
function driftFailures(dir: string, migrationDir: string): string[] {
  const read = (d: string): Map<string, string> => {
    const out = new Map<string, string>();
    if (!existsSync(d)) return out;
    for (const name of readdirSync(d).sort()) out.set(name, readFileSync(join(d, name), 'utf8'));
    return out;
  };
  const files = read(dir);
  const migrations = read(migrationDir);
  const failures: string[] = [];
  const batches = new Map<number, { fileName: string; data: unknown }>();
  for (const [name, text] of files) {
    const m = BANK_JSON.exec(name);
    if (m === null) continue;
    try {
      batches.set(Number(m[1]), { fileName: name, data: JSON.parse(text) as unknown });
    } catch {
      failures.push(`${name}: not valid JSON`);
    }
  }
  const valid = new Map<number, QuestionBankBatch>();
  for (const [n, { fileName, data }] of batches) {
    const others = [...valid.values()];
    const checked = checkQuestionBatch({ fileName, data }, others);
    if (!checked.ok) {
      failures.push(`${fileName}: ${checked.error.issues.map((i) => i.message).join(' | ')}`);
      continue;
    }
    valid.set(n, checked.value);
    const migNames = [...migrations.keys()].filter((k) => MIGRATION_SUFFIX.exec(k)?.[1] === String(n));
    const [only, ...extra] = migNames;
    if (only === undefined || extra.length > 0) failures.push(`batch ${String(n)}: need exactly one migration ending _b004_question_bank_${String(n)}.sql`);
    else if (migrations.get(only) !== renderQuestionMigration(checked.value)) failures.push(`batch ${String(n)}: ${only} differs from renderQuestionMigration`);
    if (files.get(`bank-${String(n)}.sample.md`) !== renderQuestionSample(checked.value)) failures.push(`batch ${String(n)}: sample differs from renderQuestionSample`);
  }
  for (const name of migrations.keys()) {
    const n = MIGRATION_SUFFIX.exec(name)?.[1];
    if (n !== undefined && !batches.has(Number(n))) failures.push(`${name}: no bank-${n}.json`);
  }
  for (const name of files.keys()) {
    const n = SAMPLE_NAME.exec(name)?.[1];
    if (n !== undefined && !batches.has(Number(n))) failures.push(`${name}: no bank-${n}.json`);
  }
  return failures;
}

const ROOT = join(fileURLToPath(import.meta.url), '..', '..', '..', '..');

describe('question bank drift', () => {
  it('(AC-T66-8) (TC-10) every bank JSON passes, and migration and sample equal the generators; no orphans', () => {
    expect(driftFailures(join(ROOT, 'supabase', 'question-bank'), join(ROOT, 'supabase', 'migrations'))).toEqual([]);
  });

  it('(AC-T66-8) (TC-11) an empty directory passes', () => {
    const empty = join(ROOT, 'packages', 'seed-data', 'test', 'fixtures', 'question-bank', 'empty');
    expect(driftFailures(empty, empty)).toEqual([]);
  });

  it('(AC-T66-8) (TC-10) the drift check notices a changed or orphan file', () => {
    const missing = join(ROOT, 'packages', 'seed-data', 'test', 'fixtures', 'question-bank', 'does-not-exist');
    expect(driftFailures(missing, missing)).toEqual([]);
    const bank = join(ROOT, 'supabase', 'question-bank');
    // 目錄對調：bank 目錄當 migration 目錄時，bank-1.json 沒有對應的 migration
    expect(driftFailures(bank, missing).length).toBeGreaterThan(0);
  });
});

describe('bank-1.json content', () => {
  const bank = JSON.parse(readFileSync(join(ROOT, 'supabase', 'question-bank', 'bank-1.json'), 'utf8')) as QuestionBankBatch;

  it('(AC-T66-9) (TC-12) has 30 questions, 10 in each category, and 30 distinct ids', () => {
    expect(bank.items).toHaveLength(30);
    for (const category of QUESTION_CATEGORIES) expect(bank.items.filter((q) => q.category === category)).toHaveLength(10);
    expect(new Set(bank.items.map((q) => q.id)).size).toBe(30);
  });
});

describe('prng as the question sample uses it', () => {
  it('(AC-T66-10) (TC-13) mulberry32(1) first five values, sampleWithSeed and seedFromString are stable', () => {
    const next = mulberry32(1);
    expect(Array.from({ length: 5 }, () => next())).toEqual([0.6270739405881613, 0.002735721180215478, 0.5274470399599522, 0.9810509674716741, 0.9683778982143849]);
    const items = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const first = sampleWithSeed(items, 4, 7);
    expect(sampleWithSeed(items, 4, 7)).toEqual(first);
    expect(new Set(first).size).toBe(4);
    expect(seedFromString('a')).toBe(seedFromString('a'));
  });
});
