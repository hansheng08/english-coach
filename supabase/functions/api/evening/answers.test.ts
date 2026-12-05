import {
  AnswerIdSchema,
  ApiErrorBodySchema,
  err,
  EVENING_AUDIO_MAX_BYTES,
  EveningAnswerResponseSchema,
  NtdSchema,
  ok,
  QuestionIdSchema,
  type AppError,
  type ProviderError,
  type SttProvider,
  type Transcript,
} from '@english-coach/contracts';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../../_shared/db/auth.ts';
import type { AnswerInsert, EveningStore, ExistingAnswer } from '../../_shared/db/evening-store.ts';
import type { ProviderCallRecord } from '../../_shared/db/provider-call.ts';
import { makeTestSettingsStore } from '../../_shared/db/test/fakes.ts';
import { createRegistry, DEFAULT_SETTINGS } from '../../_shared/providers/registry.ts';
import { createRouter, ROUTES } from '../router.ts';
import { makeTestEveningStore, makeTestRouteDeps, makeTestRouterDeps } from '../test/route-deps.ts';
import { EVENING_STT_PROMPT, EVENING_STT_TIMEOUT_MS } from './stt-prompt.ts';

const SUB = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: SUB, is_anonymous: false };
const UPLOAD = '44444444-4444-4444-8444-444444444444';
const QUESTION = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');
const NEW_ID = AnswerIdSchema.parse('55555555-5555-4555-8555-555555555555');
const OLD_ID = AnswerIdSchema.parse('66666666-6666-4666-8666-666666666666');
const EXPECTED_PATH = `${SUB}/evening/${UPLOAD}.webm`;
const bearer = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };

const TRANSCRIPT: Extract<Transcript, { readonly timing: 'words' }> = {
  text: 'I led the team',
  language: 'en',
  durationMs: 4000,
  provider: 'groq',
  model: 'whisper-large-v3-turbo',
  timing: 'words',
  words: [
    { word: 'I', startMs: 500, endMs: 700, confidence: null },
    { word: 'led', startMs: 800, endMs: 1000, confidence: null },
    { word: 'team', startMs: 1200, endMs: 3500, confidence: null },
  ],
};

const sttError = (kind: 'quota_exhausted' | 'timeout' | 'unavailable' | 'invalid_response'): ProviderError =>
  kind === 'quota_exhausted'
    ? { kind, provider: 'groq', capability: 'stt', message: 'daily limit', retryAfterSec: 60 }
    : { kind, provider: 'groq', capability: 'stt', message: kind };

type Opts = {
  readonly existing?: ExistingAnswer | null;
  readonly questionReadable?: boolean;
  readonly download?: ReturnType<EveningStore['download']>;
  readonly stt?: Awaited<ReturnType<SttProvider['transcribe']>>;
  readonly insert?: ReturnType<EveningStore['insert']>;
  readonly recordCall?: ReturnType<EveningStore['recordCall']>;
  readonly noProvider?: boolean;
};

function setup(opts: Opts = {}) {
  const transcribe = vi.fn<SttProvider['transcribe']>(() => Promise.resolve(opts.stt ?? ok(TRANSCRIPT)));
  const fake: SttProvider = { id: 'groq', capability: 'stt', tier: 'free', displayName: 'Fake', transcribe };
  const registry = createRegistry({ providers: opts.noProvider === true ? [] : [fake], env: () => undefined });
  const resolve = vi.spyOn(registry, 'resolve');
  const inserts: AnswerInsert[] = [];
  const calls: ProviderCallRecord[] = [];
  const logs: string[] = [];
  const downloaded: string[] = [];
  const store = makeTestEveningStore({
    findByPath: () => Promise.resolve(ok<ExistingAnswer | null>(opts.existing ?? null)),
    questionReadable: () => Promise.resolve(ok(opts.questionReadable ?? true)),
    download: (path) => {
      downloaded.push(path);
      return opts.download ?? Promise.resolve(ok(new Uint8Array(1000)));
    },
    insert: (row) => {
      inserts.push(row);
      return opts.insert ?? Promise.resolve(ok(NEW_ID));
    },
    recordCall: (r) => {
      calls.push(r);
      return opts.recordCall ?? Promise.resolve(ok(null));
    },
  });
  const findByPath = vi.spyOn(store, 'findByPath');
  const questionReadable = vi.spyOn(store, 'questionReadable');
  const download = vi.spyOn(store, 'download');
  const insert = vi.spyOn(store, 'insert');
  const paidUsage = vi.fn(() => Promise.resolve(ok(NtdSchema.parse(120))));
  const verify = vi.fn(() => Promise.resolve(ok(GOOD)));
  let tick = 0;
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: verify }),
      routeDeps: ok(
        makeTestRouteDeps({
          now: () => new Date(Date.UTC(2026, 11, 3, 0, 0, 0) + 250 * tick++),
          providers: registry,
          eveningStore: () => store,
          settingsStore: () => makeTestSettingsStore({ paidUsageThisMonthNtd: paidUsage }),
          log: (line) => logs.push(line),
        }),
      ),
    }),
  );
  const post = (body: string, headers: Record<string, string> = bearer) =>
    handle(new Request('https://example.test/functions/v1/api/evening/answers', { method: 'POST', headers, body }));
  const postJson = (value: unknown = { uploadId: UPLOAD, questionId: QUESTION, kind: 'first' }) => post(JSON.stringify(value));
  return { store, registry, post, postJson, transcribe, resolve, paidUsage, inserts, calls, logs, downloaded, findByPath, questionReadable, download, insert, verify };
}

async function errorOf(res: Response) {
  return ApiErrorBodySchema.parse(await res.json()).error;
}

describe('T-037a report (AC-T37-10)', () => {
  it('(AC-T37-10) (TC-13) the report says library PR, no screen, and that the Groq response is unverified (A-002)', () => {
    const report = readFileSync(new URL('../../../../docs/reports/T-037a.md', import.meta.url), 'utf8');
    for (const needle of ['library', '沒有畫面', '未驗證', 'A-002']) expect(report).toContain(needle);
  });
});

describe('stt prompt constants (AC-T37-1)', () => {
  it('(AC-T37-1) (TC-1) EVENING_STT_PROMPT is the ARCHITECTURE §5.7.2 text and the timeout is 25 s', () => {
    expect(EVENING_STT_PROMPT).toBe('Um, so, uh, I think we should, like, you know, ship it. Hmm, I mean, uh, the deadline is, um, next week.');
    expect(EVENING_STT_TIMEOUT_MS).toBe(25_000);
  });
});

describe('POST /evening/answers routing and input (AC-T37-8, AC-T37-11)', () => {
  it('(AC-T37-8) (TC-11) is registered in ROUTES, and a missing or invalid JWT is 401 without touching store or adapter', async () => {
    expect(Object.keys(ROUTES)).toContain('POST /evening/answers');
    const h = setup();
    expect((await h.post('{}', { 'Content-Type': 'application/json' })).status).toBe(401);
    const bad = createRouter(
      makeTestRouterDeps({
        auth: ok({ verifyToken: () => Promise.resolve(err<AppError>({ kind: 'unauthenticated', message: 'bad token' })) }),
        routeDeps: ok(makeTestRouteDeps({ eveningStore: () => h.store, providers: h.registry })),
      }),
    );
    const res = await bad(new Request('https://example.test/api/evening/answers', { method: 'POST', headers: bearer, body: '{}' }));
    expect(res.status).toBe(401);
    for (const spy of [h.findByPath, h.questionReadable, h.download, h.insert, h.transcribe]) expect(spy).not.toHaveBeenCalled();
  });

  it('(AC-T37-11) (TC-14) a missing uploadId, a bad kind and a non-JSON body are 400 validation and never touch the store', async () => {
    const h = setup();
    const cases = [
      await h.postJson({ questionId: QUESTION, kind: 'first' }),
      await h.postJson({ uploadId: UPLOAD, questionId: QUESTION, kind: 'x' }),
      await h.post('not json'),
    ];
    for (const res of cases) {
      expect(res.status).toBe(400);
      expect((await errorOf(res)).kind).toBe('validation');
    }
    for (const spy of [h.findByPath, h.questionReadable, h.download, h.insert, h.transcribe]) expect(spy).not.toHaveBeenCalled();
  });

  it('(AC-T37-11) (TC-14) a path field in the request is ignored: Storage is always read from the user own evening path', async () => {
    const h = setup();
    const res = await h.postJson({ uploadId: UPLOAD, questionId: QUESTION, kind: 'first', path: 'someone-else/evening/x.webm', audio_path: 'y' });
    expect(res.status).toBe(200);
    expect(h.downloaded).toEqual([EXPECTED_PATH]);
    expect(h.inserts[0]?.audioPath).toBe(EXPECTED_PATH);
  });
});

describe('POST /evening/answers success (AC-T37-4, AC-T37-5, AC-T37-7)', () => {
  it('(AC-T37-5) (TC-7) inserts a transcribed row with the decided columns and answers { answerId, transcript }', async () => {
    const h = setup();
    const res = await h.postJson();
    expect(res.status).toBe(200);
    const body = EveningAnswerResponseSchema.parse(await res.json());
    expect(body).toEqual({ answerId: NEW_ID, transcript: 'I led the team' });
    expect(h.inserts).toEqual([
      {
        status: 'transcribed',
        questionId: QUESTION,
        kind: 'first',
        audioPath: EXPECTED_PATH,
        transcript: 'I led the team',
        wordTimings: TRANSCRIPT.words,
        speechDurationMs: 3000,
        sttProvider: 'groq',
      },
    ]);
  });

  it('(AC-T37-4) (TC-5) resolve gets the paid usage and the current settings; transcribe gets the downloaded bytes and the four fixed options', async () => {
    const bytes = new Uint8Array(1000).fill(7);
    const h = setup({ download: Promise.resolve(ok(bytes)) });
    expect((await h.postJson()).status).toBe(200);
    expect(h.resolve).toHaveBeenCalledTimes(1);
    expect(h.resolve).toHaveBeenCalledWith('stt', expect.objectContaining({ stt: DEFAULT_SETTINGS.stt }), NtdSchema.parse(120));
    expect(h.transcribe).toHaveBeenCalledTimes(1);
    expect(h.transcribe).toHaveBeenCalledWith(
      { format: 'webm-opus', bytes },
      { language: 'en', wordTimestamps: true, prompt: EVENING_STT_PROMPT, timeoutMs: EVENING_STT_TIMEOUT_MS },
    );
  });

  it('(AC-T37-7) (TC-10) a successful call writes exactly one provider_call; a failing one writes one with the error kind and no model', async () => {
    const good = setup();
    await good.postJson();
    expect(good.calls).toEqual([{ capability: 'stt', provider: 'groq', model: 'whisper-large-v3-turbo', tier: 'free', errorKind: null, latencyMs: 250 }]);

    const bad = setup({ stt: err(sttError('timeout')) });
    await bad.postJson();
    expect(bad.calls).toEqual([{ capability: 'stt', provider: 'groq', model: null, tier: 'free', errorKind: 'timeout', latencyMs: 250 }]);
  });

  it('(AC-T37-7) (TC-10) a recordCall failure leaves the response unchanged and writes one log line', async () => {
    const h = setup({ recordCall: Promise.resolve(err<AppError>({ kind: 'db_failed', message: 'insert provider_call failed' })) });
    const res = await h.postJson();
    expect(res.status).toBe(200);
    expect(EveningAnswerResponseSchema.safeParse(await res.json()).success).toBe(true);
    expect(h.logs.filter((l) => l.startsWith('evening recordCall'))).toEqual(['evening recordCall kind=db_failed']);
  });
});

describe('POST /evening/answers STT failures (AC-T37-6, AC-T37-7)', () => {
  it('(AC-T37-7) (TC-6) a resolve failure inserts a failed stt row, calls no adapter and records no provider_call', async () => {
    const notConfigured = setup({ noProvider: true });
    const res = await notConfigured.postJson();
    expect(res.status).toBe(503);
    expect(notConfigured.inserts).toHaveLength(1);
    expect(notConfigured.inserts[0]).toMatchObject({ status: 'failed', failure: { step: 'stt', attempt: 1 } });
    expect(notConfigured.calls).toHaveLength(0);
    expect(notConfigured.transcribe).not.toHaveBeenCalled();

    const paid = setup();
    paid.resolve.mockReturnValue(
      err({ kind: 'paid_not_allowed', provider: 'gemini-paid', capability: 'stt', message: 'needs consent', reason: 'no_consent' }),
    );
    const paidRes = await paid.postJson();
    expect(paidRes.status).toBe(403);
    expect((await errorOf(paidRes)).reason).toBe('no_consent');
    expect(paid.inserts[0]).toMatchObject({ status: 'failed', failure: { step: 'stt' } });
    expect(paid.calls).toHaveLength(0);
    expect(paid.transcribe).not.toHaveBeenCalled();
  });

  it('(AC-T37-6) (TC-8) each STT error and a transcript without timestamps inserts a failed row first, then answers with the original status', async () => {
    const cases: readonly { readonly stt: NonNullable<Opts['stt']>; readonly status: number }[] = [
      { stt: err(sttError('quota_exhausted')), status: 429 },
      { stt: err(sttError('timeout')), status: 504 },
      { stt: err(sttError('unavailable')), status: 502 },
      { stt: err(sttError('invalid_response')), status: 502 },
      { stt: ok<Transcript>({ text: 'x', language: 'en', durationMs: 1, provider: 'groq', model: 'whisper-large-v3-turbo', timing: 'none' }), status: 500 },
    ];
    for (const c of cases) {
      const h = setup({ stt: c.stt });
      const res = await h.postJson();
      expect(res.status).toBe(c.status);
      const body = await errorOf(res);
      expect(h.inserts).toHaveLength(1);
      const row = h.inserts[0];
      expect(row?.status).toBe('failed');
      if (row?.status !== 'failed') throw new Error('expected a failed row');
      expect(row.failure.step).toBe('stt');
      expect(row.failure.attempt).toBe(1);
      expect(row.failure.error).toEqual(body);
      expect(row.failure.failed_at).toMatch(/^2026-12-03T00:00:0\d\.\d{3}Z$/);
    }
  });

  it('(AC-T37-6) (TC-9) when the failed-row insert itself fails the answer is 500 db_failed with one log line', async () => {
    const dbFailed = err<AppError>({ kind: 'db_failed', message: 'insert evening_answer failed (42501)' });
    const sttFails = setup({ stt: err(sttError('timeout')), insert: Promise.resolve(dbFailed) });
    const res = await sttFails.postJson();
    expect(res.status).toBe(500);
    expect((await errorOf(res)).kind).toBe('db_failed');
    expect(sttFails.logs.filter((l) => l.startsWith('evening insert'))).toEqual(['evening insert kind=db_failed']);

    const sttOk = setup({ insert: Promise.resolve(dbFailed) });
    const res2 = await sttOk.postJson();
    expect(res2.status).toBe(500);
    expect((await errorOf(res2)).kind).toBe('db_failed');
    expect(sttOk.logs.filter((l) => l.startsWith('evening insert'))).toEqual(['evening insert kind=db_failed']);
  });

  it('(AC-T37-6) (TC-9) log lines hold no transcript, path, id or key', async () => {
    const h = setup({ insert: Promise.resolve(err<AppError>({ kind: 'db_failed', message: 'x' })), recordCall: Promise.resolve(err<AppError>({ kind: 'db_failed', message: 'x' })) });
    await h.postJson();
    const all = h.logs.join('\n');
    for (const secret of [SUB, UPLOAD, 'I led the team', 'evening/']) expect(all).not.toContain(secret);
  });
});

describe('POST /evening/answers idempotency (AC-T37-12)', () => {
  it('(AC-T37-12) (TC-15) a transcribed or diagnosed row at the same path answers 200 without download, STT or insert', async () => {
    for (const status of ['transcribed', 'diagnosed'] as const) {
      const h = setup({ existing: { status, id: OLD_ID, transcript: 'stored words' } });
      const res = await h.postJson();
      expect(res.status).toBe(200);
      expect(EveningAnswerResponseSchema.parse(await res.json())).toEqual({ answerId: OLD_ID, transcript: 'stored words' });
      for (const spy of [h.questionReadable, h.download, h.transcribe, h.insert]) expect(spy).not.toHaveBeenCalled();
    }
  });

  it('(AC-T37-12) (TC-16) a failed row at the same path answers 409 with that answerId, retryable false, and does nothing else', async () => {
    const h = setup({ existing: { status: 'failed', id: OLD_ID } });
    const res = await h.postJson();
    expect(res.status).toBe(409);
    const e = await errorOf(res);
    expect(e.kind).toBe('conflict');
    expect(e.retryable).toBe(false);
    expect(e.answerId).toBe(OLD_ID);
    expect(Object.keys(e).sort()).toEqual(['answerId', 'kind', 'message', 'retryable']);
    for (const spy of [h.questionReadable, h.download, h.transcribe, h.insert]) expect(spy).not.toHaveBeenCalled();
  });
});

describe('POST /evening/answers question and storage checks (AC-T37-13, AC-T37-14)', () => {
  it('(AC-T37-13) (TC-17) an unreadable question is 400 validation with path questionId, with no download or insert', async () => {
    const h = setup({ questionReadable: false });
    const res = await h.postJson();
    expect(res.status).toBe(400);
    const e = await errorOf(res);
    expect(e.kind).toBe('validation');
    expect(e.issues?.[0]?.path).toBe('questionId');
    for (const spy of [h.download, h.insert, h.transcribe]) expect(spy).not.toHaveBeenCalled();
  });

  it('(AC-T37-13) (TC-17) a readable question with kind no_script and no first answer is accepted', async () => {
    const h = setup();
    const res = await h.postJson({ uploadId: UPLOAD, questionId: QUESTION, kind: 'no_script' });
    expect(res.status).toBe(200);
    expect(h.inserts[0]).toMatchObject({ status: 'transcribed', kind: 'no_script' });
  });

  it('(AC-T37-14) (TC-18) a failed download inserts a failed upload row, answers 502 storage_failed op download, and skips STT', async () => {
    const h = setup({ download: Promise.resolve(err<AppError>({ kind: 'storage_failed', op: 'download', message: 'storage download failed' })) });
    const res = await h.postJson();
    expect(res.status).toBe(502);
    const e = await errorOf(res);
    expect(e.kind).toBe('storage_failed');
    expect(e.retryable).toBe(true);
    expect(h.inserts).toHaveLength(1);
    const row = h.inserts[0];
    expect(row).toMatchObject({ status: 'failed', audioPath: EXPECTED_PATH, failure: { step: 'upload', attempt: 1 } });
    expect(h.transcribe).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(0);
  });

  it('(AC-T37-14) (TC-19) 0 bytes and 5 MB + 1 are 400 validation with path audio, no row and no STT; exactly 5 MB is transcribed', async () => {
    for (const size of [0, EVENING_AUDIO_MAX_BYTES + 1]) {
      const h = setup({ download: Promise.resolve(ok(new Uint8Array(size))) });
      const res = await h.postJson();
      expect(res.status).toBe(400);
      const e = await errorOf(res);
      expect(e.kind).toBe('validation');
      expect(e.issues?.[0]?.path).toBe('audio');
      expect(h.inserts).toHaveLength(0);
      expect(h.transcribe).not.toHaveBeenCalled();
    }
    const exact = setup({ download: Promise.resolve(ok(new Uint8Array(EVENING_AUDIO_MAX_BYTES))) });
    expect((await exact.postJson()).status).toBe(200);
    expect(exact.transcribe).toHaveBeenCalledTimes(1);
  });
});
