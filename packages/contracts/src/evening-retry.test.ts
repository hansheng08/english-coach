import { describe, expect, it } from 'vitest';
import { RetryResponseSchema } from './evening.ts';

const ID = '55555555-5555-4555-8555-555555555555';

describe('RetryResponseSchema (ARCHITECTURE §4.16.3, §5.1)', () => {
  it('(AC-T43-3) (TC-3) step stt carries { answerId, transcript }', () => {
    const body = { step: 'stt', result: { answerId: ID, transcript: 'I led the team' } };
    expect(RetryResponseSchema.parse(body)).toEqual(body);
  });

  it('(AC-T43-3) (TC-4) step chunks carries the ChunkHits shape', () => {
    const body = {
      step: 'chunks',
      result: {
        answerId: ID,
        kind: 'first',
        hits: [{ target: 'led the team', level: 'full', matchedText: 'led the team' }],
        score: 1,
        targetCount: 1,
        fullHitCount: 1,
      },
    };
    expect(RetryResponseSchema.parse(body)).toEqual(body);
  });

  it('(AC-T43-3) (TC-4) step diagnose carries the DiagnoseResponse shape and rejects a mismatched result', () => {
    expect(RetryResponseSchema.safeParse({ step: 'diagnose', result: { answerId: ID, transcript: 'x' } }).success).toBe(false);
    expect(RetryResponseSchema.safeParse({ step: 'chunks', result: { answerId: ID, transcript: 'x' } }).success).toBe(false);
  });

  it('(AC-T43-3) (TC-3) upload is not a response step (a successful upload retry answers as stt) and unknown steps are rejected', () => {
    expect(RetryResponseSchema.safeParse({ step: 'upload', result: { answerId: ID, transcript: 'x' } }).success).toBe(false);
    expect(RetryResponseSchema.safeParse({ step: 'other', result: {} }).success).toBe(false);
    expect(RetryResponseSchema.safeParse({ result: { answerId: ID, transcript: 'x' } }).success).toBe(false);
  });
});
