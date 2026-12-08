import { describe, expect, it } from 'vitest';
import t056Migration from '../supabase/migrations/20261129205123_t056_daily_plan_provider_meta.sql?raw';
import planStoreSrc from '../supabase/functions/_shared/db/plan-store.ts?raw';

// QA static probes for T-056 AC-T56-1 / TC-1 (migration file name, timestamp rules,
// two nullable columns, and the four checks from ARCHITECTURE §4.8.5).
// The T-056 file is imported with ?raw so run-mutants keeps this test in the graph.
// AC-T56-1 asks for a stamp later than every migration that existed on main when T-056 was written (and later than
// the reserved 20261129120437). It never asked for T-056 to stay the newest file, so migrations added after it
// (for example T-061a) are allowed; what must hold forever is that nothing slips in before it and nothing undoes it.

const REQUIRED = '20261129205123_t056_daily_plan_provider_meta.sql';
const AFTER = '20261129120437';
const T056_OBJECTS = [
  'provider_meta',
  'fallback_reason',
  'daily_plan_provider_meta_check',
  'daily_plan_fallback_reason_check',
  'daily_plan_meta_status_check',
  'daily_plan_fallback_reason_article_check',
] as const;

const rawMigrations = import.meta.glob('../supabase/migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const migrationFiles: Record<string, string> = {};
for (const [path, content] of Object.entries(rawMigrations)) {
  if (typeof content !== 'string') {
    throw new Error(`expected ${path} to be a raw SQL string`);
  }
  migrationFiles[path] = content;
}

function fileName(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] ?? path;
}

function stampOf(name: string): string | null {
  const match = /^(\d{14})_/.exec(name);
  return match?.[1] ?? null;
}

function compact(sql: string): string {
  return sql.replace(/\s+/gu, ' ').trim();
}

/** What a later migration must not do to the T-056 columns and checks: drop, rename or retype them, or drop/rename the table. */
function undoesT056(sql: string): string[] {
  const s = compact(sql).toLowerCase().replace(/"/gu, '');
  const hits: string[] = [];
  for (const name of T056_OBJECTS) {
    const n = name;
    if (new RegExp(`drop\\s+(column|constraint)\\s+(if\\s+exists\\s+)?${n}(\\s|;|,|$)`, 'u').test(s)) hits.push(`drop ${name}`);
    if (new RegExp(`rename\\s+(column\\s+|constraint\\s+)?${n}\\s+to\\s`, 'u').test(s)) hits.push(`rename ${name}`);
    if (new RegExp(`alter\\s+column\\s+${n}\\s+(set\\s+data\\s+)?type\\s`, 'u').test(s)) hits.push(`retype ${name}`);
    if (new RegExp(`alter\\s+column\\s+${n}\\s+set\\s+not\\s+null`, 'u').test(s)) hits.push(`not null ${name}`);
  }
  if (/drop\s+table\s+(if\s+exists\s+)?(public\.)?daily_plan(\s|;|,|$)/u.test(s)) hits.push('drop table daily_plan');
  if (/alter\s+table\s+(if\s+exists\s+)?(only\s+)?(public\.)?daily_plan\s+rename\s+to\s/u.test(s)) hits.push('rename table daily_plan');
  return hits;
}

describe('T-056 QA migration file and §4.8.5 checks', () => {
  it('(QA-1) (AC-T56-1) (TC-1) the reserved migration file exists once, its stamp is later than 20261129120437 and every migration that predates it, and it does not end in 00', () => {
    const names = Object.keys(migrationFiles).map(fileName);
    const hits = names.filter((name) => name === REQUIRED);
    expect(hits).toEqual([REQUIRED]);
    const stamps = names.map((name) => stampOf(name));
    expect(stamps.every((stamp) => stamp !== null)).toBe(true);
    const unique = new Set(stamps);
    expect(unique.size).toBe(stamps.length);
    const stamp = stampOf(REQUIRED);
    expect(stamp).toBe('20261129205123');
    expect(stamp && stamp > AFTER).toBe(true);
    expect(stamp?.endsWith('00')).toBe(false);
    const others = stamps.filter((item): item is string => item !== null && item !== stamp);
    // Every migration at or before the reserved stamp sits below the T-056 file (all of them predate it).
    expect(others.filter((item) => item <= AFTER).every((item) => stamp !== null && stamp > item)).toBe(true);
    // Nothing was slipped in between the reserved stamp and T-056: that would be a back-dated migration, which AC-T56-1 rules out.
    expect(others.filter((item) => item > AFTER && stamp !== null && item < stamp)).toEqual([]);
    expect(t056Migration.length).toBeGreaterThan(0);
  });

  it('(QA-1) (AC-T56-1) (TC-1) no migration after the T-056 file drops, renames or retypes what T-056 created', () => {
    const stamp = stampOf(REQUIRED);
    expect(stamp).not.toBeNull();
    const later = Object.entries(migrationFiles).filter(([path]) => {
      const s = stampOf(fileName(path));
      return s !== null && stamp !== null && s > stamp;
    });
    for (const [path, sql] of later) {
      expect({ file: fileName(path), undone: undoesT056(sql) }).toEqual({ file: fileName(path), undone: [] });
    }
    // The detector itself must see each kind of undo, otherwise the check above proves nothing.
    expect(undoesT056('alter table public.daily_plan drop column provider_meta;')).toEqual(['drop provider_meta']);
    expect(undoesT056('alter table daily_plan drop column if exists fallback_reason;')).toEqual(['drop fallback_reason']);
    expect(undoesT056('alter table daily_plan drop constraint daily_plan_meta_status_check;')).toEqual(['drop daily_plan_meta_status_check']);
    expect(undoesT056('alter table daily_plan rename column provider_meta to meta;')).toEqual(['rename provider_meta']);
    expect(undoesT056('alter table daily_plan alter column fallback_reason type text;')).toEqual(['retype fallback_reason']);
    expect(undoesT056('drop table if exists public.daily_plan;')).toEqual(['drop table daily_plan']);
    // Dropping a different column whose name merely ends in the same words is not an undo.
    expect(undoesT056('alter table daily_plan drop column noon_fallback_reason;')).toEqual([]);
  });

  it('(QA-2) (AC-T56-1) the migration adds nullable provider_meta and fallback_reason and the four §4.8.5 checks', () => {
    const sql = compact(t056Migration);
    expect(sql).toContain('provider_meta');
    expect(sql).toContain('fallback_reason');
    expect(sql).toMatch(/provider_meta\s+jsonb/iu);
    expect(sql).toMatch(/fallback_reason\s+jsonb/iu);
    expect(sql).toContain("provider_meta is null or jsonb_typeof(provider_meta) = 'object'");
    expect(sql).toContain("fallback_reason is null or jsonb_typeof(fallback_reason) = 'object'");
    expect(sql).toMatch(/\(?\s*status = 'ready'\s*\)?\s+or\s+\(provider_meta is null and fallback_reason is null\)/u);
    expect(sql).toContain('fallback_reason is null or is_fallback_article');
    expect(sql).not.toMatch(/provider_meta\s+jsonb\s+not\s+null/iu);
    expect(sql).not.toMatch(/fallback_reason\s+jsonb\s+not\s+null/iu);
  });
});


describe('T-056 QA plan-store column list (AC-T56-4)', () => {
  it('(QA-3) (AC-T56-4) (TC-6) PLAN_COLUMNS includes provider_meta and fallback_reason', () => {
    const match = /const PLAN_COLUMNS =\s*'([^']+)'/u.exec(planStoreSrc);
    expect(match).not.toBeNull();
    const cols = (match?.[1] ?? '').split(',').map((item) => item.trim());
    expect(cols).toContain('provider_meta');
    expect(cols).toContain('fallback_reason');
  });
});
