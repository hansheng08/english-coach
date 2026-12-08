import { describe, expect, it } from 'vitest';
import migration from '../supabase/migrations/20261124160000_t006_attempts_answers_checkins_metrics.sql?raw';
import costMigration from '../supabase/migrations/20261129120437_t020_provider_call_cost.sql?raw';
import repository from '../supabase/functions/_shared/db/provider-call.ts?raw';
import t006Pgtap from '../supabase/tests/t006_rls_test.sql?raw';

// 把 TS 寫入的欄位和真實資料庫的 INSERT 欄位權限綁在一起：後者由 CI db job 的 t006 pgTAP 對真實資料庫斷言（AC-T6-2）。
const grantColumns = (sql: string): string[] => {
  const m = /^grant insert \(([^)]*)\) on table public\.provider_call to authenticated;$/m.exec(sql);
  return m?.[1]?.split(',').map((c) => c.trim()) ?? [];
};
const repositoryColumns = (ts: string): string[] => {
  const m = /export const PROVIDER_CALL_COLUMNS = \[([^\]]*)\] as const;/.exec(ts);
  return [...(m?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((x) => x[1] ?? '');
};

const NEW_COLUMNS = ['cost_ntd', 'input_tokens', 'output_tokens'];

describe('provider_call repository ↔ T-006 migration', () => {
  it('(AC-T7-3) PROVIDER_CALL_COLUMNS equals the authenticated INSERT grant on public.provider_call', () => {
    const granted = grantColumns(migration);
    expect(granted).toHaveLength(8);
    expect(repositoryColumns(repository)).toEqual([...granted, ...grantColumns(costMigration)]);
  });

  it('(AC-T20-17) (TC-24) the T-020 migration grants INSERT on the three new columns, appended to the T-006 eight', () => {
    expect(grantColumns(costMigration)).toEqual(NEW_COLUMNS);
    expect(repositoryColumns(repository)).toEqual([...grantColumns(migration), ...NEW_COLUMNS]);
  });

  it('(AC-T20-17) (TC-25) t006 pgTAP lists the three new columns in columns_are and in the INSERT results_eq, plan unchanged', () => {
    const lines = t006Pgtap.split('\n');
    const columnsAre = lines.filter((l) => l.includes("columns_are('public', 'provider_call'"));
    const insertEq = lines.filter((l) => l.includes("'public.provider_call'::regclass") && l.includes("'INSERT')") && l.includes('results_eq'));
    expect(columnsAre).toHaveLength(1);
    expect(insertEq).toHaveLength(1);
    for (const c of NEW_COLUMNS) {
      expect(columnsAre[0]).toContain(`'${c}'`);
      expect(insertEq[0]).toContain(`('${c}')`);
    }
    expect(t006Pgtap.split('select plan(134);')).toHaveLength(2);
    expect(t006Pgtap.replace(/\n$/, '').split('\n')).toHaveLength(271);
  });
});
