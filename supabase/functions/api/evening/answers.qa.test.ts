import {
  AnswerIdSchema,
  ApiErrorBodySchema,
  err,
  EVENING_AUDIO_MAX_BYTES,
  NtdSchema,
  ok,
  QuestionIdSchema,
  type AppError,
  type ProviderError,
  type ProviderId,
  type SttProvider,
  type Transcript,
} from '@english-coach/contracts';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../../_shared/db/auth.ts';
import type { AnswerInsert, EveningStore, ExistingAnswer } from '../../_shared/db/evening-store.ts';
import type { ProviderCallRecord } from '../../_shared/db/provider-call.ts';
import { makeTestSettingsStore } from '../../_shared/db/test/fakes.ts';
import { createRegistry } from '../../_shared/providers/registry.ts';
import { createRouter } from '../router.ts';
import { makeTestEveningStore, makeTestRouteDeps, makeTestRouterDeps } from '../test/route-deps.ts';
import { EVENING_STT_PROMPT, EVENING_STT_TIMEOUT_MS } from './stt-prompt.ts';

// QA probes for T-037a POST /evening/answers (AC-T37-4..8, AC-T37-11..14). Fakes only; low-entropy ids and tokens.
const SUB = '00000000-0000-4000-8000-000000000037';
const CLAIMS: TokenClaims = { role: 'authenticated', sub: SUB, is_anonymous: false };
const UPLOAD = '00000000-0000-4000-8000-0000000000a1';
const QUESTION = QuestionIdSchema.parse('00000000-0000-4000-8000-0000000000b2');
const NEW_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-0000000000c3');
const OLD_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-0000000000d4');
const PATH = `${SUB}/evening/${UPLOAD}.webm`;
const HEADERS = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };
const T0 = Date.UTC(2026, 11, 5, 12, 0, 0);

const WORDS: Extract<Transcript, { readonly timing: 'words' }> = {
  text: 'we shipped it on time',
  language: 'en',
  durationMs: 9000,
  provider: 'groq',
  model: 'whisper-large-v3-turbo',
  timing: 'words',
  // Middle word ends last: duration must still be last.endMs - first.startMs in array order (500 - 100 = 400).
  words: [
    { word: 'we', startMs: 100, endMs: 200, confidence: null },
    { word: 'shipped', startMs: 300, endMs: 9000, confidence: null },
    { word: 'it', startMs: 400, endMs: 500, confidence: null },
  ],
};

const providerError = (kind: 'quota_exhausted' | 'timeout' | 'unavailable' | 'invalid_response', provider: ProviderId = 'groq'): ProviderError =>
  kind === 'quota_exhausted'
    ? { kind, provider, capability: 'stt', message: 'qa quota', retryAfterSec: 30 }
    : { kind, provider, capability: 'stt', message: `qa ${kind}` };

type Opts = {
  readonly existing?: ExistingAnswer | null;
  readonly readable?: boolean;
  readonly bytes?: Uint8Array;
  readonly downloadError?: AppError;
  readonly stt?: Awaited<ReturnType<SttProvider['transcribe']>>;
  readonly insertError?: AppError;
  readonly recordError?: AppError;
  readonly sttProviderId?: ProviderId;
  readonly settings?: unknown;
  readonly used?: number;
  readonly noProvider?: boolean;
  readonly step?: number;
};

function setup(o: Opts = {}) {
  const id = o.sttProviderId ?? 'groq';
  const transcribe = vi.fn<SttProvider['transcribe']>(() => Promise.resolve(o.stt ?? ok(WORDS)));
  const adapter: SttProvider = { id, capability: 'stt', tier: 'free', displayName: 'QA', transcribe };
  const registry = createRegistry({ providers: o.noProvider === true ? [] : [adapter], env: () => undefined });
  const resolve = vi.spyOn(registry, 'resolve');
  const inserts: AnswerInsert[] = [];
  const calls: ProviderCallRecord[] = [];
  const logs: string[] = [];
  const found: string[] = [];
  const questions: string[] = [];
  const downloads: string[] = [];
  const bytes = o.bytes ?? new Uint8Array(2048).fill(3);
  const store: EveningStore = makeTestEveningStore({
    findByPath: (p) => {
      found.push(p);
      return Promise.resolve(ok<ExistingAnswer | null>(o.existing ?? null));
    },
    questionReadable: (q) => {
      questions.push(q);
      return Promise.resolve(ok(o.readable ?? true));
    },
    download: (p) => {
      downloads.push(p);
      return Promise.resolve(o.downloadError === undefined ? ok(bytes) : err(o.downloadError));
    },
    insert: (row) => {
      inserts.push(row);
      return Promise.resolve(o.insertError === undefined ? ok(NEW_ID) : err(o.insertError));
    },
    recordCall: (r) => {
      calls.push(r);
      return Promise.resolve(o.recordError === undefined ? ok(null) : err(o.recordError));
    },
  });
  const storeFactory = vi.fn(() => store);
  const paidUsage = vi.fn(() => Promise.resolve(ok(NtdSchema.parse(o.used ?? 0))));
  const read = vi.fn(() => Promise.resolve(ok({ settings: o.settings ?? {}, slotStart: {} })));
  let tick = 0;
  const step = o.step ?? 1000;
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(CLAIMS)) }),
      routeDeps: ok(
        makeTestRouteDeps({
          now: () => new Date(T0 + step * tick++),
          providers: registry,
          eveningStore: storeFactory,
          settingsStore: () => makeTestSettingsStore({ read, paidUsageThisMonthNtd: paidUsage }),
          log: (line) => logs.push(line),
        }),
      ),
    }),
  );
  const post = (body: string) => handle(new Request('https://example.test/functions/v1/api/evening/answers', { method: 'POST', headers: HEADERS, body }));
  const postJson = (value: unknown = { uploadId: UPLOAD, questionId: QUESTION, kind: 'first' }) => post(JSON.stringify(value));
  return { post, postJson, transcribe, resolve, inserts, calls, logs, found, questions, downloads, bytes, paidUsage, read, storeFactory };
}

async function errorOf(res: Response) {
  return ApiErrorBodySchema.parse(await res.json()).error;
}

const LOG_LINE = /^evening (insert|recordCall) kind=[a-z_]+$/;
/** failed_at must be an ISO string read from deps.now() (the fake clock ticks whole seconds from T0). */
const FROM_FAKE_NOW = /^2026-12-05T12:00:0\d\.000Z$/;

describe('T-037a QA: request validation (AC-T37-11)', () => {
  it('(QA-T37-1) (AC-T37-11) a non-uuid questionId, a path-like uploadId, JSON null/array/string and a missing kind are 400 validation with no store call', async () => {
    const h = setup();
    const bodies = [
      JSON.stringify({ uploadId: UPLOAD, questionId: 'not-a-uuid', kind: 'first' }),
      JSON.stringify({ uploadId: `../${SUB}/evening/x`, questionId: QUESTION, kind: 'first' }),
      JSON.stringify({ uploadId: UPLOAD, questionId: QUESTION }),
      JSON.stringify({ uploadId: UPLOAD, questionId: QUESTION, kind: 'FIRST' }),
      'null',
      '[]',
      '"text"',
      '',
    ];
    for (const b of bodies) {
      const res = await h.post(b);
      expect(res.status).toBe(400);
      const e = await errorOf(res);
      expect(e.kind).toBe('validation');
      expect(e.retryable).toBe(false);
    }
    expect(h.found).toHaveLength(0);
    expect(h.questions).toHaveLength(0);
    expect(h.downloads).toHaveLength(0);
    expect(h.inserts).toHaveLength(0);
    expect(h.transcribe).not.toHaveBeenCalled();
    expect(h.resolve).not.toHaveBeenCalled();
  });

  it('(QA-T37-2) (AC-T37-11) (AC-T37-12) the idempotency lookup and the download both use exactly <user>/evening/<uploadId>.webm, whatever path fields the body carries', async () => {
    const h = setup();
    const res = await h.postJson({ uploadId: UPLOAD, questionId: QUESTION, kind: 'first', path: 'x/evening/y.webm', audioPath: 'z', audio_path: 'w', userId: OLD_ID });
    expect(res.status).toBe(200);
    expect(h.found).toEqual([PATH]);
    expect(h.downloads).toEqual([PATH]);
    expect(h.questions).toEqual([QUESTION]);
    expect(h.inserts.map((r) => r.audioPath)).toEqual([PATH]);
  });
});

describe('T-037a QA: idempotency (AC-T37-12)', () => {
  it('(QA-T37-3) (AC-T37-12) an existing transcribed/diagnosed row answers exactly { answerId, transcript } with no settings read, resolve or provider_call', async () => {
    for (const status of ['transcribed', 'diagnosed'] as const) {
      const h = setup({ existing: { status, id: OLD_ID, transcript: 'stored answer' } });
      const res = await h.postJson({ uploadId: UPLOAD, questionId: QUESTION, kind: 'no_script' });
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toContain('application/json');
      expect(await res.json()).toStrictEqual({ answerId: OLD_ID, transcript: 'stored answer' });
      expect(h.questions).toHaveLength(0);
      expect(h.downloads).toHaveLength(0);
      expect(h.inserts).toHaveLength(0);
      expect(h.calls).toHaveLength(0);
      expect(h.resolve).not.toHaveBeenCalled();
      expect(h.paidUsage).not.toHaveBeenCalled();
    }
  });

  it('(QA-T37-4) (AC-T37-12) (AC-T37-15) an existing failed row is 409 with exactly kind, message, retryable false and that answerId; nothing else happens', async () => {
    const h = setup({ existing: { status: 'failed', id: OLD_ID } });
    const res = await h.postJson();
    expect(res.status).toBe(409);
    const raw = (await res.json()) as { error: Record<string, unknown> };
    expect(Object.keys(raw)).toEqual(['error']);
    expect(Object.keys(raw.error).sort()).toEqual(['answerId', 'kind', 'message', 'retryable']);
    expect(raw.error).toMatchObject({ kind: 'conflict', retryable: false, answerId: OLD_ID });
    expect(typeof raw.error.message).toBe('string');
    expect(h.questions).toHaveLength(0);
    expect(h.downloads).toHaveLength(0);
    expect(h.inserts).toHaveLength(0);
    expect(h.calls).toHaveLength(0);
    expect(h.resolve).not.toHaveBeenCalled();
  });
});

describe('T-037a QA: question and audio checks (AC-T37-13, AC-T37-14)', () => {
  it('(QA-T37-5) (AC-T37-13) an unreadable question is 400 with exactly one issue at questionId, after the lookup and before any download, row or STT', async () => {
    const h = setup({ readable: false });
    const res = await h.postJson();
    expect(res.status).toBe(400);
    const e = await errorOf(res);
    expect(e.kind).toBe('validation');
    expect(e.issues?.map((i) => i.path)).toEqual(['questionId']);
    expect(h.found).toEqual([PATH]);
    expect(h.questions).toEqual([QUESTION]);
    expect(h.downloads).toHaveLength(0);
    expect(h.inserts).toHaveLength(0);
    expect(h.calls).toHaveLength(0);
    expect(h.resolve).not.toHaveBeenCalled();
  });

  it('(QA-T37-6) (AC-T37-14) a failed download writes a failed upload row with the request fields and the same error as the 502 body, then skips STT', async () => {
    const h = setup({ downloadError: { kind: 'storage_failed', op: 'download', message: 'storage download failed' } });
    const res = await h.postJson({ uploadId: UPLOAD, questionId: QUESTION, kind: 'no_script' });
    expect(res.status).toBe(502);
    const e = await errorOf(res);
    expect(e).toMatchObject({ kind: 'storage_failed', retryable: true });
    expect(h.inserts).toEqual([
      {
        status: 'failed',
        questionId: QUESTION,
        kind: 'no_script',
        audioPath: PATH,
        failure: { step: 'upload', error: e, failed_at: new Date(T0).toISOString(), attempt: 1 },
      },
    ]);
    expect(h.transcribe).not.toHaveBeenCalled();
    expect(h.resolve).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(0);
  });

  it('(QA-T37-7) (AC-T37-14) (AC-T37-6) when the failed upload row cannot be written the answer is 500 db_failed with exactly one log line', async () => {
    const h = setup({
      downloadError: { kind: 'storage_failed', op: 'download', message: 'storage download failed' },
      insertError: { kind: 'db_failed', message: 'insert evening_answer failed (23514)' },
    });
    const res = await h.postJson();
    expect(res.status).toBe(500);
    expect((await errorOf(res)).kind).toBe('db_failed');
    expect(h.logs).toEqual(['evening insert kind=db_failed']);
  });

  it('(QA-T37-8) (AC-T37-14) 1 byte and exactly 5 MB are transcribed; 0 bytes and 5 MB + 1 are 400 at audio with no row, resolve or STT', async () => {
    for (const size of [1, EVENING_AUDIO_MAX_BYTES]) {
      const h = setup({ bytes: new Uint8Array(size) });
      expect((await h.postJson()).status).toBe(200);
      expect(h.transcribe).toHaveBeenCalledTimes(1);
    }
    for (const size of [0, EVENING_AUDIO_MAX_BYTES + 1]) {
      const h = setup({ bytes: new Uint8Array(size) });
      const res = await h.postJson();
      expect(res.status).toBe(400);
      const e = await errorOf(res);
      expect(e.kind).toBe('validation');
      expect(e.issues?.map((i) => i.path)).toEqual(['audio']);
      expect(h.inserts).toHaveLength(0);
      expect(h.resolve).not.toHaveBeenCalled();
      expect(h.transcribe).not.toHaveBeenCalled();
      expect(h.calls).toHaveLength(0);
    }
  });
});

describe('T-037a QA: STT call, success row and provider_call (AC-T37-4, AC-T37-5, AC-T37-7)', () => {
  it('(QA-T37-9) (AC-T37-4) (AC-T37-5) the stored stt setting and the paid usage reach resolve; the adapter id is stored; the very same bytes and the four options reach transcribe', async () => {
    const h = setup({ settings: { stt: { provider: 'gemini' } }, sttProviderId: 'gemini', used: 777 });
    const res = await h.postJson();
    expect(res.status).toBe(200);
    expect(h.resolve).toHaveBeenCalledTimes(1);
    const [cap, pick, used] = h.resolve.mock.calls[0] ?? [];
    expect(cap).toBe('stt');
    expect(pick).toMatchObject({ stt: { provider: 'gemini' } });
    expect(used).toBe(777);
    expect(h.transcribe).toHaveBeenCalledTimes(1);
    const [audio, options] = h.transcribe.mock.calls[0] ?? [];
    if (audio?.format !== 'webm-opus') throw new Error('expected a webm-opus payload');
    expect(audio.bytes).toBe(h.bytes);
    expect(options).toStrictEqual({ language: 'en', wordTimestamps: true, prompt: EVENING_STT_PROMPT, timeoutMs: EVENING_STT_TIMEOUT_MS });
    expect(h.inserts[0]).toMatchObject({ status: 'transcribed', sttProvider: 'gemini' });
    expect(h.calls[0]).toMatchObject({ provider: 'gemini', capability: 'stt' });
  });

  it('(QA-T37-10) (AC-T37-5) the transcribed row is exactly the decided columns; speech duration follows array order; the body is exactly { answerId, transcript }', async () => {
    const h = setup();
    const res = await h.postJson({ uploadId: UPLOAD, questionId: QUESTION, kind: 'no_script' });
    expect(res.status).toBe(200);
    expect(await res.json()).toStrictEqual({ answerId: NEW_ID, transcript: 'we shipped it on time' });
    expect(h.inserts).toStrictEqual([
      {
        status: 'transcribed',
        questionId: QUESTION,
        kind: 'no_script',
        audioPath: PATH,
        transcript: 'we shipped it on time',
        wordTimings: WORDS.words,
        speechDurationMs: 400,
        sttProvider: 'groq',
      },
    ]);
  });

  it('(QA-T37-11) (AC-T37-7) latency is the difference of the two now() reads around transcribe; one provider_call per transcribe, including a words-less transcript', async () => {
    const good = setup({ step: 1000 });
    await good.postJson();
    expect(good.calls).toStrictEqual([{ capability: 'stt', provider: 'groq', model: 'whisper-large-v3-turbo', tier: 'free', errorKind: null, latencyMs: 1000 }]);

    const slow = setup({ step: 7000 });
    await slow.postJson();
    expect(slow.calls.map((c) => c.latencyMs)).toEqual([7000]);

    const none = setup({ stt: ok<Transcript>({ text: 'x', language: 'en', durationMs: 1, provider: 'groq', model: 'whisper-large-v3-turbo', timing: 'none' }) });
    expect((await none.postJson()).status).toBe(500);
    expect(none.calls).toHaveLength(1);
    expect(none.inserts).toHaveLength(1);

    const quota = setup({ stt: err(providerError('quota_exhausted')) });
    expect((await quota.postJson()).status).toBe(429);
    expect(quota.calls).toStrictEqual([{ capability: 'stt', provider: 'groq', model: null, tier: 'free', errorKind: 'quota_exhausted', latencyMs: 1000 }]);
  });
});

describe('T-037a QA: STT failures (AC-T37-6)', () => {
  it('(QA-T37-12) (AC-T37-6) not_configured writes a failed stt row with the request fields, the same error as the 503 body and failed_at from now()', async () => {
    const h = setup({ noProvider: true });
    const res = await h.postJson({ uploadId: UPLOAD, questionId: QUESTION, kind: 'no_script' });
    expect(res.status).toBe(503);
    const e = await errorOf(res);
    expect(e.kind).toBe('not_configured');
    expect(h.inserts).toHaveLength(1);
    const row = h.inserts[0];
    if (row?.status !== 'failed') throw new Error('expected a failed row');
    const { failure, ...rest } = row;
    expect(rest).toStrictEqual({ status: 'failed', questionId: QUESTION, kind: 'no_script', audioPath: PATH });
    expect(failure.failed_at).toMatch(FROM_FAKE_NOW);
    expect({ ...failure, failed_at: '' }).toStrictEqual({ step: 'stt', error: e, failed_at: '', attempt: 1 });
    expect(h.calls).toHaveLength(0);
  });

  it('(QA-T37-13) (AC-T37-6) quota keeps retryAfterSec in both the row and the 429 body; each STT error is inserted before answering with its own status', async () => {
    const cases = [
      { kind: 'quota_exhausted', status: 429 },
      { kind: 'timeout', status: 504 },
      { kind: 'unavailable', status: 502 },
      { kind: 'invalid_response', status: 502 },
    ] as const;
    for (const c of cases) {
      const h = setup({ stt: err(providerError(c.kind)) });
      const res = await h.postJson();
      expect(res.status).toBe(c.status);
      const e = await errorOf(res);
      expect(e.kind).toBe(c.kind);
      expect(h.inserts).toHaveLength(1);
      const row = h.inserts[0];
      if (row?.status !== 'failed') throw new Error('expected a failed row');
      expect(row.failure.failed_at).toMatch(FROM_FAKE_NOW);
      expect({ ...row.failure, failed_at: '' }).toStrictEqual({ step: 'stt', error: e, failed_at: '', attempt: 1 });
      if (c.kind === 'quota_exhausted') expect(e.retryAfterSec).toBe(30);
    }
  });

  it('(QA-T37-14) (AC-T37-6) (AC-T37-7) every log line on every failure path is one of the two fixed shapes and carries no id, path or text', async () => {
    const dbFailed: AppError = { kind: 'db_failed', message: `insert failed ${PATH}` };
    const runs = [
      setup({ stt: err(providerError('timeout')), insertError: dbFailed, recordError: dbFailed }),
      setup({ insertError: dbFailed, recordError: dbFailed }),
      setup({ noProvider: true, insertError: dbFailed }),
      setup({ downloadError: { kind: 'storage_failed', op: 'download', message: 'x' }, insertError: dbFailed }),
    ];
    for (const h of runs) {
      const res = await h.postJson();
      expect(res.status).toBe(500);
      expect((await errorOf(res)).kind).toBe('db_failed');
    }
    const all = runs.flatMap((h) => h.logs);
    expect(all.length).toBeGreaterThan(0);
    for (const line of all) {
      expect(line).toMatch(LOG_LINE);
      for (const leak of [SUB, UPLOAD, QUESTION, NEW_ID, 'evening/', 'shipped']) expect(line).not.toContain(leak);
    }
    expect(runs[0]?.logs).toEqual(['evening recordCall kind=db_failed', 'evening insert kind=db_failed']);
  });
});

describe('T-037a QA: auth (AC-T37-8)', () => {
  it('(QA-T37-15) (AC-T37-8) a request without Authorization is 401 and never builds the evening store or reads settings', async () => {
    const h = setup();
    const handle = createRouter(
      makeTestRouterDeps({
        auth: ok({ verifyToken: () => Promise.resolve(err<AppError>({ kind: 'unauthenticated', message: 'bad token' })) }),
        routeDeps: ok(makeTestRouteDeps({ eveningStore: h.storeFactory })),
      }),
    );
    for (const headers of [{ 'Content-Type': 'application/json' }, HEADERS]) {
      const res = await handle(
        new Request('https://example.test/functions/v1/api/evening/answers', {
          method: 'POST',
          headers,
          body: JSON.stringify({ uploadId: UPLOAD, questionId: QUESTION, kind: 'first' }),
        }),
      );
      expect(res.status).toBe(401);
    }
    expect(h.storeFactory).not.toHaveBeenCalled();
    expect(h.transcribe).not.toHaveBeenCalled();
  });
});

describe('T-037a QA: STT prompt constant (AC-T37-1)', () => {
  it('(QA-T37-31) (AC-T37-1) EVENING_STT_PROMPT equals the backticked text of the ARCHITECTURE §5.7.2 line, byte for byte; the timeout is 25 000 ms', () => {
    const arch = readFileSync(new URL('../../../../docs/ARCHITECTURE.md', import.meta.url), 'utf8');
    const line = arch.split('\n').find((l) => l.includes('內容由本節定') && l.includes('`'));
    const quoted = /`([^`]+)`\s*$/.exec(line ?? '')?.[1];
    expect(quoted).toBeDefined();
    expect(EVENING_STT_PROMPT).toBe(quoted);
    expect(EVENING_STT_TIMEOUT_MS).toBe(25_000);
  });
});
