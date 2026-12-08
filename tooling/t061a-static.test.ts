import { describe, expect, it } from 'vitest';
import migration from '../supabase/migrations/20261202184117_daily_plan_noon_lease.sql?raw';
import t005Sql from '../supabase/tests/t005_rls_test.sql?raw';
import pgTap from '../supabase/tests/t061a_daily_plan_noon_lease_test.sql?raw';

/** Same six values, same order, as NOON_FALLBACK_REASONS (packages/contracts/src/plan.ts; its own test pins that list). */
const NOON_FALLBACK_REASONS = [
  'settings_read_failed',
  'usage_read_failed',
  'no_consent',
  'monthly_cap_reached',
  'resolve_failed',
  'llm_batch_failed',
];

// vite 的 import.meta.glob（不安裝 vite 型別；只宣告用到的簽名）。
declare global {
  interface ImportMeta {
    glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

const MIGRATION_NAME = '20261202184117_daily_plan_noon_lease.sql';
const migrationFiles = Object.keys(import.meta.glob('../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }));

describe('T-061a migration (static text)', () => {
  it('(AC-T61-1) (TC-1) the migration file exists once, and no other file shares its 14-digit prefix', () => {
    const names = migrationFiles.map((path) => path.slice(path.lastIndexOf('/') + 1));
    expect(names.filter((n) => n.startsWith('20261202184117'))).toEqual([MIGRATION_NAME]);
  });

  it('(AC-T61-1) (TC-1) adds the four columns, the four named checks and the backfill update', () => {
    expect(migration).toMatch(/add column noon_prepared_at timestamptz[,\s]/);
    expect(migration).toMatch(/add column noon_claimed_at timestamptz[,\s]/);
    expect(migration).toMatch(/add column noon_failure jsonb[,\s]/);
    expect(migration).toMatch(/add column noon_fallback_reason text[;\s]/);
    for (const name of [
      'daily_plan_noon_failure_object_check',
      'daily_plan_noon_frozen_no_failure_check',
      'daily_plan_noon_fallback_reason_check',
      'daily_plan_noon_fallback_reason_frozen_check',
    ]) {
      expect(migration, name).toContain(`add constraint ${name}`);
    }
    expect(migration).toMatch(/update public\.daily_plan\s+set noon_prepared_at = claimed_at\s+where status = 'ready' and noon_prepared_at is null;/);
  });

  it('(AC-T61-1) (TC-1) the reason check lists exactly NOON_FALLBACK_REASONS; no check 3 and no grant', () => {
    const list = /noon_fallback_reason in \(([^)]*)\)/.exec(migration)?.[1] ?? '';
    const values = list.split(',').map((s) => s.trim().replaceAll("'", ''));
    expect(values).toEqual(NOON_FALLBACK_REASONS);
    expect(migration).not.toMatch(/status\s*<>\s*'ready'/);
    expect(migration).not.toMatch(/ready_check|status = 'ready' or noon_prepared_at/);
    expect(migration.toLowerCase()).not.toMatch(/\bgrant\b/);
  });
});

describe('T-061a t005 columns_are (static text)', () => {
  it('(AC-T61-3) (TC-5) daily_plan columns_are lists 23 columns with the four new ones; line count and plan(69) are unchanged', () => {
    const line = t005Sql.split('\n').find((l) => l.startsWith("select columns_are('public', 'daily_plan'")) ?? '';
    const list = /array\[([^\]]*)\]/.exec(line)?.[1] ?? '';
    const names = list.split(',').map((s) => s.trim().replaceAll("'", ''));
    expect(names).toHaveLength(23);
    for (const c of ['noon_prepared_at', 'noon_claimed_at', 'noon_failure', 'noon_fallback_reason']) expect(names).toContain(c);
    expect(t005Sql.split('\n').length - 1).toBe(128);
    expect(t005Sql.match(/select plan\(69\);/g)).toHaveLength(1);
  });
});

describe('T-061a pgTAP file (static text)', () => {
  it('(AC-T61-2) (TC-2) (TC-3) (TC-4) declares a plan that matches the number of assertions', () => {
    const declared = Number(/select plan\((\d+)\);/.exec(pgTap)?.[1] ?? '-1');
    const asserted = pgTap.match(/^select (?:lives_ok|throws_ok|is|isnt|ok)\(/gm)?.length ?? 0;
    expect(declared).toBe(asserted);
  });
});
