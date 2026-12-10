import { describe, expect, it } from 'vitest';
import { ShadowAttemptMetaSchema, ShadowResultSchema } from './shadow.ts';

const result = {
  recognizedText: 'hello world',
  accuracy: 1,
  speedRatio: 1,
  pronScore: 82,
  passed: true,
  scoring: 'azure',
  meta: { sttProvider: 'azure-speech', pronProvider: 'azure-speech' },
};

describe('ShadowAttemptMetaSchema (AC-T30-1)', () => {
  it('(AC-T30-1) (TC-2) accepts planDate and itemIndex 0..4', () => {
    expect(ShadowAttemptMetaSchema.safeParse({ planDate: '2026-11-27', itemIndex: 0 }).success).toBe(true);
    expect(ShadowAttemptMetaSchema.safeParse({ planDate: '2026-11-27', itemIndex: 4 }).success).toBe(true);
  });

  it('(AC-T30-1) (TC-2) rejects itemIndex out of range, bad planDate and extra keys', () => {
    expect(ShadowAttemptMetaSchema.safeParse({ planDate: '2026-11-27', itemIndex: 5 }).success).toBe(false);
    expect(ShadowAttemptMetaSchema.safeParse({ planDate: '2026-11-27', itemIndex: 1.5 }).success).toBe(false);
    expect(ShadowAttemptMetaSchema.safeParse({ planDate: '11/27', itemIndex: 1 }).success).toBe(false);
    const extra = ShadowAttemptMetaSchema.safeParse({ planDate: '2026-11-27', itemIndex: 1, userId: 'x' });
    expect(extra.success).toBe(false);
  });
});

describe('ShadowResultSchema (AC-T30-4, AC-T30-6)', () => {
  it('(AC-T30-4) (TC-6) accepts a scored result', () => {
    expect(ShadowResultSchema.safeParse(result).success).toBe(true);
  });

  it('(AC-T30-6) (TC-8) accepts the "off" mode with null pronScore and pronProvider', () => {
    const off = { ...result, pronScore: null, scoring: 'off', meta: { sttProvider: 'groq', pronProvider: null } };
    expect(ShadowResultSchema.safeParse(off).success).toBe(true);
  });

  it('(AC-T30-4) (TC-6) rejects out-of-range numbers and unknown scoring', () => {
    expect(ShadowResultSchema.safeParse({ ...result, accuracy: 1.1 }).success).toBe(false);
    expect(ShadowResultSchema.safeParse({ ...result, pronScore: 101 }).success).toBe(false);
    expect(ShadowResultSchema.safeParse({ ...result, scoring: 'groq' }).success).toBe(false);
  });
});
