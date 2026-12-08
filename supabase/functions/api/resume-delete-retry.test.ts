import { ApiErrorBodySchema, err, ok, ResumeDeleteResponseSchema } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import { createRouter } from './router.ts';
import { makeTestResumeStore, makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const USER = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: USER, is_anonymous: false };
const PATH = `${USER}/resume/orig.pdf`;

type World = {
  row: string | null;
  readonly objects: Set<string>;
  readonly removeCalls: string[];
  deleteRowCalls: number;
};

/** 有狀態的假世界：removeFile／deleteRow 先依設定失敗幾次，之後才真的動 state。 */
function world(fail: { readonly file?: number; readonly row?: number }) {
  const state: World = { row: PATH, objects: new Set([PATH]), removeCalls: [], deleteRowCalls: 0 };
  let fileFails = fail.file ?? 0;
  let rowFails = fail.row ?? 0;
  const store = makeTestResumeStore({
    readStoragePath: () => Promise.resolve(ok(state.row)),
    retireQuestions: () => Promise.resolve(ok(null)),
    removeFile: (path) => {
      state.removeCalls.push(path);
      if (fileFails > 0) {
        fileFails -= 1;
        return Promise.resolve(err({ kind: 'storage_failed', op: 'delete', message: 'storage delete failed' }));
      }
      state.objects.delete(path);
      return Promise.resolve(ok(null));
    },
    deleteRow: () => {
      state.deleteRowCalls += 1;
      if (rowFails > 0) {
        rowFails -= 1;
        return Promise.resolve(err({ kind: 'db_failed', message: 'delete resume failed' }));
      }
      state.row = null;
      return Promise.resolve(ok(null));
    },
  });
  const router = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(makeTestRouteDeps({ resumeStore: () => store })),
    }),
  );
  const del = () =>
    router(new Request('http://x/api/resume', { method: 'DELETE', headers: { Authorization: 'Bearer a.b.c' } }));
  return { state, del };
}

describe('DELETE /resume retry', () => {
  it('(AC-T36-17) (TC-22) 刪檔失敗後重試：502 → 200，同一路徑刪兩次，最後物件不在、列是 null（QA-49 D-1）', async () => {
    const { state, del } = world({ file: 1 });
    const first = await del();
    expect(first.status).toBe(502);
    const e = ApiErrorBodySchema.parse(await first.json()).error;
    expect(e.kind).toBe('storage_failed');
    expect(e.retryable).toBe(true);
    expect(state.row).toBe(PATH);
    expect(state.deleteRowCalls).toBe(0);

    const second = await del();
    expect(second.status).toBe(200);
    expect(ResumeDeleteResponseSchema.parse(await second.json())).toEqual({ deleted: true });
    expect(state.removeCalls).toEqual([PATH, PATH]);
    expect(state.objects.has(PATH)).toBe(false);
    expect(state.row).toBeNull();
  });

  it('(AC-T36-20) (TC-26) 回歸：刪成功後再刪 → 404 not_found，removeFile 與 deleteRow 都不再被呼叫', async () => {
    const { state, del } = world({});
    expect((await del()).status).toBe(200);
    const again = await del();
    expect(again.status).toBe(404);
    expect(ApiErrorBodySchema.parse(await again.json()).error.kind).toBe('not_found');
    expect(state.removeCalls).toEqual([PATH]);
    expect(state.deleteRowCalls).toBe(1);
  });

  it('(AC-T36-18) (TC-23) 刪列失敗後重試：500 db_failed → 200，原檔已不在時刪檔仍視為成功', async () => {
    const { state, del } = world({ row: 1 });
    const first = await del();
    expect(first.status).toBe(500);
    const e = ApiErrorBodySchema.parse(await first.json()).error;
    expect(e.kind).toBe('db_failed');
    expect(e.retryable).toBe(true);
    expect(state.objects.has(PATH)).toBe(false);
    expect(state.row).toBe(PATH);

    const second = await del();
    expect(second.status).toBe(200);
    expect(ResumeDeleteResponseSchema.parse(await second.json())).toEqual({ deleted: true });
    expect(state.removeCalls).toEqual([PATH, PATH]);
    expect(state.deleteRowCalls).toBe(2);
    expect(state.row).toBeNull();
  });
});
