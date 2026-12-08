import { describe, expect, it } from 'vitest';
import selfSource from './secret-client-scope.test.ts?raw';

// vite 的 import.meta.glob（不安裝 vite 型別；只宣告用到的簽名）。
declare global {
  interface ImportMeta {
    glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
}

// ARCHITECTURE §4.12.5 第 1 點、CLAUDE.md §5 第 14、15 條：用 secret 金鑰的檔案只有固定幾個。
const FUNCTIONS = 'supabase/functions/';
const MAY_APPEAR_IN = [
  '_shared/db/service-db.ts',
  'purge-audio/index.ts',
  'daily-prep/index.ts',
] as const;
const MAY_IMPORT_SERVICE_DB = ['purge-audio/index.ts', 'daily-prep/index.ts'] as const;
const NEVER_IMPORT_SERVICE_DB = ['purge-audio/handler.ts', '_shared/db/audio-purge.ts'] as const;

const isProduction = (rel: string): boolean => !/(^|\/)test\/|\.test\.tsx?$|\.test-d\.ts$/.test(rel);

/** files：相對 supabase/functions/ 的路徑 → 檔案內容。回傳每個違規的說明（含檔名）。 */
function checkScope(files: Readonly<Record<string, string>>): string[] {
  const problems: string[] = [];
  for (const [rel, src] of Object.entries(files)) {
    if (!isProduction(rel)) continue;
    const appears = /\bcreateServiceClient\b/.test(src);
    const importsServiceDb = /from\s+['"][^'"]*service-db\.ts['"]/.test(src);
    if (appears && !(MAY_APPEAR_IN as readonly string[]).includes(rel)) {
      problems.push(`${rel}: createServiceClient is not allowed here`);
    }
    if (importsServiceDb && !(MAY_IMPORT_SERVICE_DB as readonly string[]).includes(rel)) {
      problems.push(`${rel}: must not import service-db.ts`);
    }
    if ((NEVER_IMPORT_SERVICE_DB as readonly string[]).includes(rel) && (appears || importsServiceDb)) {
      problems.push(`${rel}: purge-audio creates the secret client only in index.ts`);
    }
  }
  return problems;
}

const raw = import.meta.glob('../supabase/functions/**/*.ts', { query: '?raw', import: 'default', eager: true });
const repoFiles: Record<string, string> = {};
for (const [path, content] of Object.entries(raw)) {
  const rel = path.slice(path.indexOf(FUNCTIONS) + FUNCTIONS.length);
  if (typeof content === 'string') repoFiles[rel] = content;
}

describe('secret client scope (T-046)', () => {
  it('(AC-T46-12) (TC-24) createServiceClient appears only in the allowed files; handler.ts and audio-purge.ts stay clear of service-db.ts', () => {
    expect(Object.keys(repoFiles)).toContain('purge-audio/index.ts');
    expect(checkScope(repoFiles)).toEqual([]);
    expect(repoFiles['purge-audio/index.ts']).toContain('createServiceClient');
    expect(repoFiles['purge-audio/handler.ts']).not.toMatch(/service-db/);
    expect(repoFiles['_shared/db/audio-purge.ts']).not.toMatch(/service-db/);
  });

  it('(AC-T46-12) (TC-25) the check names an extra file or a forbidden import', () => {
    expect(checkScope({ 'api/routes/x.ts': 'const c = createServiceClient(env);' })).toEqual([
      expect.stringContaining('api/routes/x.ts'),
    ]);
    expect(
      checkScope({ 'purge-audio/handler.ts': "import { createServiceClient } from '../_shared/db/service-db.ts';" }).join('\n'),
    ).toContain('purge-audio/handler.ts');
    expect(
      checkScope({ '_shared/db/audio-purge.ts': "import type { X } from './service-db.ts';" }).join('\n'),
    ).toContain('_shared/db/audio-purge.ts');
    expect(checkScope({ 'api/routes/x.test.ts': 'createServiceClient()' })).toEqual([]);
    expect(checkScope({ 'daily-prep/index.ts': 'createServiceClient()' })).toEqual([]);
  });
});

// ARCHITECTURE v1.19 §4.12.5 第 1 點：正式程式裡出現 secretKey 的檔案只有這四個。
const SECRET_KEY_FILES = [
  '_shared/config/env.ts',
  '_shared/db/auth.ts',
  '_shared/db/service-db.ts',
  '_shared/db/paid-consent.ts',
] as const;

function checkSecretKey(files: Readonly<Record<string, string>>): string[] {
  const problems: string[] = [];
  for (const [rel, src] of Object.entries(files)) {
    if (!isProduction(rel)) continue;
    if (/\bsecretKey\b/.test(src) && !(SECRET_KEY_FILES as readonly string[]).includes(rel)) {
      problems.push(`${rel}: secretKey is not allowed here`);
    }
  }
  return problems;
}

const listOf = (name: string): string => new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(selfSource)?.[1] ?? '';

describe('T-020-fix2 secret client scope', () => {
  it('(AC-T20-23) (TC-32) secretKey appears only in the four allowed production files', () => {
    const withKey = Object.entries(repoFiles)
      .filter(([rel, src]) => isProduction(rel) && /\bsecretKey\b/.test(src))
      .map(([rel]) => rel)
      .sort();
    expect(withKey).toEqual([...SECRET_KEY_FILES].sort());
    expect(checkSecretKey(repoFiles)).toEqual([]);
  });

  it('(AC-T20-23) (TC-33) the secretKey check names an extra file and skips allowed files and tests', () => {
    expect(checkSecretKey({ 'api/routes/x.ts': 'env.secretKey' })).toEqual([expect.stringContaining('api/routes/x.ts')]);
    for (const rel of SECRET_KEY_FILES) expect(checkSecretKey({ [rel]: 'env.secretKey' })).toEqual([]);
    expect(checkSecretKey({ 'api/routes/x.test.ts': 'env.secretKey' })).toEqual([]);
  });

  it('(AC-T20-23) (TC-35) paid-consent.ts may neither use createServiceClient nor import service-db.ts', () => {
    expect(listOf('MAY_APPEAR_IN')).toContain('daily-prep/index.ts');
    expect(listOf('MAY_APPEAR_IN')).not.toContain('paid-consent.ts');
    expect(listOf('MAY_IMPORT_SERVICE_DB')).toContain('purge-audio/index.ts');
    expect(listOf('MAY_IMPORT_SERVICE_DB')).not.toContain('paid-consent.ts');
    expect(checkScope({ '_shared/db/paid-consent.ts': 'createServiceClient(env)' }).join('\n')).toContain('_shared/db/paid-consent.ts');
    expect(checkScope({ '_shared/db/paid-consent.ts': "import { x } from './service-db.ts';" }).join('\n')).toContain(
      '_shared/db/paid-consent.ts',
    );
  });
});
