import { describe, expect, it } from 'vitest';
import { APP_ERROR_KINDS, ApiErrorBodySchema, httpStatusOf, isRetryable, toApiErrorBody, type AppError } from './errors.ts';
import { AnswerIdSchema } from './ids.ts';

const ANSWER = AnswerIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');

describe('conflict answerId (ARCHITECTURE §4.16.0, §5.0.4)', () => {
  it('(AC-T37-15) (TC-20) a conflict with answerId keeps it in the body and passes the schema', () => {
    const e: AppError = { kind: 'conflict', entity: 'answer', message: 'answer already failed', answerId: ANSWER };
    const body = toApiErrorBody(e);
    expect(body).toEqual({ error: { kind: 'conflict', message: 'answer already failed', retryable: false, answerId: ANSWER } });
    expect(ApiErrorBodySchema.safeParse(body).success).toBe(true);
    expect(JSON.stringify(body)).not.toContain('entity');
    expect(httpStatusOf(e)).toBe(409);
    expect(isRetryable(e)).toBe(false);
  });

  it('(AC-T37-15) (TC-20) a conflict without answerId, and other kinds, never output answerId', () => {
    const plain: AppError = { kind: 'conflict', entity: 'card', message: 'card state changed' };
    expect(toApiErrorBody(plain)).toEqual({ error: { kind: 'conflict', message: 'card state changed', retryable: false } });
    const samples: readonly AppError[] = [
      { kind: 'db_failed', message: 'x' },
      { kind: 'storage_failed', op: 'download', message: 'x' },
      { kind: 'not_found', entity: 'answer', message: 'x' },
      { kind: 'validation', message: 'x', issues: [{ path: 'a', message: 'b' }] },
      { kind: 'timeout', provider: 'groq', capability: 'stt', message: 'x' },
      { kind: 'internal', message: 'x' },
    ];
    for (const s of samples) expect(toApiErrorBody(s).error).not.toHaveProperty('answerId');
  });

  it('(AC-T37-15) (TC-20) the schema rejects a non-uuid answerId and the error kinds are unchanged', () => {
    const bad = { error: { kind: 'conflict', message: 'm', retryable: false, answerId: 'nope' } };
    expect(ApiErrorBodySchema.safeParse(bad).success).toBe(false);
    expect(APP_ERROR_KINDS).toHaveLength(18);
  });
});
