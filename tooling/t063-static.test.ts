import { describe, expect, it } from 'vitest';
import migration from '../supabase/migrations/20261206001741_t063_chunk_key.sql?raw';

// vite 的 import.meta.glob（不安裝 vite 型別；只宣告用到的簽名）。
declare global {
  interface ImportMeta {
    glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

const MIGRATION_NAME = '20261206001741_t063_chunk_key.sql';
const migrationFiles = Object.keys(import.meta.glob('../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }));

/** Position of the first match of `needle`, or -1. */
function at(needle: RegExp): number {
  return migration.search(needle);
}

describe('T-063 migration (static text)', () => {
  it('(AC-T63-7) (TC-17) the migration file exists once, and no other file shares its 14-digit prefix', () => {
    const names = migrationFiles.map((path) => path.slice(path.lastIndexOf('/') + 1));
    expect(names.filter((n) => n.startsWith('20261206001741'))).toEqual([MIGRATION_NAME]);
  });

  it('(AC-T63-7) (TC-17) the five steps appear in order: function, card column, seed_chunk column, constraints, create_card', () => {
    const positions = [
      at(/create function public\.card_chunk_key\(/),
      at(/alter table public\.card\s+add column chunk_key/),
      at(/alter table public\.seed_chunk\s+add column chunk_key/),
      at(/add constraint card_user_id_chunk_key_key unique/),
      at(/add constraint seed_chunk_norm_chunk_key_key unique/),
      at(/create function public\.create_card\(/),
    ];
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('(AC-T63-7) (TC-17) all four constraints are named as specified', () => {
    for (const name of [
      'card_user_id_chunk_key_key',
      'card_chunk_key_nonempty_check',
      'seed_chunk_norm_chunk_key_key',
      'seed_chunk_chunk_key_nonempty_check',
    ]) {
      expect(migration).toContain(`add constraint ${name} `);
    }
    expect(migration).not.toMatch(/add constraint seed_chunk_chunk_key /);
  });

  it('(AC-T63-7) (TC-17) no CONCURRENTLY, no standalone begin; or commit; and no delete from card', () => {
    expect(migration.toLowerCase()).not.toContain('concurrently');
    expect(migration).not.toMatch(/^\s*begin;\s*$/im);
    expect(migration).not.toMatch(/^\s*commit;\s*$/im);
    expect(migration).not.toMatch(/delete\s+from\s+public\.card\b/i);
  });
});
