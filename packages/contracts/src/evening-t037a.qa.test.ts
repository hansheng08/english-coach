import { describe, expect, it } from 'vitest';
import { APP_ERROR_KINDS, ApiErrorBodySchema, httpStatusOf, isRetryable, toApiErrorBody, type AppError } from './errors.ts';
import { EVENING_AUDIO_MAX_BYTES, EveningAnswerRequestSchema, EveningAnswerResponseSchema } from './evening.ts';
import { AnswerIdSchema } from './ids.ts';

// QA probes for T-037a contracts (AC-T37-11, AC-T37-14, AC-T37-15). Low-entropy ids.
const ID = '00000000-0000-4000-8000-000000000037';
const ANSWER = AnswerIdSchema.parse('00000000-0000-4000-8000-0000000000c3');

describe('T-037a QA: request and response schemas (AC-T37-11, AC-T37-14)', () => {
  it('(QA-T37-23) (AC-T37-11) the request keeps exactly uploadId, questionId and kind; non-uuid ids, other kinds and missing fields fail', () => {
    const parsed = EveningAnswerRequestSchema.parse({ uploadId: ID, questionId: ID, kind: 'no_script', path: 'x', audioPath: 'y', userId: ID });
    expect(Object.keys(parsed).sort()).toEqual(['kind', 'questionId', 'uploadId']);
    const bad: readonly unknown[] = [
      { uploadId: ID, questionId: 'q-1', kind: 'first' },
      { uploadId: `${ID}/../x`, questionId: ID, kind: 'first' },
      { uploadId: ID, questionId: ID, kind: 'second' },
      { uploadId: ID, questionId: ID, kind: 'First' },
      { uploadId: ID, kind: 'first' },
      { uploadId: ID, questionId: ID },
      null,
      [],
    ];
    for (const b of bad) expect(EveningAnswerRequestSchema.safeParse(b).success).toBe(false);
  });

  it('(QA-T37-24) (AC-T37-14) (AC-T37-5) the size limit is 5 MiB and the response keeps exactly answerId and transcript (an empty transcript is allowed)', () => {
    expect(EVENING_AUDIO_MAX_BYTES).toBe(5 * 1024 * 1024);
    const r = EveningAnswerResponseSchema.parse({ answerId: ID, transcript: '', extra: 1 });
    expect(Object.keys(r).sort()).toEqual(['answerId', 'transcript']);
    expect(EveningAnswerResponseSchema.safeParse({ answerId: ID }).success).toBe(false);
  });
});

describe('T-037a QA: conflict answerId in the error contract (AC-T37-15)', () => {
  it('(QA-T37-25) (AC-T37-15) answerId survives a JSON round trip through ApiErrorBodySchema; a conflict without it has exactly kind, message, retryable', () => {
    const withId: AppError = { kind: 'conflict', entity: 'answer', message: 'm', answerId: ANSWER };
    const round = ApiErrorBodySchema.parse(JSON.parse(JSON.stringify(toApiErrorBody(withId))));
    expect(round.error.answerId).toBe(ANSWER);
    const without: AppError = { kind: 'conflict', entity: 'answer', message: 'm' };
    const body = JSON.parse(JSON.stringify(toApiErrorBody(without))) as { error: Record<string, unknown> };
    expect(Object.keys(body.error).sort()).toEqual(['kind', 'message', 'retryable']);
  });

  it('(QA-T37-26) (AC-T37-15) answerId changes neither the 409 status nor retryable false, and the kind list stays the same 18 kinds', () => {
    const a: AppError = { kind: 'conflict', entity: 'answer', message: 'm', answerId: ANSWER };
    const b: AppError = { kind: 'conflict', entity: 'answer', message: 'm' };
    expect([httpStatusOf(a), httpStatusOf(b)]).toEqual([409, 409]);
    expect([isRetryable(a), isRetryable(b)]).toEqual([false, false]);
    expect(new Set(APP_ERROR_KINDS).size).toBe(18);
    expect(APP_ERROR_KINDS).toContain('conflict');
  });
});
