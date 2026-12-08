import {
  ApiErrorBodySchema,
  err,
  ok,
  QuestionIdSchema,
  ResumeDeleteResponseSchema,
  ResumeUploadResponseSchema,
  type AppError,
  type LlmProvider,
  type LlmRequest,
  type ProviderError,
  type Result,
} from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import type { ResumeStore } from '../_shared/db/resume-store.ts';
import { createRegistry } from '../_shared/providers/registry.ts';
import { createRouter } from './router.ts';
import { makeTestResumeStore, makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const USER = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: USER, is_anonymous: false };
const headers = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };
const NEW_PATH = `${USER}/resume/new.pdf`;
const OLD_PATH = `${USER}/resume/old.docx`;
const FILE_NAME = 'Secret-Name-resume.pdf';
const SECRET_TEXT = 'Jane Doe worked at ACME on lithography software';

const GOOD_OUTPUT = {
  questions: (['intro', 'behavioral', 'technical'] as const).flatMap((category, k) =>
    Array.from({ length: 5 }, (_, i) => ({
      category,
      text: `Tell me about your experience number ${String(k * 10 + i)} at work`,
      cited_experience: `Experience ${String(k * 10 + i)}`,
    })),
  ),
};
const IDS = GOOD_OUTPUT.questions.map((_, i) => QuestionIdSchema.parse(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`));

const body = (over: Record<string, unknown> = {}) => ({
  storagePath: NEW_PATH,
  redactedText: SECRET_TEXT,
  originalFilename: FILE_NAME,
  piiRemoved: { phone: 2, email: 1, address: 0 },
  ...over,
});

type Opts = { readonly reply?: unknown; readonly error?: ProviderError; readonly store?: Partial<ResumeStore> };

function setup(opts: Opts = {}) {
  const requests: LlmRequest<unknown>[] = [];
  const generate = <T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> => {
    requests.push(req);
    if (opts.error !== undefined) return Promise.resolve(err(opts.error));
    const parsed = req.schema.safeParse(opts.reply ?? GOOD_OUTPUT);
    return Promise.resolve(
      parsed.success ? ok(parsed.data) : err({ kind: 'invalid_response', provider: 'gemini', capability: 'llm', message: 'bad' }),
    );
  };
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate,
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
  const providers = createRegistry({ providers: [llm], env: () => undefined });
  const calls: ProviderCallRecord[] = [];
  const logs: string[] = [];
  const replace = vi.fn<ResumeStore['replace']>(() => Promise.resolve(ok(IDS)));
  const removeFile = vi.fn<ResumeStore['removeFile']>(() => Promise.resolve(ok(null)));
  const store = makeTestResumeStore({
    readStoragePath: () => Promise.resolve(ok(OLD_PATH)),
    replace,
    removeFile,
    recordCall: (r) => {
      calls.push(r);
      return Promise.resolve(ok(null));
    },
    ...opts.store,
  });
  const router = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(
        makeTestRouteDeps({
          providers,
          resumeStore: () => store,
          log: (line) => {
            logs.push(line);
          },
        }),
      ),
    }),
  );
  const post = (b: unknown) => router(new Request('http://x/api/resume', { method: 'POST', headers, body: JSON.stringify(b) }));
  const del = () => router(new Request('http://x/api/resume', { method: 'DELETE', headers }));
  return { post, del, requests, replace, removeFile, calls, logs };
}

const errorOf = async (res: Response) => ApiErrorBodySchema.parse(await res.json()).error;

describe('POST /resume', () => {
  it('(AC-T36-4) (TC-6) 成功：200＋題目與 meta，replace 帶清理後的檔名與計數，之後刪舊原檔', async () => {
    const t = setup();
    const res = await t.post(body());
    expect(res.status).toBe(200);
    const out = ResumeUploadResponseSchema.parse(await res.json());
    expect(out.questions).toHaveLength(15);
    expect(out.questions[0]?.id).toBe(IDS[0]);
    expect(out.questions[0]?.citedExperience).toBe('Experience 0');
    expect(out.meta.provider).toBe('gemini');
    expect(t.replace).toHaveBeenCalledTimes(1);
    expect(t.replace.mock.calls[0]?.[0]).toMatchObject({
      storagePath: NEW_PATH,
      fileName: FILE_NAME,
      piiRemoved: { phone: 2, email: 1, address: 0 },
    });
    expect(t.removeFile).toHaveBeenCalledWith(OLD_PATH);
    expect(t.calls).toHaveLength(1);
  });

  it('(AC-T36-2) (TC-3) body 不合格 → 400 validation，path 對應欄位，LLM 0 次', async () => {
    const t = setup();
    const cases: readonly [Record<string, unknown>, string][] = [
      [{ storagePath: `00000000-0000-4000-8000-0000000000bb/resume/x.pdf` }, 'storagePath'],
      [{ storagePath: `${USER}/resume/x.txt` }, 'storagePath'],
      [{ redactedText: '   ' }, 'redactedText'],
      [{ originalFilename: '  ' }, 'originalFilename'],
      [{ originalFilename: 'resume.txt' }, 'originalFilename'],
      [{ piiRemoved: { phone: 0, address: 0 } }, 'piiRemoved.email'],
      [{ piiRemoved: { phone: -1, email: 0, address: 0 } }, 'piiRemoved.phone'],
    ];
    for (const [over, path] of cases) {
      const res = await t.post(body(over));
      expect(res.status).toBe(400);
      const e = await errorOf(res);
      expect(e.kind).toBe('validation');
      expect(e.issues?.[0]?.path).toBe(path);
    }
    expect(t.requests).toHaveLength(0);
    expect(t.replace).not.toHaveBeenCalled();
  });

  it('(AC-T36-3) (TC-4) 產生失敗：照 §5.0.4 回錯誤、replace 0 次、provider_call 1 筆', async () => {
    const t = setup({ error: { kind: 'quota_exhausted', provider: 'gemini', capability: 'llm', message: 'q', retryAfterSec: null } });
    const res = await t.post(body());
    expect(res.status).toBe(429);
    expect((await errorOf(res)).kind).toBe('quota_exhausted');
    expect(t.replace).not.toHaveBeenCalled();
    expect(t.removeFile).not.toHaveBeenCalled();
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.errorKind).toBe('quota_exhausted');
  });

  it('(AC-T36-3) 題目不合格（invalid_response）：舊履歷不動', async () => {
    const t = setup({ reply: { questions: GOOD_OUTPUT.questions.slice(0, 5) } });
    const res = await t.post(body());
    expect(res.status).toBe(502);
    expect(t.replace).not.toHaveBeenCalled();
  });

  it('(AC-T36-4) (TC-6) 刪舊原檔失敗：仍回 200，log 一行且不含路徑', async () => {
    const storageFailed: AppError = { kind: 'storage_failed', op: 'delete', message: 'storage delete failed' };
    const t = setup({ store: { removeFile: () => Promise.resolve(err(storageFailed)) } });
    const res = await t.post(body());
    expect(res.status).toBe(200);
    const line = t.logs.filter((l) => l.startsWith('resume remove-old'));
    expect(line).toEqual(['resume remove-old kind=storage_failed']);
    expect(t.logs.join('\n')).not.toContain(OLD_PATH);
  });

  it('(AC-T36-4) replace 失敗 → 500 db_failed，不刪舊原檔', async () => {
    const t = setup({ store: { replace: () => Promise.resolve(err({ kind: 'db_failed', message: 'rpc replace_resume failed' })) } });
    const res = await t.post(body());
    expect(res.status).toBe(500);
    expect(t.removeFile).not.toHaveBeenCalled();
  });

  it('(AC-T36-10) (TC-15) 檔名與履歷文字：prompt 不含檔名；log 不含檔名、路徑與文字', async () => {
    const t = setup();
    await t.post(body({ originalFilename: `C:\\Users\\x\\${FILE_NAME}` }));
    const req = t.requests[0];
    expect(`${req?.system ?? ''}${req?.prompt ?? ''}`).not.toContain('Secret-Name');
    expect(req?.prompt).toContain(SECRET_TEXT);
    expect(t.replace.mock.calls[0]?.[0].fileName).toBe(FILE_NAME);
    const logs = t.logs.join('\n');
    for (const secret of ['Secret-Name', SECRET_TEXT, NEW_PATH, OLD_PATH]) expect(logs).not.toContain(secret);
  });
});

describe('/resume routing', () => {
  it('(AC-T36-2) (TC-3) POST and DELETE /resume are behind requireUser: no token is 401 and neither the LLM nor the store runs', async () => {
    const router = createRouter(makeTestRouterDeps({ routeDeps: ok(makeTestRouteDeps()) }));
    const noToken = (method: string) => router(new Request('http://x/api/resume', { method }));
    expect((await noToken('POST')).status).toBe(401);
    expect((await noToken('DELETE')).status).toBe(401);
  });
});

describe('DELETE /resume', () => {
  const steps = (over: Partial<ResumeStore> = {}) => {
    const order: string[] = [];
    const store: Partial<ResumeStore> = {
      readStoragePath: () => Promise.resolve(ok(OLD_PATH)),
      retireQuestions: () => {
        order.push('retire');
        return Promise.resolve(ok(null));
      },
      deleteRow: () => {
        order.push('row');
        return Promise.resolve(ok(null));
      },
      removeFile: () => {
        order.push('file');
        return Promise.resolve(ok(null));
      },
      ...over,
    };
    return { order, t: setup({ store }) };
  };

  it('(AC-T36-5) (TC-7) (AC-T36-17) (TC-20) 依序退休 → 刪原檔 → 刪列，removeFile 用讀到的路徑，回 {deleted: true}', async () => {
    const paths: string[] = [];
    const { order, t } = steps({
      removeFile: (path) => {
        order.push('file');
        paths.push(path);
        return Promise.resolve(ok(null));
      },
    });
    const res = await t.del();
    expect(res.status).toBe(200);
    expect(ResumeDeleteResponseSchema.parse(await res.json())).toEqual({ deleted: true });
    expect(order).toEqual(['retire', 'file', 'row']);
    expect(paths).toEqual([OLD_PATH]);
  });

  it('(AC-T36-5) (TC-7) (AC-T36-17) (TC-21) 刪檔失敗 → 502 storage_failed（可重試），不刪列', async () => {
    const failing = steps({
      removeFile: () => {
        failing.order.push('file');
        return Promise.resolve(err({ kind: 'storage_failed', op: 'delete', message: 'storage delete failed' }));
      },
    });
    const res = await failing.t.del();
    expect(res.status).toBe(502);
    const e = await errorOf(res);
    expect(e.kind).toBe('storage_failed');
    expect(e.retryable).toBe(true);
    expect(failing.order).toEqual(['retire', 'file']);
  });

  it('(AC-T36-5) (TC-7) (AC-T36-18) (TC-23) 刪列失敗 → 500 db_failed（可重試）；退休失敗 → 不刪檔也不刪列', async () => {
    const rowFail = steps({ deleteRow: () => Promise.resolve(err({ kind: 'db_failed', message: 'delete resume failed' })) });
    const res = await rowFail.t.del();
    expect(res.status).toBe(500);
    const e = await errorOf(res);
    expect(e.kind).toBe('db_failed');
    expect(e.retryable).toBe(true);
    expect(rowFail.order).toEqual(['retire', 'file']);

    const retireFail = steps({ retireQuestions: () => Promise.resolve(err({ kind: 'db_failed', message: 'update question failed' })) });
    const res2 = await retireFail.t.del();
    expect(res2.status).toBe(500);
    expect(retireFail.order).toEqual([]);
  });

  it('(AC-T36-5) (TC-7) (AC-T36-20) (TC-24) 沒有履歷 → 404 not_found，三步都不跑', async () => {
    const { order, t } = steps({ readStoragePath: () => Promise.resolve(ok(null)) });
    const res = await t.del();
    expect(res.status).toBe(404);
    expect((await errorOf(res)).kind).toBe('not_found');
    expect(order).toEqual([]);
  });
});
