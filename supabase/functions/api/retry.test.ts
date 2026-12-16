import {
  AnswerIdSchema,
  ApiErrorBodySchema,
  CardIdSchema,
  err,
  NtdSchema,
  ok,
  QuestionIdSchema,
  RetryResponseSchema,
  StoragePathSchema,
  type AnswerFailure,
  type LlmProvider,
  type LlmRequest,
  type ProviderError,
  type Result,
  type SttProvider,
  type Transcript,
} from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { EveningStore, RetryRow, RetryWrite } from '../_shared/db/evening-store.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import { makeTestSettingsStore } from '../_shared/db/test/fakes.ts';
import { createRegistry } from '../_shared/providers/registry.ts';
import { makeTestEveningStore, makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';
import { createRouter } from './router.ts';

const SUB = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: SUB, is_anonymous: false };
const ID = AnswerIdSchema.parse('55555555-5555-4555-8555-555555555555');
const QUESTION = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');
const CARD = CardIdSchema.parse('77777777-7777-4777-8777-777777777777');
const AUDIO = StoragePathSchema.parse(`${SUB}/evening/44444444-4444-4444-8444-444444444444.webm`);
const NOW = new Date('2026-12-17T10:00:00Z');
const bearer = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };

const SAID = ['I', 'led', 'the', 'team', 'and', 'we', 'shipped', 'it', 'on', 'time'];
const words = SAID.map((word, i) => ({ word, startMs: i * 300, endMs: i * 300 + 300, confidence: null }));

const TRANSCRIPT_OF = (provider: 'groq' | 'gemini'): Extract<Transcript, { readonly timing: 'words' }> => ({
  text: SAID.join(' '),
  language: 'en',
  durationMs: 3000,
  provider,
  model: provider === 'groq' ? 'whisper-large-v3-turbo' : 'gemini-3.5-transcribe',
  timing: 'words',
  words,
});

const providerError = (kind: 'unavailable' | 'quota_exhausted'): ProviderError =>
  kind === 'quota_exhausted'
    ? { kind, provider: 'groq', capability: 'stt', message: 'daily limit', retryAfterSec: null }
    : { kind, provider: 'groq', capability: 'stt', message: kind };

function failureOf(step: AnswerFailure['step'], over: Partial<AnswerFailure> = {}, error: Partial<AnswerFailure['error']> = {}): AnswerFailure {
  return {
    step,
    error: { kind: 'unavailable', message: 'down', retryable: true, provider: 'groq', capability: 'stt', ...error },
    failed_at: '2026-12-17T09:00:00.000Z',
    attempt: 1,
    ...over,
  };
}

function failedRow(step: AnswerFailure['step'], over: Partial<RetryRow> = {}, failure: AnswerFailure = failureOf(step)): RetryRow {
  return {
    id: ID,
    questionId: QUESTION,
    kind: 'first',
    status: 'failed',
    transcript: step === 'stt' || step === 'upload' ? null : SAID.join(' '),
    wordTimings: step === 'stt' || step === 'upload' ? null : words,
    speechDurationMs: step === 'stt' || step === 'upload' ? null : 3000,
    sttProvider: step === 'stt' || step === 'upload' ? null : 'groq',
    diagnosis: null,
    upgradeChunks: null,
    llmModel: null,
    failure,
    audioPath: AUDIO,
    ...over,
  };
}

const llmOutput = {
  marks: [{ type: 'grammar', span: { start: 1, end: 2 }, suggestion: 'led' }],
  senior: [
    { text: 'I led the team through a tough migration.', source: { start: 0, end: 4 } },
    { text: 'We shipped the feature on time.', source: { start: 5, end: 10 } },
  ],
  upgrade_chunks: [
    { chunk: 'led the team', meaning_zh: '帶領團隊', example_en: 'She led the team through a difficult quarter last year.', senior_index: 0 },
    { chunk: 'ship the feature', meaning_zh: '推出功能', example_en: 'We plan to ship the feature before the end of May.', senior_index: 1 },
    { chunk: 'on time', meaning_zh: '準時', example_en: 'The report arrived on time for the review meeting.', senior_index: 1 },
  ],
};

type Opts = {
  readonly row?: RetryRow | null;
  readonly settings?: Record<string, unknown>;
  readonly groq?: Awaited<ReturnType<SttProvider['transcribe']>>;
  readonly now?: Date;
};

function setup(opts: Opts = {}) {
  const state: { current: RetryRow | null } = { current: opts.row === undefined ? failedRow('stt') : opts.row };
  const groqTranscribe = vi.fn<SttProvider['transcribe']>(() => Promise.resolve(opts.groq ?? ok(TRANSCRIPT_OF('groq'))));
  const geminiTranscribe = vi.fn<SttProvider['transcribe']>(() => Promise.resolve(ok(TRANSCRIPT_OF('gemini'))));
  const paidTranscribe = vi.fn<SttProvider['transcribe']>(() => Promise.resolve(ok(TRANSCRIPT_OF('gemini'))));
  const stt = (id: SttProvider['id'], tier: SttProvider['tier'], transcribe: SttProvider['transcribe']): SttProvider => ({
    id,
    capability: 'stt',
    tier,
    displayName: 'Fake',
    transcribe,
  });
  const generate = vi.fn<(req: LlmRequest<unknown>) => void>();
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      generate(req);
      const parsed = req.schema.safeParse(llmOutput);
      return Promise.resolve(
        parsed.success
          ? ok(parsed.data)
          : err({ kind: 'invalid_response', provider: 'gemini', capability: 'llm', message: 'schema' }),
      );
    },
    stream: () => (async function* () {})(),
  };
  const registry = createRegistry({
    providers: [stt('groq', 'free', groqTranscribe), stt('gemini', 'free', geminiTranscribe), stt('gemini-paid', 'paid', paidTranscribe), llm],
    env: () => undefined,
  });
  const completes: RetryWrite[] = [];
  const failures: AnswerFailure[] = [];
  const calls: ProviderCallRecord[] = [];
  const mastered: string[] = [];
  const store: EveningStore = makeTestEveningStore({
    readRetryAnswer: () => Promise.resolve(ok(state.current === null ? null : { ...state.current })),
    readAnswer: () => Promise.resolve(ok(state.current === null ? null : { ...state.current })),
    download: () => Promise.resolve(ok(new Uint8Array(1000))),
    readQuestionText: () => Promise.resolve(ok('Tell me about a project you led.')),
    recordCall: (r) => {
      calls.push(r);
      return Promise.resolve(ok(null));
    },
    readReviewingCards: () => Promise.resolve(ok([{ id: CARD, chunk: 'led the team' }])),
    findPriorFirstAnswer: () => Promise.resolve(ok(null)),
    markCardMastered: (id) => {
      mastered.push(id);
      return Promise.resolve(ok(true));
    },
    completeRetry: (_id, write) => {
      const cur = state.current;
      if (cur === null || cur.status !== 'failed') return Promise.resolve(ok(false));
      completes.push(write);
      const status = write.step === 'stt' ? 'transcribed' : write.step === 'diagnose' ? 'diagnosed' : write.status;
      state.current = { ...cur, status, failure: null };
      return Promise.resolve(ok(true));
    },
    failRetry: (_id, failure) => {
      const cur = state.current;
      if (cur === null || cur.status !== 'failed') return Promise.resolve(ok(false));
      failures.push(failure);
      state.current = { ...cur, failure };
      return Promise.resolve(ok(true));
    },
  });
  const readRetryAnswer = vi.spyOn(store, 'readRetryAnswer');
  const verify = vi.fn(() => Promise.resolve(ok(GOOD)));
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: verify }),
      routeDeps: ok(
        makeTestRouteDeps({
          now: () => opts.now ?? NOW,
          providers: registry,
          eveningStore: () => store,
          settingsStore: () =>
            makeTestSettingsStore({
              paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(0))),
              read: () => Promise.resolve(ok({ settings: opts.settings ?? {}, slotStart: {} })),
            }),
        }),
      ),
    }),
  );
  const post = (id: string = ID) =>
    handle(new Request(`https://example.test/functions/v1/api/retry/${id}`, { method: 'POST', headers: bearer }));
  return { state, post, completes, failures, calls, mastered, generate, readRetryAnswer, groqTranscribe, geminiTranscribe, paidTranscribe };
}

async function errorOf(res: Response) {
  return ApiErrorBodySchema.parse(await res.json()).error;
}

describe('POST /retry/:answerId', () => {
  it('(AC-T43-1) (TC-1) not found, not failed and not retryable answers are refused without calling a provider or writing', async () => {
    const other = setup({ row: null });
    const res1 = await other.post();
    expect(res1.status).toBe(404);
    expect((await errorOf(res1)).kind).toBe('not_found');

    const done = setup({ row: failedRow('stt', { status: 'transcribed', failure: null }) });
    const res2 = await done.post();
    expect(res2.status).toBe(409);
    expect((await errorOf(res2)).kind).toBe('conflict');

    const never = setup({
      row: failedRow('stt', {}, failureOf('stt', {}, { kind: 'paid_not_allowed', retryable: false, reason: 'no_consent' })),
    });
    const res3 = await never.post();
    expect(res3.status).toBe(409);
    expect((await errorOf(res3)).kind).toBe('conflict');

    for (const s of [other, done, never]) {
      expect(s.groqTranscribe).not.toHaveBeenCalled();
      expect(s.geminiTranscribe).not.toHaveBeenCalled();
      expect(s.generate).not.toHaveBeenCalled();
      expect(s.completes).toEqual([]);
      expect(s.failures).toEqual([]);
    }
  });

  it('(AC-T43-2) (TC-2) before retryAfterSec it returns 429 with the seconds left; at the exact time it redoes the step', async () => {
    const early = setup({ row: failedRow('stt', {}, failureOf('stt', { failed_at: '2026-12-17T09:59:40.000Z' }, { retryAfterSec: 60 })) });
    const res = await early.post();
    expect(res.status).toBe(429);
    const e = await errorOf(res);
    expect(e.kind).toBe('unavailable');
    expect(e.retryAfterSec).toBe(40);
    expect(early.groqTranscribe).not.toHaveBeenCalled();
    expect(early.completes).toEqual([]);

    const due = setup({ row: failedRow('stt', {}, failureOf('stt', { failed_at: '2026-12-17T09:59:00.000Z' }, { retryAfterSec: 60 })) });
    expect((await due.post()).status).toBe(200);
    expect(due.groqTranscribe).toHaveBeenCalledTimes(1);
  });

  it('(AC-T43-3) (TC-3) stt retries with the current settings.stt, then status is transcribed and the response is { step: stt }', async () => {
    const s = setup({ settings: { stt: { provider: 'gemini', model: 'gemini-3.5-transcribe' } } });
    const res = await s.post();
    expect(res.status).toBe(200);
    const body = RetryResponseSchema.parse(await res.json());
    expect(body).toEqual({ step: 'stt', result: { answerId: ID, transcript: SAID.join(' ') } });
    expect(s.geminiTranscribe).toHaveBeenCalledTimes(1);
    expect(s.groqTranscribe).not.toHaveBeenCalled();
    expect(s.completes).toHaveLength(1);
    expect(s.state.current?.status).toBe('transcribed');
    expect(s.state.current?.failure).toBeNull();

    const upload = setup({ row: failedRow('upload') });
    expect((await upload.post()).status).toBe(200);
    expect(upload.state.current?.status).toBe('transcribed');
  });

  it('(AC-T43-3) (TC-4) diagnose reuses the stored transcript and chunks restores the state before the failure', async () => {
    const diag = setup({ row: failedRow('diagnose') });
    const res = await diag.post();
    expect(res.status).toBe(200);
    const body = RetryResponseSchema.parse(await res.json());
    expect(body.step).toBe('diagnose');
    expect(diag.state.current?.status).toBe('diagnosed');
    expect(diag.state.current?.failure).toBeNull();
    expect(diag.generate).toHaveBeenCalledTimes(1);
    expect(diag.groqTranscribe).not.toHaveBeenCalled();

    const cases = [
      { name: 'no_script', over: { kind: 'no_script' as const }, status: 'transcribed' },
      { name: 'first with diagnosis', over: { diagnosis: { marks: [] } }, status: 'diagnosed' },
      { name: 'first without diagnosis', over: {}, status: 'transcribed' },
    ];
    for (const c of cases) {
      const s = setup({ row: failedRow('chunks', { transcript: SAID.join(' '), ...c.over }) });
      const r = await s.post();
      expect(r.status, c.name).toBe(200);
      const parsed = RetryResponseSchema.parse(await r.json());
      expect(parsed.step, c.name).toBe('chunks');
      expect(s.state.current?.status, c.name).toBe(c.status);
      expect(s.state.current?.failure, c.name).toBeNull();
      expect(s.groqTranscribe).not.toHaveBeenCalled();
      expect(s.generate).not.toHaveBeenCalled();
      expect(s.mastered).toEqual([CARD]);
    }
  });

  it('(AC-T43-4) (TC-5) a failing retry replaces failure: same step, attempt + 1, new error; the server sets no limit', async () => {
    const s = setup({
      row: failedRow('stt', {}, failureOf('stt', { attempt: 3 }, { message: 'old' })),
      groq: err(providerError('unavailable')),
    });
    const res = await s.post();
    expect(res.status).toBe(502);
    expect(s.failures).toHaveLength(1);
    const f = s.failures[0];
    expect(f?.step).toBe('stt');
    expect(f?.attempt).toBe(4);
    expect(f?.error.message).toBe('unavailable');
    expect(f?.failed_at).toBe(NOW.toISOString());
    expect(s.state.current?.status).toBe('failed');
    expect(s.completes).toEqual([]);

    const again = await s.post();
    expect(again.status).toBe(502);
    expect(s.failures[1]?.attempt).toBe(5);
  });

  it('(AC-T43-5) (TC-6) a 429 from the chosen provider never switches provider or tier', async () => {
    const s = setup({ groq: err(providerError('quota_exhausted')) });
    const res = await s.post();
    expect(res.status).toBe(429);
    expect(s.groqTranscribe).toHaveBeenCalledTimes(1);
    expect(s.geminiTranscribe).not.toHaveBeenCalled();
    expect(s.paidTranscribe).not.toHaveBeenCalled();
    expect(s.failures[0]?.attempt).toBe(2);
    expect(s.calls.map((c) => c.provider)).toEqual(['groq']);
  });
});

describe('POST /retry/:answerId routing (AC-T43-14)', () => {
  const MISSING = '99999999-9999-4999-8999-999999999999';
  const unknownRoute = { path: 'route', message: 'unknown route' };

  function retryHarness(verified = true) {
    let reads = 0;
    const routeDeps = makeTestRouteDeps({
      eveningStore: () =>
        makeTestEveningStore({
          readRetryAnswer: () => {
            reads += 1;
            return Promise.resolve(ok(null));
          },
        }),
    });
    const handle = createRouter(
      makeTestRouterDeps({
        auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
        routeDeps: ok(routeDeps),
      }),
    );
    const send = (method: string, path: string) =>
      handle(new Request(`https://example.test${path}`, { method, ...(verified ? { headers: bearer } : {}) }));
    return { send, reads: () => reads };
  }

  it('(AC-T43-14) (TC-15) a wrong shape answers 400 unknown route and never reaches the handler', async () => {
    const cases: readonly (readonly [string, string])[] = [
      ['POST', '/functions/v1/api/retry/abc'],
      ['POST', `/functions/v1/api/retry/${ID}/x`],
      ['POST', `/functions/v1/api/retry/${ID}/`],
      ['GET', `/functions/v1/api/retry/${ID}`],
    ];
    for (const [method, path] of cases) {
      const { send, reads } = retryHarness();
      const res = await send(method, path);
      expect(res.status, `${method} ${path}`).toBe(400);
      const e = await errorOf(res);
      expect(e.kind).toBe('validation');
      expect(e.message).toBe('unknown route');
      expect(e.issues).toEqual([unknownRoute]);
      expect(reads()).toBe(0);
    }
  });

  it('(AC-T43-14) (TC-15) requireUser runs before the shape check: no login on a bad shape is 401', async () => {
    const { send, reads } = retryHarness(false);
    const res = await send('POST', '/functions/v1/api/retry/abc');
    expect(res.status).toBe(401);
    expect((await errorOf(res)).kind).toBe('unauthenticated');
    expect(reads()).toBe(0);
  });

  it('(AC-T43-14) (TC-15) a well-formed id that does not exist or is not yours answers 404 not_found with the same body', async () => {
    const first = retryHarness();
    const a = await first.send('POST', `/functions/v1/api/retry/${MISSING}`);
    const second = retryHarness();
    const b = await second.send('POST', `/functions/v1/api/retry/${ID}`);
    expect(a.status).toBe(404);
    expect(b.status).toBe(404);
    const bodyA = await errorOf(a);
    expect(bodyA.kind).toBe('not_found');
    expect(bodyA).toEqual(await errorOf(b));
    expect(first.reads()).toBe(1);
  });
});

describe('POST /retry/:answerId lost write', () => {
  it('(AC-T43-4) (TC-5) a conditional write that hits 0 rows answers 409 conflict, not a second redo', async () => {
    const store = makeTestEveningStore({
      readRetryAnswer: () => Promise.resolve(ok(failedRow('stt'))),
      readAnswer: () => Promise.resolve(ok({ ...failedRow('stt'), status: 'transcribed' as const })),
      download: () => Promise.resolve(ok(new Uint8Array(10))),
      recordCall: () => Promise.resolve(ok(null)),
      failRetry: () => Promise.resolve(ok(false)),
    });
    const registry = createRegistry({
      providers: [
        {
          id: 'groq',
          capability: 'stt',
          tier: 'free',
          displayName: 'Fake',
          transcribe: () => Promise.resolve(err(providerError('unavailable'))),
        },
      ],
      env: () => undefined,
    });
    const handle = createRouter(
      makeTestRouterDeps({
        routeDeps: ok(makeTestRouteDeps({ providers: registry, eveningStore: () => store })),
      }),
    );
    const res = await handle(new Request(`https://example.test/functions/v1/api/retry/${ID}`, { method: 'POST', headers: bearer }));
    expect(res.status).toBe(409);
  });
});
