import {
  AnswerIdSchema,
  NtdSchema,
  ok,
  QuestionIdSchema,
  StoragePathSchema,
  type AnswerFailure,
  type SttProvider,
  type Transcript,
} from '@english-coach/contracts';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createRouter } from '../../api/router.ts';
import { makeTestEveningStore, makeTestRouteDeps, makeTestRouterDeps } from '../../api/test/route-deps.ts';
import type { TokenClaims } from '../db/auth.ts';
import type { AnswerInsert, RetryRow, RetryWrite } from '../db/evening-store.ts';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import { makeTestSettingsStore } from '../db/test/fakes.ts';
import { createRegistry } from '../providers/registry.ts';
import { transcribeAnswerAudio } from './steps.ts';

const SUB = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: SUB, is_anonymous: false };
const UPLOAD = '44444444-4444-4444-8444-444444444444';
const ID = AnswerIdSchema.parse('55555555-5555-4555-8555-555555555555');
const QUESTION = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');
const AUDIO = StoragePathSchema.parse(`${SUB}/evening/${UPLOAD}.webm`);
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

const FAILURE: AnswerFailure = {
  step: 'stt',
  error: { kind: 'unavailable', message: 'down', retryable: true },
  failed_at: '2026-12-17T00:00:00.000Z',
  attempt: 1,
};
const RETRY_ROW: RetryRow = {
  id: ID,
  questionId: QUESTION,
  kind: 'first',
  status: 'failed',
  transcript: null,
  wordTimings: null,
  speechDurationMs: null,
  sttProvider: null,
  diagnosis: null,
  upgradeChunks: null,
  llmModel: null,
  failure: FAILURE,
  audioPath: AUDIO,
};

/** 同一個假 STT、同一份設定，各打一次原端點與 /retry，回傳假依賴看到的東西。 */
async function runBoth() {
  const transcribe = vi.fn<SttProvider['transcribe']>(() => Promise.resolve(ok(TRANSCRIPT)));
  const fake: SttProvider = { id: 'groq', capability: 'stt', tier: 'free', displayName: 'Fake', transcribe };
  const registry = createRegistry({ providers: [fake], env: () => undefined });
  const inserts: AnswerInsert[] = [];
  const completes: RetryWrite[] = [];
  const calls: ProviderCallRecord[] = [];
  const store = makeTestEveningStore({
    findByPath: () => Promise.resolve(ok(null)),
    questionReadable: () => Promise.resolve(ok(true)),
    download: () => Promise.resolve(ok(new Uint8Array(1000))),
    insert: (row) => {
      inserts.push(row);
      return Promise.resolve(ok(ID));
    },
    recordCall: (r) => {
      calls.push(r);
      return Promise.resolve(ok(null));
    },
    readRetryAnswer: () => Promise.resolve(ok(RETRY_ROW)),
    completeRetry: (_id, write) => {
      completes.push(write);
      return Promise.resolve(ok(true));
    },
  });
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(
        makeTestRouteDeps({
          providers: registry,
          eveningStore: () => store,
          settingsStore: () => makeTestSettingsStore({ paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(0))) }),
        }),
      ),
    }),
  );
  const answers = await handle(
    new Request('https://example.test/functions/v1/api/evening/answers', {
      method: 'POST',
      headers: bearer,
      body: JSON.stringify({ uploadId: UPLOAD, questionId: QUESTION, kind: 'first' }),
    }),
  );
  const retry = await handle(new Request(`https://example.test/functions/v1/api/retry/${ID}`, { method: 'POST', headers: bearer }));
  return { transcribe, inserts, completes, calls, answers, retry };
}

describe('shared evening steps (AC-T43-6)', () => {
  it('(AC-T43-6) (TC-7) the original endpoint and /retry transcribe through the same step: same provider call, same record, same fields', async () => {
    const r = await runBoth();
    expect(r.answers.status).toBe(200);
    expect(r.retry.status).toBe(200);
    expect(r.transcribe).toHaveBeenCalledTimes(2);
    expect(r.transcribe.mock.calls[0]).toEqual(r.transcribe.mock.calls[1]);
    expect(r.calls).toHaveLength(2);
    expect(r.calls[0]).toEqual({ ...r.calls[1], latencyMs: r.calls[0]?.latencyMs });

    const inserted = r.inserts[0];
    const completed = r.completes[0];
    expect(inserted?.status).toBe('transcribed');
    expect(completed?.step).toBe('stt');
    if (inserted?.status !== 'transcribed' || completed?.step !== 'stt') throw new Error('unexpected write shape');
    expect({ ...completed, step: undefined }).toEqual({
      step: undefined,
      transcript: inserted.transcript,
      wordTimings: inserted.wordTimings,
      speechDurationMs: inserted.speechDurationMs,
      sttProvider: inserted.sttProvider,
    });
    expect(await r.answers.json()).toEqual({ answerId: ID, transcript: 'I led the team' });
    expect(await r.retry.json()).toEqual({ step: 'stt', result: { answerId: ID, transcript: 'I led the team' } });
  });

  it('(AC-T43-6) (TC-7) the four callers import the step functions from _shared/evening/steps.ts and none re-implements them', () => {
    const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
    for (const rel of ['../../api/evening/answers.ts', '../../api/evening/diagnose.ts', '../../api/evening/chunks.ts', '../../api/retry.ts']) {
      const source = read(rel);
      expect(source, rel).toContain("_shared/evening/steps.ts'");
      expect(source, rel).not.toContain('.resolve(');
      expect(source, rel).not.toContain('.transcribe(');
      expect(source, rel).not.toContain('detectChunkHits(');
    }
    expect(read('./steps.ts')).toContain('paidUsageThisMonthNtd');
  });

  it('(AC-T43-6) (TC-7) transcribeAnswerAudio without word timings fails as internal and asks the caller to record it', async () => {
    const plainText: Transcript = { text: 'hello', language: 'en', timing: 'none', durationMs: 1000, provider: 'groq', model: 'whisper-large-v3-turbo' };
    const fake: SttProvider = {
      id: 'groq',
      capability: 'stt',
      tier: 'free',
      displayName: 'Fake',
      transcribe: () => Promise.resolve(ok(plainText)),
    };
    const result = await transcribeAnswerAudio(
      {
        now: () => new Date('2026-12-17T00:00:00Z'),
        store: makeTestEveningStore({ recordCall: () => Promise.resolve(ok(null)) }),
        settings: makeTestSettingsStore(),
        providers: createRegistry({ providers: [fake], env: () => undefined }),
        log: () => undefined,
      },
      new Uint8Array(10),
      { prompt: 'p', timeoutMs: 1000 },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.record).toBe(true);
      expect(result.error.error.kind).toBe('internal');
    }
  });
});
