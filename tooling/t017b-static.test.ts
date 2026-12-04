import { describe, expect, it } from 'vitest';
import t014 from '../docs/qa/mutants/T-014.json?raw';
import t015 from '../docs/qa/mutants/T-015.json?raw';
import t017 from '../docs/qa/mutants/T-017.json?raw';
import paidSource from '../supabase/functions/_shared/config/paid.ts?raw';

// vite 的 import.meta.glob（不安裝 vite 型別；只宣告用到的簽名）。
declare global {
  interface ImportMeta {
    glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

const rawSources = import.meta.glob('../supabase/functions/_shared/{config,providers}/**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const sources = new Map<string, string>();
for (const [path, value] of Object.entries(rawSources)) {
  if (typeof value === 'string') sources.set(path.replace('../', ''), value);
}

type Mutant = { readonly id: string; readonly file: string; readonly before: string };
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
function parseMutants(raw: string): Mutant[] {
  const doc: unknown = JSON.parse(raw);
  const list = isRecord(doc) ? doc['mutants'] : undefined;
  if (!Array.isArray(list)) return [];
  const out: Mutant[] = [];
  for (const item of list as unknown[]) {
    if (!isRecord(item)) continue;
    const { id, file, before } = item;
    if (typeof id === 'string' && typeof file === 'string' && typeof before === 'string') out.push({ id, file, before });
  }
  return out;
}
const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

/**
 * 在 main（本單之前）就已過期、出現 0 次的 T-014 突變；是否改寫由 QA 決定。
 * M14 是任務單說的過期突變（paid.ts 的 value === undefined || value.length === 0）。M3、M12、M13 在 registry.ts
 * （本單沒有碰），在 main 也已經是 0 次；任務單沒有列到，報告已記錄。
 */
const STALE = new Set(['T-014:M3', 'T-014:M12', 'T-014:M13', 'T-014:M14']);

describe('T-017b 不退步：QA 突變檔的 before 字串', () => {
  it('(AC-T17-16) (TC-26) M14 出現 0 次、其餘每筆在目標檔剛好 1 次', () => {
    expect(sources.size).toBeGreaterThan(10);
    const files = [
      ['T-014', t014],
      ['T-015', t015],
      ['T-017', t017],
    ] as const;
    const mismatches: string[] = [];
    for (const [task, raw] of files) {
      const mutants = parseMutants(raw);
      expect(mutants.length).toBeGreaterThan(0);
      for (const m of mutants) {
        const source = sources.get(m.file);
        const expected = STALE.has(`${task}:${m.id}`) ? 0 : 1;
        const actual = source === undefined ? -1 : count(source, m.before);
        if (actual !== expected) mismatches.push(`${task}:${m.id} expected ${String(expected)} got ${String(actual)}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('(AC-T17-16) (TC-26) 靜態確認：paid.ts 回傳 trim 後的金鑰，M14 的舊字串不存在', () => {
    expect(count(paidSource, 'value === undefined || value.length === 0')).toBe(0);
    expect(paidSource).toContain('return ok(value.trim());');
  });

  it('(AC-T17-12) (TC-26) 靜態確認：兩個 transport 的 fetch 都設 redirect: manual', () => {
    for (const file of [
      'supabase/functions/_shared/providers/azure-speech/transport.ts',
      'supabase/functions/_shared/providers/gemini/transport.ts',
    ]) {
      expect(count(sources.get(file) ?? '', "redirect: 'manual'"), file).toBe(1);
    }
  });
});
