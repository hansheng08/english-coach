import { describe, expect, it } from 'vitest';
import t014 from '../docs/qa/mutants/T-014.json?raw';
import t015 from '../docs/qa/mutants/T-015.json?raw';
import t017 from '../docs/qa/mutants/T-017.json?raw';
import paidSource from '../supabase/functions/_shared/config/paid.ts?raw';

// vite 的 import.meta.glob（不安裝 vite 型別；只宣告用到的簽名）。
declare global {
  interface ImportMeta {
    glob(pattern: string | readonly string[], options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

const rawSources = import.meta.glob(
  ['../supabase/functions/_shared/{config,providers}/**/*.ts', '../packages/contracts/src/**/*.ts'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
);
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

/** main 上 T-014 突變檔的四筆舊 before；只有這些字串本身可以是 0 次，其餘一律要剛好 1 次。 */
const LEGACY_BEFORE: Readonly<Record<string, string>> = {
  'T-014:M3': "'gemini-paid': 'paid',",
  'T-014:M12': "stt: { provider: 'groq', model: 'whisper-large-v3-turbo' },",
  'T-014:M13': '  paid_consent_at: null,\n  monthly_paid_cap_ntd: null,\n};',
  'T-014:M14': 'value === undefined || value.length === 0',
};

function hitsAcceptable(task: string, id: string, before: string, actual: number): boolean {
  if (actual === 1) return true;
  if (actual !== 0) return false;
  return LEGACY_BEFORE[`${task}:${id}`] === before;
}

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
        const actual = source === undefined ? -1 : count(source, m.before);
        if (!hitsAcceptable(task, m.id, m.before, actual)) mismatches.push(`${task}:${m.id} got ${String(actual)}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('(AC-T17-17) (TC-27) 舊字串確實過期：四個鍵、在 supabase/functions 來源檔都是 0 次', () => {
    expect(Object.keys(LEGACY_BEFORE).sort()).toEqual(['T-014:M12', 'T-014:M13', 'T-014:M14', 'T-014:M3']);
    // M3 舊字串現存於 packages/contracts、M14 舊字串現存於 provider-keys.ts（別的行），所以只檢查各筆原本的目標檔。
    const registry = 'supabase/functions/_shared/providers/registry.ts';
    const paid = 'supabase/functions/_shared/config/paid.ts';
    const originalTarget: Readonly<Record<string, string>> = {
      'T-014:M3': registry,
      'T-014:M12': registry,
      'T-014:M13': registry,
      'T-014:M14': paid,
    };
    for (const [key, before] of Object.entries(LEGACY_BEFORE)) {
      const file = originalTarget[key] ?? '';
      expect(count(sources.get(file) ?? before, before), `${key} in ${file}`).toBe(0);
    }
  });

  it('(AC-T17-18) (TC-28) 來源樹含 contracts 與原有的 config／providers，鍵不以 ../ 開頭', () => {
    const keys = [...sources.keys()];
    for (const k of [
      'packages/contracts/src/providers.ts',
      'packages/contracts/src/settings.ts',
      'supabase/functions/_shared/providers/registry.ts',
      'supabase/functions/_shared/config/paid.ts',
    ]) {
      expect(keys, k).toContain(k);
    }
    expect(keys.filter((k) => k.startsWith('../'))).toEqual([]);
  });

  it('(AC-T17-19) (TC-29) hitsAcceptable 不變鬆', () => {
    const oldM3 = "'gemini-paid': 'paid',";
    const newM3 = "'gemini-paid': 'paid2',";
    expect(hitsAcceptable('T-014', 'M3', oldM3, 0)).toBe(true);
    expect(hitsAcceptable('T-014', 'M3', newM3, 1)).toBe(true);
    expect(hitsAcceptable('T-014', 'M3', newM3, 0)).toBe(false);
    expect(hitsAcceptable('T-014', 'M3', oldM3, 1)).toBe(true);
    expect(hitsAcceptable('T-014', 'M3', oldM3, 2)).toBe(false);
    expect(hitsAcceptable('T-015', 'M1', oldM3, 0)).toBe(false);
    expect(hitsAcceptable('T-014', 'M5', 'anything', 0)).toBe(false);
    expect(hitsAcceptable('T-014', 'M3', oldM3, -1)).toBe(false);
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
