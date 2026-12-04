import { transpileModule, ModuleKind, ScriptTarget } from 'typescript';
import { describe, expect, it } from 'vitest';
import paidSource from '../supabase/functions/_shared/config/paid.ts?raw';

// QA probe for T-017b AC-T17-14（GEMINI_PAID_API_KEY）。loadGeminiPaidKey 的回傳值沒有對外觀察點（ADR-008 #6：只有
// registry.ts 能 import paid.ts，而 registry 只檢查金鑰、不傳出），tooling/paid-config-import.test.ts 也要求 importers 只有 registry。
// 所以這裡不 import 它：把 paid.ts 的原始碼轉成 JS，把唯一的值 import（err、ok）換成同形狀的替身，再實際執行。假金鑰是低熵的假字串。
const SECRET = 'k-qa-secret-qa-secret-qa-secret';

type Loaded = { readonly ok: boolean; readonly value?: unknown; readonly error?: { readonly message?: unknown; readonly provider?: unknown } };
type Loader = (get: (name: string) => string | undefined) => Loaded;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isLoader = (v: unknown): v is Loader => typeof v === 'function';
const WRAPS: ReadonlyArray<readonly [string, string]> = [['', ''], [' ', ''], ['\n', ''], ['', '\r\n'], ['\t', '\t'], ['  \r\n\t ', ' \n ']];

async function loadLoader(): Promise<Loader> {
  const js = transpileModule(paidSource, { compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022 } }).outputText;
  const stubbed = js.replace(
    /import\s*\{[^}]*\}\s*from\s*'@english-coach\/contracts';?/,
    'const err = (error) => ({ ok: false, error });\nconst ok = (value) => ({ ok: true, value });',
  );
  expect(stubbed).not.toContain('@english-coach/contracts');
  expect(stubbed).not.toMatch(/^import\s/m);
  const mod: unknown = await import(/* @vite-ignore */ `data:text/javascript;charset=utf-8,${encodeURIComponent(stubbed)}`);
  const fn: unknown = isRecord(mod) ? mod['loadGeminiPaidKey'] : undefined;
  if (!isLoader(fn)) throw new Error('loadGeminiPaidKey is not exported');
  return fn;
}

describe('T-017b QA loadGeminiPaidKey (executed from source)', () => {
  it('(AC-T17-14) (QA-17) returns the trimmed key for every kind of surrounding whitespace, keeps inner whitespace, reads only GEMINI_PAID_API_KEY', async () => {
    const load = await loadLoader();
    const read: string[] = [];
    for (const [head, tail] of WRAPS) {
      const r = load((n) => {
        read.push(n);
        return `${head}${SECRET}${tail}`;
      });
      expect(r).toEqual({ ok: true, value: SECRET });
    }
    expect(load(() => ' k-qa a b \n')).toEqual({ ok: true, value: 'k-qa a b' });
    expect(new Set(read)).toEqual(new Set(['GEMINI_PAID_API_KEY']));
  });

  it('(AC-T17-14) (QA-18) missing / blank is still not_configured for gemini-paid, naming the variable and never a value', async () => {
    const load = await loadLoader();
    for (const blank of [undefined, '', ' ', '\n', ' \t\r\n ']) {
      const r = load(() => blank);
      expect(r.ok).toBe(false);
      expect(r.error).toMatchObject({ kind: 'not_configured', provider: 'gemini-paid', capability: 'llm', message: 'missing env GEMINI_PAID_API_KEY' });
    }
  });
});
