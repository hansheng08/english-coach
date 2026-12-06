// QA adversarial probes for T-036 routes (expected results from T-036 AC-T36-3/4/5, ARCH §4.9 point 4, §4.15.6 only).
import { err, NtdSchema, ok, QuestionIdSchema, type LlmProvider, type LlmRequest, type ProviderError, type Result } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { ResumeStore } from '../_shared/db/resume-store.ts';
import { makeTestSettingsStore } from '../_shared/db/test/fakes.ts';
import { createRegistry, type Registry } from '../_shared/providers/registry.ts';
import { createRouter } from './router.ts';
import { makeTestResumeStore, makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const USER = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: USER, is_anonymous: false };
const headers = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };
const PATH = `${USER}/resume/same.pdf`;
const OUTPUT = {
  questions: (['intro', 'behavioral', 'technical'] as const).flatMap((category, k) =>
    Array.from({ length: 5 }, (_, i) => ({
      category,
      text: `Tell me about your experience number ${String(k * 10 + i)} at work`,
      cited_experience: `Experience ${String(k * 10 + i)}`,
    })),
  ),
};
const IDS = OUTPUT.questions.map((_, i) => QuestionIdSchema.parse(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`));
const body = { storagePath: PATH, redactedText: 'Jane worked on lithography', originalFilename: 'resume.pdf', piiRemoved: { phone: 0, email: 0, address: 0 } };

function setup(store: Partial<ResumeStore>, settings: { readonly llm?: unknown; readonly used?: number } = {}) {
  const requests: LlmRequest<unknown>[] = [];
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      requests.push(req);
      const parsed = req.schema.safeParse(OUTPUT);
      return Promise.resolve(parsed.success ? ok(parsed.data) : err({ kind: 'invalid_response', provider: 'gemini', capability: 'llm', message: 'bad' }));
    },
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
  const real = createRegistry({ providers: [llm], env: () => undefined });
  const usedSeen: number[] = [];
  const providers: Registry = {
    ...real,
    resolve: (c, s, u) => {
      usedSeen.push(u);
      return real.resolve(c, s, u);
    },
  };
  const s = makeTestSettingsStore({
    read: () => Promise.resolve(ok({ settings: settings.llm === undefined ? {} : { llm: settings.llm }, slotStart: {} })),
    paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(settings.used ?? 0))),
  });
  const resumeStore = makeTestResumeStore({ recordCall: () => Promise.resolve(ok(null)), ...store });
  const router = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(makeTestRouteDeps({ providers, resumeStore: () => resumeStore, settingsStore: () => s })),
    }),
  );
  const post = () => router(new Request('http://x/api/resume', { method: 'POST', headers, body: JSON.stringify(body) }));
  const del = () => router(new Request('http://x/api/resume', { method: 'DELETE', headers }));
  return { post, del, requests, usedSeen };
}

describe('QA T-036 routes', () => {
  it('(QA-T36-10) the month paid usage read from settings is what resolve gets, not a literal 0 (ARCH §4.15.6)', async () => {
    const t = setup({ readStoragePath: () => Promise.resolve(ok(null)), replace: () => Promise.resolve(ok(IDS)) }, { used: 123 });
    expect((await t.post()).status).toBe(200);
    expect(t.usedSeen).toEqual([123]);
  });

  it('(QA-T36-11) the user-chosen LLM model is the one sent to generate (TechLead point ③)', async () => {
    const t = setup({ readStoragePath: () => Promise.resolve(ok(null)), replace: () => Promise.resolve(ok(IDS)) }, { llm: { model: 'gemini-3.8-flash' } });
    expect((await t.post()).status).toBe(200);
    expect(t.requests[0]?.model).toBe('gemini-3.8-flash');
  });

  it('(QA-T36-12) when the stored path equals the new path the live file is not removed (AC-T36-4)', async () => {
    const removeFile = vi.fn<ResumeStore['removeFile']>(() => Promise.resolve(ok(null)));
    const t = setup({ readStoragePath: () => Promise.resolve(ok(PATH)), replace: () => Promise.resolve(ok(IDS)), removeFile });
    expect((await t.post()).status).toBe(200);
    expect(removeFile).not.toHaveBeenCalled();
  });

  it('(QA-T36-13) DELETE: step 1 fails → error, the row and the file are untouched (ARCH §4.9 point 4 order)', async () => {
    const deleteRow = vi.fn<ResumeStore['deleteRow']>(() => Promise.resolve(ok(null)));
    const removeFile = vi.fn<ResumeStore['removeFile']>(() => Promise.resolve(ok(null)));
    const t = setup({
      readStoragePath: () => Promise.resolve(ok(PATH)),
      retireQuestions: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })),
      deleteRow,
      removeFile,
    });
    expect((await t.del()).status).toBe(500);
    expect(deleteRow).not.toHaveBeenCalled();
    expect(removeFile).not.toHaveBeenCalled();
  });
});
