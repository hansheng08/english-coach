import {
  AnswerIdSchema,
  ApiErrorBodySchema,
  DiagnoseResponseSchema,
  err,
  NtdSchema,
  ok,
  QuestionIdSchema,
  StoredDiagnosisSchema,
  type AnswerFailure,
  type AppError,
  type LlmProvider,
  type LlmRequest,
  type ProviderError,
  type Result,
} from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../../_shared/db/auth.ts';
import type { AnswerRow, DiagnosisWrite, EveningStore } from '../../_shared/db/evening-store.ts';
import type { ProviderCallRecord } from '../../_shared/db/provider-call.ts';
import { makeTestSettingsStore } from '../../_shared/db/test/fakes.ts';
import { createRegistry } from '../../_shared/providers/registry.ts';
import { createRouter, ROUTES } from '../router.ts';
import { makeTestEveningStore, makeTestRouteDeps, makeTestRouterDeps } from '../test/route-deps.ts';
import { FILLER_RULES_CONFIG } from './filler-config.ts';

const SUB = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: SUB, is_anonymous: false };
const ID = AnswerIdSchema.parse('55555555-5555-4555-8555-555555555555');
const QUESTION = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');
const bearer = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };

/** 每個字 300 ms、相鄰字之間靜音 `gap` ms。 */
function timings(words: readonly string[], gap = 0) {
  return words.map((word, i) => ({ word, startMs: i * (300 + gap), endMs: i * (300 + gap) + 300, confidence: null }));
}
const SAID = ['Um,', 'so,', 'I', 'led', 'the', 'team,', 'you', 'know,', 'and', 'uh', 'we', 'shipped', 'it', 'on', 'time'];

function transcribedRow(over: Partial<AnswerRow> = {}, words: readonly string[] = SAID): AnswerRow {
  const w = timings(words);
  return {
    id: ID,
    questionId: QUESTION,
    kind: 'first',
    status: 'transcribed',
    transcript: words.join(' '),
    wordTimings: w,
    speechDurationMs: w.length === 0 ? 0 : (w[w.length - 1]?.endMs ?? 0) - (w[0]?.startMs ?? 0),
    sttProvider: 'groq',
    diagnosis: null,
    upgradeChunks: null,
    llmModel: null,
    ...over,
  };
}

const llmOutput = (wordCount: number, marks: unknown[] = [{ type: 'grammar', span: { start: 3, end: 4 }, suggestion: 'led' }]) => ({
  marks,
  senior: [
    { text: 'I led the team through a tough migration.', source: { start: 2, end: 6 } },
    { text: 'We shipped the feature on time.', source: { start: 10, end: wordCount } },
  ],
  upgrade_chunks: [
    { chunk: 'led the team', meaning_zh: '帶領團隊', example_en: 'She led the team through a difficult quarter last year.', senior_index: 0 },
    { chunk: 'ship the feature', meaning_zh: '推出功能', example_en: 'We plan to ship the feature before the end of May.', senior_index: 1 },
    { chunk: 'on time', meaning_zh: '準時', example_en: 'The report arrived on time for the review meeting.', senior_index: 1 },
  ],
});

type Opts = {
  readonly row?: AnswerRow | null;
  readonly output?: unknown;
  readonly llmError?: ProviderError;
  readonly settings?: Record<string, unknown>;
  readonly onGenerate?: (row: { current: AnswerRow | null }) => Promise<void>;
  readonly completeError?: AppError;
};

function setup(opts: Opts = {}) {
  const state: { current: AnswerRow | null } = { current: opts.row === undefined ? transcribedRow() : opts.row };
  const generate = vi.fn<(req: LlmRequest<unknown>) => void>();
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    async generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      generate(req);
      if (opts.onGenerate !== undefined) await opts.onGenerate(state);
      if (opts.llmError !== undefined) return err(opts.llmError);
      const parsed = req.schema.safeParse(opts.output ?? llmOutput(SAID.length));
      return parsed.success
        ? ok(parsed.data)
        : err({ kind: 'invalid_response', provider: 'gemini', capability: 'llm', message: 'schema' });
    },
    stream: () => (async function* () {})(),
  };
  const registry = createRegistry({ providers: [llm], env: () => undefined });
  const resolve = vi.spyOn(registry, 'resolve');
  const writes: DiagnosisWrite[] = [];
  const failures: AnswerFailure[] = [];
  const calls: ProviderCallRecord[] = [];
  const store: EveningStore = makeTestEveningStore({
    readAnswer: () => Promise.resolve(ok(state.current === null ? null : { ...state.current })),
    readQuestionText: () => Promise.resolve(ok('Tell me about a project you led.')),
    completeDiagnosis: (_id, write) => {
      if (opts.completeError !== undefined) return Promise.resolve(err(opts.completeError));
      const cur = state.current;
      if (cur === null || cur.status !== 'transcribed') return Promise.resolve(ok(null));
      writes.push(write);
      state.current = {
        ...cur,
        status: 'diagnosed',
        diagnosis: write.diagnosis,
        upgradeChunks: write.upgradeChunks,
        llmModel: write.llmModel,
      };
      return Promise.resolve(ok({ ...state.current }));
    },
    failDiagnosis: (_id, failure) => {
      const cur = state.current;
      if (cur === null || cur.status !== 'transcribed') return Promise.resolve(ok(false));
      failures.push(failure);
      state.current = { ...cur, status: 'failed' };
      return Promise.resolve(ok(true));
    },
    recordCall: (r) => {
      calls.push(r);
      return Promise.resolve(ok(null));
    },
  });
  const readAnswer = vi.spyOn(store, 'readAnswer');
  const paidUsage = vi.fn(() => Promise.resolve(ok(NtdSchema.parse(120))));
  const verify = vi.fn(() => Promise.resolve(ok(GOOD)));
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: verify }),
      routeDeps: ok(
        makeTestRouteDeps({
          providers: registry,
          eveningStore: () => store,
          settingsStore: () =>
            makeTestSettingsStore({
              paidUsageThisMonthNtd: paidUsage,
              read: () => Promise.resolve(ok({ settings: opts.settings ?? {}, slotStart: {} })),
            }),
        }),
      ),
    }),
  );
  const post = (id: string = ID, headers: Record<string, string> = bearer) =>
    handle(new Request(`https://example.test/functions/v1/api/evening/answers/${id}/diagnose`, { method: 'POST', headers }));
  return { state, post, generate, resolve, writes, failures, calls, paidUsage, readAnswer, handle, verify };
}

const errorOf = async (res: Response) => ApiErrorBodySchema.parse(await res.json()).error;

describe('POST /evening/answers/:id/diagnose routing and lookup (AC-T38-6)', () => {
  it('(AC-T38-6) (TC-1) is registered in ROUTES; no login is 401 and nothing is read', async () => {
    expect(Object.keys(ROUTES)).toContain('POST /evening/answers/:id/diagnose');
    const h = setup();
    expect((await h.post(ID, { 'Content-Type': 'application/json' })).status).toBe(401);
    expect(h.readAnswer).not.toHaveBeenCalled();
    expect(h.generate).not.toHaveBeenCalled();
  });

  it('(AC-T38-6) (TC-1) an :id that is not a UUID is 400 validation and nothing is read', async () => {
    const h = setup();
    const res = await h.post('not-a-uuid');
    expect(res.status).toBe(400);
    expect((await errorOf(res)).kind).toBe('validation');
    expect(h.readAnswer).not.toHaveBeenCalled();
  });

  it('(AC-T38-6) (TC-1) a missing row and someone else\'s row are the same 404 not_found', async () => {
    const h = setup({ row: null });
    const res = await h.post();
    expect(res.status).toBe(404);
    const body: unknown = await res.json();
    expect(body).toMatchObject({ error: { kind: 'not_found' } });
    const other = await setup({ row: null }).post('66666666-6666-4666-8666-666666666666');
    expect(other.status).toBe(404);
    expect(await other.json()).toEqual(body);
    expect(h.generate).not.toHaveBeenCalled();
  });
});

describe('POST /evening/answers/:id/diagnose state handling (AC-T38-7)', () => {
  it('(AC-T38-7) (TC-3) no_script is always 409 conflict, even when its status is diagnosed, with no LLM and no write', async () => {
    for (const status of ['transcribed', 'diagnosed', 'failed'] as const) {
      const h = setup({ row: transcribedRow({ kind: 'no_script', status }) });
      const res = await h.post();
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: { kind: 'conflict', answerId: ID } });
      expect(h.generate).not.toHaveBeenCalled();
      expect(h.writes).toHaveLength(0);
      expect(h.failures).toHaveLength(0);
    }
  });

  it('(AC-T38-7) (TC-3) failed and uploaded rows are 409 conflict with answerId and cost nothing', async () => {
    for (const status of ['failed', 'uploaded'] as const) {
      const h = setup({ row: transcribedRow({ status }) });
      const res = await h.post();
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: { kind: 'conflict', answerId: ID } });
      expect(h.generate).not.toHaveBeenCalled();
      expect(h.calls).toHaveLength(0);
    }
  });

  it('(AC-T38-7) (TC-3) a diagnosed row whose stored diagnosis or upgrade_chunks is null is 500 db_failed', async () => {
    const h = setup({ row: transcribedRow({ status: 'diagnosed', diagnosis: null, upgradeChunks: null, llmModel: 'gemini-3.5-flash-lite' }) });
    const res = await h.post();
    expect(res.status).toBe(500);
    expect((await errorOf(res)).kind).toBe('db_failed');
    expect(h.generate).not.toHaveBeenCalled();
  });

  it('(AC-T38-7) (TC-2) a second call on a diagnosed row is 200 with the same body, one LLM call, no write, no provider_call', async () => {
    const h = setup();
    const first = await h.post();
    expect(first.status).toBe(200);
    const firstBody: unknown = await first.json();
    const snapshot = JSON.stringify(h.state.current);
    const again = await h.post();
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(firstBody);
    expect(h.generate).toHaveBeenCalledTimes(1);
    expect(h.writes).toHaveLength(1);
    expect(h.calls).toHaveLength(1);
    expect(JSON.stringify(h.state.current)).toBe(snapshot);
  });
});

describe('POST /evening/answers/:id/diagnose transcript checks (AC-T38-8)', () => {
  it('(AC-T38-8) (TC-4) speech_duration_ms 0 or empty words is 400 validation (path transcript); no LLM, no write, status stays transcribed', async () => {
    const cases = [transcribedRow({ speechDurationMs: 0 }), transcribedRow({ wordTimings: [] })];
    for (const row of cases) {
      const h = setup({ row });
      const res = await h.post();
      expect(res.status).toBe(400);
      const e = await errorOf(res);
      expect(e.kind).toBe('validation');
      expect(JSON.stringify(e)).toContain('transcript');
      expect(h.generate).not.toHaveBeenCalled();
      expect(h.writes).toHaveLength(0);
      expect(h.failures).toHaveLength(0);
      expect(h.state.current?.status).toBe('transcribed');
    }
  });

  it('(AC-T38-8) (TC-4) invalid word_timings, an unknown stt_provider or a null duration is 500 db_failed', async () => {
    const cases = [
      transcribedRow({ wordTimings: [{ word: 'x' }] }),
      transcribedRow({ sttProvider: 'webspeech' }),
      transcribedRow({ sttProvider: null }),
      transcribedRow({ speechDurationMs: null }),
    ];
    for (const row of cases) {
      const h = setup({ row });
      const res = await h.post();
      expect(res.status).toBe(500);
      expect((await errorOf(res)).kind).toBe('db_failed');
      expect(h.generate).not.toHaveBeenCalled();
    }
  });
});

describe('POST /evening/answers/:id/diagnose success (AC-T38-9)', () => {
  it('(AC-T38-9) (TC-5) stores a StoredDiagnosis, returns a DiagnoseResponse without filler_candidates, and calls the LLM once', async () => {
    const h = setup();
    const res = await h.post();
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = DiagnoseResponseSchema.parse(JSON.parse(text));
    expect(text).not.toContain('filler_candidates');
    expect(body.answerId).toBe(ID);
    expect(body.words).toEqual(SAID);
    expect(body.meta.llmModel).toBe('gemini-3.5-flash-lite');
    expect(Object.keys(body.diagnosis.stats).sort()).toEqual(['filler_count', 'pause_count', 'wpm']);
    expect(body.diagnosis.stats.filler_count).toBe(2);

    expect(h.generate).toHaveBeenCalledTimes(1);
    const req = h.generate.mock.calls[0]?.[0];
    expect(req?.prompt).not.toMatch(/candidate|filler/i);
    expect(req?.system).not.toMatch(/candidate|filler/i);

    const write = h.writes[0];
    expect(write).toBeDefined();
    const stored = StoredDiagnosisSchema.parse(write?.diagnosis);
    expect(stored.stats.filler_count).toBe(2);
    expect(write?.fillerCount).toBe(2);
    expect(stored.stats.filler_candidates.rules).toBe(FILLER_RULES_CONFIG.rules);
    expect(stored.stats.filler_candidates.count).toBeGreaterThan(0);
    expect(stored.stats.filler_candidates.count).toBe(stored.stats.filler_candidates.items.length);
    expect(write?.rewriteText).toBe('I led the team through a tough migration. We shipped the feature on time.');
    expect(write?.pauseCount).toBe(stored.stats.pause_count);
    expect(write?.wpm).toBe(stored.stats.wpm);
    expect(stored.marks.filter((m) => m.type === 'filler').map((m) => m.span.start)).toEqual([0, 9]);
    const starts = stored.marks.map((m) => m.span.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it('(AC-T38-9) (TC-6) more than 30 fillers → exactly 30 filler marks, the LLM limit shrinks, the total stays ≤ 60', async () => {
    const words = [...Array.from({ length: 35 }, () => 'um'), 'I', 'led', 'the', 'team', 'and', 'we', 'shipped', 'it', 'on', 'time'];
    const h = setup({ row: transcribedRow({}, words), output: llmOutput(words.length, []) });
    const res = await h.post();
    expect(res.status).toBe(200);
    const body = DiagnoseResponseSchema.parse(await res.json());
    expect(body.diagnosis.stats.filler_count).toBe(35);
    const marks = StoredDiagnosisSchema.parse(h.writes[0]?.diagnosis).marks;
    expect(marks.filter((m) => m.type === 'filler')).toHaveLength(30);
    expect(marks.length).toBeLessThanOrEqual(60);
    expect(h.generate.mock.calls[0]?.[0].prompt).toContain('"max_marks":30');
    expect(h.writes[0]?.fillerCount).toBe(35);
  });

  it('(AC-T38-9) (TC-6) an LLM output over the mark limit is a schema failure: never truncated, never written as diagnosed', async () => {
    const tooMany = Array.from({ length: 59 }, () => ({ type: 'plain', span: { start: 3, end: 4 }, suggestion: null }));
    const h = setup({ output: llmOutput(SAID.length, tooMany) });
    const res = await h.post();
    expect((await errorOf(res)).kind).toBe('invalid_response');
    expect(h.writes).toHaveLength(0);
    expect(h.failures).toHaveLength(1);
  });
});

describe('POST /evening/answers/:id/diagnose model and failure (AC-T38-10)', () => {
  it('(AC-T38-10) (TC-7) diagnose_model null uses settings.llm.model; both use 4096 tokens, 25 s and the paid-usage figure', async () => {
    const h = setup();
    expect((await h.post()).status).toBe(200);
    const req = h.generate.mock.calls[0]?.[0];
    expect(req?.model).toBe('gemini-3.5-flash-lite');
    expect(req?.maxOutputTokens).toBe(4_096);
    expect(req?.timeoutMs).toBe(25_000);
    expect(h.paidUsage).toHaveBeenCalledTimes(1);
    expect(h.resolve).toHaveBeenCalledWith('llm', expect.anything(), 120);
    expect(h.calls[0]).toMatchObject({ capability: 'llm', provider: 'gemini', model: 'gemini-3.5-flash-lite', errorKind: null });
    expect(h.writes[0]?.llmModel).toBe('gemini-3.5-flash-lite');
  });

  it('(AC-T38-10) (TC-7) diagnose_model, when set, is the model used and stored', async () => {
    const h = setup({ settings: { llm: { diagnose_model: 'gemini-3.8-flash' } } });
    const res = await h.post();
    expect(res.status).toBe(200);
    expect(h.generate.mock.calls[0]?.[0].model).toBe('gemini-3.8-flash');
    expect(DiagnoseResponseSchema.parse(await res.json()).meta.llmModel).toBe('gemini-3.8-flash');
    expect(h.calls[0]?.model).toBe('gemini-3.8-flash');
  });

  it('(AC-T38-10) (TC-7) an LLM error writes a failed row (step diagnose) conditioned on transcribed and returns that error', async () => {
    const llmError: ProviderError = { kind: 'timeout', provider: 'gemini', capability: 'llm', message: 'slow' };
    const h = setup({ llmError });
    const res = await h.post();
    expect((await errorOf(res)).kind).toBe('timeout');
    expect(h.failures).toHaveLength(1);
    expect(h.failures[0]).toMatchObject({ step: 'diagnose', attempt: 1, error: { kind: 'timeout' } });
    expect(h.state.current?.status).toBe('failed');
    expect(h.writes).toHaveLength(0);
    expect(h.calls[0]).toMatchObject({ errorKind: 'timeout' });
  });

  it('(AC-T38-10) (TC-7) writing the failed row loses the race → re-read: diagnosed answers 200, otherwise 409', async () => {
    const llmError: ProviderError = { kind: 'unavailable', provider: 'gemini', capability: 'llm', message: 'down' };
    const h = setup({ llmError, onGenerate: (s) => {
      if (s.current !== null) s.current = { ...s.current, status: 'failed' };
      return Promise.resolve();
    } });
    const res = await h.post();
    expect(res.status).toBe(409);
    expect(h.failures).toHaveLength(0);
  });
});

describe('POST /evening/answers/:id/diagnose concurrency (AC-T38-11)', () => {
  it('(AC-T38-11) (TC-8) two simultaneous requests: both 200 with the same body, one successful write, at most 2 LLM calls', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const h = setup({ onGenerate: () => gate });
    const a = h.post();
    const b = h.post();
    await vi.waitFor(() => {
      expect(h.generate).toHaveBeenCalledTimes(2);
    });
    release();
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.status).toBe(200);
    expect(rb.status).toBe(200);
    expect(await ra.json()).toEqual(await rb.json());
    expect(h.generate.mock.calls.length).toBeLessThanOrEqual(2);
    expect(h.writes).toHaveLength(1);
  });

  it('(AC-T38-11) (TC-8) when the other request already wrote failed, the late write is 409', async () => {
    const h = setup({ onGenerate: (s) => {
      if (s.current !== null) s.current = { ...s.current, status: 'failed' };
      return Promise.resolve();
    } });
    const res = await h.post();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { kind: 'conflict', answerId: ID } });
    expect(h.writes).toHaveLength(0);
  });

  it('(AC-T38-11) (TC-8) when the row disappears before the late write, the answer is 404', async () => {
    const h = setup({ onGenerate: (s) => {
      s.current = null;
      return Promise.resolve();
    } });
    const res = await h.post();
    expect(res.status).toBe(404);
    expect((await errorOf(res)).kind).toBe('not_found');
  });

  it('(AC-T38-11) (TC-8) a database error on the write is 500 db_failed', async () => {
    const h = setup({ completeError: { kind: 'db_failed', message: 'update evening_answer diagnosis failed' } });
    const res = await h.post();
    expect(res.status).toBe(500);
    expect((await errorOf(res)).kind).toBe('db_failed');
  });
});
