import { describe, expect, it } from 'vitest';
import t056Migration from '../supabase/migrations/20261129205123_t056_daily_plan_provider_meta.sql?raw';
import planStoreSrc from '../supabase/functions/_shared/db/plan-store.ts?raw';

// QA static probes for T-056 AC-T56-1 / TC-1 (migration file name, timestamp rules,
// two nullable columns, and the four checks from ARCHITECTURE §4.8.5).
// The T-056 file is imported with ?raw so run-mutants keeps this test in the graph.

const REQUIRED = '20261129205123_t056_daily_plan_provider_meta.sql';
const AFTER = '20261129120437';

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

describe('T-056 QA migration file and §4.8.5 checks', () => {
  it('(QA-1) (AC-T56-1) (TC-1) the reserved migration file exists once, its stamp is later than 20261129120437 and every other migration, and it does not end in 00', () => {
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
    expect(others.every((item) => stamp !== null && stamp > item)).toBe(true);
    expect(t056Migration.length).toBeGreaterThan(0);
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
