// QA lock for D-1 (TechLead point ①): DELETE /resume retry after a failed step (ARCH v1.29 §4.9 point 4, AC-T36-5/17/18).
// Stateful fake store: one resume row (path), active questions, one Storage object.
import { ApiErrorBodySchema, err, ok, type AppError } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import { createRouter } from './router.ts';
import { makeTestResumeStore, makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const USER = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: USER, is_anonymous: false };
const PATH = `${USER}/resume/orig.pdf`;
const headers = { Authorization: 'Bearer a.b.c' };
const storageDown: AppError = { kind: 'storage_failed', op: 'delete', message: 'storage delete failed' };

function world(failRemoveTimes: number, failDeleteRowTimes = 0) {
  const state = { row: PATH as string | null, activeQuestions: 15, objects: new Set([PATH]) };
  let removeFails = failRemoveTimes;
  let rowFails = failDeleteRowTimes;
  const store = makeTestResumeStore({
    readStoragePath: () => Promise.resolve(ok(state.row)),
    retireQuestions: () => {
      state.activeQuestions = 0;
      return Promise.resolve(ok(null));
    },
    deleteRow: () => {
      if (rowFails > 0) {
        rowFails -= 1;
        return Promise.resolve(err({ kind: 'db_failed', message: 'delete resume failed' }));
      }
      state.row = null;
      return Promise.resolve(ok(null));
    },
    removeFile: (p) => {
      if (removeFails > 0) {
        removeFails -= 1;
        return Promise.resolve(err(storageDown));
      }
      state.objects.delete(p);
      return Promise.resolve(ok(null));
    },
  });
  const router = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(makeTestRouteDeps({ resumeStore: () => store })),
    }),
  );
  const del = () => router(new Request('http://x/api/resume', { method: 'DELETE', headers }));
  return { state, del };
}

describe('QA-T36-R1 DELETE /resume retry after a failure (AC-T36-5, AC-12, ARCH §4.9 point 4)', () => {
  it('(QA-T36-R1a) deleting the row fails once after the file is gone: 500, then the retry completes', async () => {
    const w = world(0, 1);
    expect((await w.del()).status).toBe(500);
    expect(w.state.objects.has(PATH)).toBe(false);
    expect(w.state.row).toBe(PATH);
    const second = await w.del();
    expect(second.status).toBe(200);
    expect(w.state.objects.has(PATH)).toBe(false);
    expect(w.state.row).toBeNull();
  });

  it('(QA-T36-R1b) step 3 fails once: the retry the 502 invites must still remove the original file', async () => {
    const w = world(1);
    const first = await w.del();
    expect(first.status).toBe(502);
    expect(ApiErrorBodySchema.parse(await first.json()).error.retryable).toBe(true);
    expect(w.state.row).toBe(PATH); // ARCH v1.29 §4.9 point 4: the row stays so the retry can read the path again
    expect(w.state.objects.has(PATH)).toBe(true);
    const second = await w.del();
    // Expected per AC-T36-5「可重試」/ ARCH「回錯誤讓使用者重試」/ PRD AC-12「原檔…從雲端刪除」:
    expect({ status: second.status, originalStillInStorage: w.state.objects.has(PATH), row: w.state.row }).toEqual({ status: 200, originalStillInStorage: false, row: null });
  });
});
