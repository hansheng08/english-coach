import { describe, expect, it } from 'vitest';
import dbProviderCallTest from './db-provider-call.test.ts?raw';

// vite 的 import.meta.glob（不安裝 vite 型別；只宣告用到的簽名）。
declare global {
  interface ImportMeta {
    glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

const FUNCTIONS = 'supabase/functions/';
const isProduction = (rel: string): boolean => !/(^|\/)test\/|\.test\.tsx?$|\.test-d\.ts$/.test(rel);

const toRecord = (raw: Record<string, unknown>, marker: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(raw)) {
    if (typeof content === 'string') out[path.slice(path.indexOf(marker) + marker.length)] = content;
  }
  return out;
};

const functionFiles = toRecord(
  import.meta.glob('../supabase/functions/**/*.ts', { query: '?raw', import: 'default', eager: true }),
  FUNCTIONS,
);
const migrations = toRecord(
  import.meta.glob('../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }),
  'supabase/migrations/',
);

/** 第三個參數的文字（頂層逗號切開）。 */
function thirdArgs(src: string): string[] {
  const found: string[] = [];
  for (const m of src.matchAll(/\.resolve\(/g)) {
    let depth = 1;
    const args: string[] = [];
    let current = '';
    for (let i = m.index + m[0].length; i < src.length; i += 1) {
      const ch = src.charAt(i);
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
      if (depth === 0) break;
      if (ch === ',' && depth === 1) {
        args.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    args.push(current);
    const third = args[2];
    if (third !== undefined) found.push(third.trim());
  }
  return found;
}

/** 回報每個「resolve 第三個參數是字面 0」的檔案。 */
function literalZeroResolves(files: Readonly<Record<string, string>>): string[] {
  const problems: string[] = [];
  for (const [rel, src] of Object.entries(files)) {
    if (!isProduction(rel)) continue;
    if (thirdArgs(src).some((a) => /^(0|NtdSchema\.parse\(\s*0\s*\))$/.test(a))) {
      problems.push(`${rel}: resolve() third argument is a literal 0`);
    }
  }
  return problems;
}

const CREATE_CLIENT_ALLOWED = ['_shared/db/service-db.ts', 'purge-audio/index.ts', 'daily-prep/index.ts'];

describe('T-020-fix2 static checks', () => {
  it('(AC-T20-21) (TC-30) no resolve() call passes a literal 0, and createServiceClient stays in its allowed files', () => {
    expect(Object.keys(functionFiles)).toContain('daily-prep/index.ts');
    expect(literalZeroResolves(functionFiles)).toEqual([]);
    expect(literalZeroResolves({ 'x/a.ts': "providers.resolve('llm', s, 0)" })).toEqual([expect.stringContaining('x/a.ts')]);
    expect(literalZeroResolves({ 'x/b.ts': "providers.resolve('llm', s, NtdSchema.parse(0))" })).toEqual([
      expect.stringContaining('x/b.ts'),
    ]);
    expect(literalZeroResolves({ 'x/c.ts': "providers.resolve('llm', s, used.value)" })).toEqual([]);
    const users = Object.entries(functionFiles)
      .filter(([rel, src]) => isProduction(rel) && /\bcreateServiceClient\b/.test(src))
      .map(([rel]) => rel);
    expect(users.filter((rel) => !CREATE_CLIENT_ALLOWED.includes(rel))).toEqual([]);
    expect(functionFiles['daily-prep/prepare-user.ts']).not.toContain('createServiceClient');
  });

  it('(AC-T20-24) (TC-34) the provider_call cost migration has a non-round, unique, later timestamp', () => {
    const newName = '20261129120437_t020_provider_call_cost.sql';
    const oldName = ['20261129', '100000_t020_provider_call_cost.sql'].join('');
    const names = Object.keys(migrations);
    expect(names).toContain(newName);
    expect(names).not.toContain(oldName);
    const body = migrations[newName] ?? '';
    expect(body).toContain('write_profile_settings');
    expect(body).toContain('cost_ntd');
    const stamps = names.map((n) => n.slice(0, 14));
    const stamp = newName.slice(0, 14);
    expect(BigInt(stamp)).toBeGreaterThan(20261129010006n);
    expect(stamp.endsWith('00')).toBe(false);
    expect(new Set(stamps).size).toBe(stamps.length);
    expect(dbProviderCallTest).toContain(newName);
    expect(dbProviderCallTest).not.toContain(oldName);
  });
});
