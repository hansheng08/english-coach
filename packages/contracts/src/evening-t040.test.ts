import { describe, expect, it } from 'vitest';
import { EveningUpgradeRequestSchema, EveningUpgradeResponseSchema } from './evening.ts';

const ID = '55555555-5555-4555-8555-555555555555';

describe('EveningUpgradeRequestSchema (AC-T40-1)', () => {
  it('(AC-T40-1) (TC-1) accepts a uuid answerId with an integer array, including an empty one', () => {
    expect(EveningUpgradeRequestSchema.safeParse({ answerId: ID, chunkIndexes: [2, 0] }).success).toBe(true);
    expect(EveningUpgradeRequestSchema.safeParse({ answerId: ID, chunkIndexes: [] }).success).toBe(true);
  });

  it('(AC-T40-1) (TC-1) rejects missing fields, extra fields, a non-uuid answerId and non-integer indexes', () => {
    for (const bad of [
      { answerId: ID },
      { chunkIndexes: [0] },
      { answerId: ID, chunkIndexes: [0], extra: 1 },
      { answerId: 'nope', chunkIndexes: [0] },
      { answerId: ID, chunkIndexes: [1.5] },
      { answerId: ID, chunkIndexes: ['1'] },
      { answerId: ID, chunkIndexes: 0 },
    ]) {
      expect(EveningUpgradeRequestSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('EveningUpgradeResponseSchema (AC-T40-3)', () => {
  it('(AC-T40-3) (TC-3) allows an empty items list and rejects an extra selected_upgrade_indexes key', () => {
    expect(EveningUpgradeResponseSchema.safeParse({ answerId: ID, items: [] }).success).toBe(true);
    expect(EveningUpgradeResponseSchema.safeParse({ answerId: ID, items: [], selected_upgrade_indexes: [] }).success).toBe(false);
  });
});
