import { describe, expect, it } from 'vitest';
import { ChunkHitSchema, ChunkHitsSchema } from './evening.ts';

const ID = '55555555-5555-4555-8555-555555555555';

describe('ChunkHitSchema and ChunkHitsSchema (ARCHITECTURE §4.16.6 point 4)', () => {
  it('(AC-T41-4) (TC-5) accepts a full response and the empty one', () => {
    const hit = { target: 'take ownership of', level: 'full', matchedText: 'take ownership of' };
    expect(ChunkHitsSchema.safeParse({ answerId: ID, kind: 'first', hits: [hit], score: 1, targetCount: 1, fullHitCount: 1 }).success).toBe(true);
    expect(ChunkHitsSchema.safeParse({ answerId: ID, kind: 'no_script', hits: [], score: 0, targetCount: 0, fullHitCount: 0 }).success).toBe(true);
  });

  it('(AC-T41-4) (TC-5) rejects a bad level, an empty target, a negative or fractional count and an unknown kind', () => {
    expect(ChunkHitSchema.safeParse({ target: 'x', level: 'maybe', matchedText: null }).success).toBe(false);
    expect(ChunkHitSchema.safeParse({ target: '', level: 'none', matchedText: null }).success).toBe(false);
    expect(ChunkHitSchema.safeParse({ target: 'x', level: 'none' }).success).toBe(false);
    const base = { answerId: ID, kind: 'first', hits: [], score: 0, targetCount: 0, fullHitCount: 0 };
    expect(ChunkHitsSchema.safeParse({ ...base, score: -1 }).success).toBe(false);
    expect(ChunkHitsSchema.safeParse({ ...base, targetCount: 1.5 }).success).toBe(false);
    expect(ChunkHitsSchema.safeParse({ ...base, kind: 'other' }).success).toBe(false);
    expect(ChunkHitsSchema.safeParse({ ...base, answerId: 'nope' }).success).toBe(false);
  });
});
