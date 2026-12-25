import { describe, expect, it } from 'vitest';

declare global {
  interface ImportMeta {
    glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

const migrations = Object.keys(import.meta.glob('../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }));

describe('T-069 migration boundary', () => {
  it('(AC-T69-5) (TC-6) exactly one t069 migration exists and it has the fixed name', () => {
    const t069 = migrations.filter((p) => p.includes('_t069_'));
    expect(t069.map((p) => p.slice(p.lastIndexOf('/') + 1))).toEqual(['20261225140000_t069_profile_upsert.sql']);
  });
});
