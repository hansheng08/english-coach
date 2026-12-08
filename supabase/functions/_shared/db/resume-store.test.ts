import { StoragePathSchema, UserIdSchema } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { resumeStoreFrom } from './resume-store.ts';
import { makeTestResumeDbClient } from './test/fakes.ts';

const USER = UserIdSchema.parse('00000000-0000-4000-8000-0000000000aa');
const ID1 = '00000000-0000-4000-8000-000000000001';
const ID2 = '00000000-0000-4000-8000-000000000002';
const PATH = StoragePathSchema.parse(`${USER}/resume/abc.pdf`);
const input = {
  storagePath: PATH,
  fileName: 'resume.pdf',
  piiRemoved: { phone: 1, email: 0, address: 0 },
  redactedText: 'text',
  questions: [
    { category: 'intro' as const, text: 'Tell me about yourself please now', cited_experience: 'a' },
    { category: 'technical' as const, text: 'Explain your best system design work', cited_experience: 'b' },
  ],
};

describe('resumeStoreFrom', () => {
  it('(AC-T36-4) (TC-5) replace 呼叫 replace_resume 並回新題 id；數量不符 → db_failed', async () => {
    const calls: { fn: string; args: Readonly<Record<string, unknown>> }[] = [];
    const store = resumeStoreFrom(
      makeTestResumeDbClient({
        rpc: (fn, args) => {
          calls.push({ fn, args });
          return Promise.resolve({ data: [ID1, ID2], error: null });
        },
      }),
      USER,
    );
    const r = await store.replace(input);
    expect(r.ok && r.value).toEqual([ID1, ID2]);
    expect(calls[0]?.fn).toBe('replace_resume');
    expect(calls[0]?.args).toMatchObject({ p_file_name: 'resume.pdf', p_pii_removed: { phone: 1, email: 0, address: 0 } });

    const short = resumeStoreFrom(makeTestResumeDbClient({ rpc: () => Promise.resolve({ data: [ID1], error: null }) }), USER);
    const bad = await short.replace(input);
    expect(!bad.ok && bad.error.kind).toBe('db_failed');
  });

  it('(AC-T36-4) rpc 錯誤 → db_failed，訊息不含資料', async () => {
    const store = resumeStoreFrom(
      makeTestResumeDbClient({ rpc: () => Promise.resolve({ data: null, error: { code: '23514', message: 'Fail redacted text' } }) }),
      USER,
    );
    const r = await store.replace(input);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.kind).toBe('db_failed');
      expect(r.error.message).not.toContain('redacted');
    }
  });

  it('(AC-T36-5) (TC-7) readStoragePath：有列、沒有列、壞列', async () => {
    const make = (data: unknown) =>
      resumeStoreFrom(makeTestResumeDbClient({ selectPath: () => Promise.resolve({ data, error: null }) }), USER);
    const found = await make({ storage_path: PATH }).readStoragePath();
    expect(found.ok && found.value).toBe(PATH);
    const none = await make(null).readStoragePath();
    expect(none.ok && none.value).toBeNull();
    const bad = await make({ nope: 1 }).readStoragePath();
    expect(!bad.ok && bad.error.kind).toBe('internal');
  });

  it('(AC-T36-5) (TC-7) 三步各自回 Result；刪原檔失敗 → storage_failed（op delete）', async () => {
    const ok1 = resumeStoreFrom(
      makeTestResumeDbClient({
        retire: () => Promise.resolve({ data: null, error: null }),
        deleteRow: () => Promise.resolve({ data: null, error: null }),
        removeFile: () => Promise.resolve({ error: null }),
      }),
      USER,
    );
    expect((await ok1.retireQuestions()).ok).toBe(true);
    expect((await ok1.deleteRow()).ok).toBe(true);
    expect((await ok1.removeFile(PATH)).ok).toBe(true);

    const failing = resumeStoreFrom(
      makeTestResumeDbClient({
        deleteRow: () => Promise.resolve({ data: null, error: { code: '23514', message: 'x' } }),
        removeFile: () => Promise.resolve({ error: { message: `could not delete ${PATH}` } }),
      }),
      USER,
    );
    const row = await failing.deleteRow();
    expect(!row.ok && row.error.kind).toBe('db_failed');
    const file = await failing.removeFile(PATH);
    expect(file.ok).toBe(false);
    if (!file.ok) {
      expect(file.error).toEqual({ kind: 'storage_failed', op: 'delete', message: 'storage delete failed' });
    }
  });

  it('(AC-T36-19) (TC-25) removeFile：物件已不存在視為成功；其他錯誤與例外 → storage_failed，訊息不含路徑與原始訊息', async () => {
    const withRemove = (removeFile: () => PromiseLike<{ readonly error: { readonly message: string; readonly statusCode?: string } | null }>) =>
      resumeStoreFrom(makeTestResumeDbClient({ removeFile }), USER);

    expect((await withRemove(() => Promise.resolve({ error: null })).removeFile(PATH)).ok).toBe(true);
    expect((await withRemove(() => Promise.resolve({ error: { message: 'Object not found', statusCode: '404' } })).removeFile(PATH)).ok).toBe(true);
    expect((await withRemove(() => Promise.resolve({ error: { message: 'Not Found' } })).removeFile(PATH)).ok).toBe(true);

    const failed = [
      await withRemove(() => Promise.resolve({ error: { message: `boom ${PATH}`, statusCode: '500' } })).removeFile(PATH),
      await withRemove(() => Promise.reject(new Error(`boom ${PATH}`))).removeFile(PATH),
    ];
    for (const r of failed) {
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error).toEqual({ kind: 'storage_failed', op: 'delete', message: 'storage delete failed' });
        expect(JSON.stringify(r.error)).not.toContain('boom');
        expect(JSON.stringify(r.error)).not.toContain(PATH);
      }
    }
  });

  it('(AC-T36-3) recordCall 寫 provider_call，不含文字與路徑', async () => {
    const rows: Readonly<Record<string, unknown>>[] = [];
    const store = resumeStoreFrom(
      makeTestResumeDbClient({
        db: {
          from: () => ({
            insert: (row) => {
              rows.push(row);
              return Promise.resolve({ data: null, error: null });
            },
          }),
        },
      }),
      USER,
    );
    const r = await store.recordCall({ capability: 'llm', provider: 'gemini', model: 'gemini-3.5-flash-lite', tier: 'free', errorKind: null, latencyMs: 12 });
    expect(r.ok).toBe(true);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).not.toContain('resume/');
  });
});
