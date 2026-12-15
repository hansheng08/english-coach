import { describe, expect, it } from 'vitest';
import { QUESTION_CATEGORIES, QuestionBankBatchSchema } from './question.ts';

const id = '3f2a9c1e-7b4d-4e6a-8c15-0d9e2b7a41f1';

describe('question bank schema', () => {
  it('(AC-T66-5) (TC-7) accepts a well-formed batch and the three categories', () => {
    expect(QUESTION_CATEGORIES).toEqual(['intro', 'behavioral', 'technical']);
    const batch = { batch: 1, items: [{ id, category: 'intro', text: 'Tell me all about yourself.' }] };
    expect(QuestionBankBatchSchema.safeParse(batch).success).toBe(true);
  });

  it('(AC-T66-1) (TC-1) rejects an unknown category, a non-uuid id and batch 0', () => {
    expect(QuestionBankBatchSchema.safeParse({ batch: 1, items: [{ id, category: 'coding', text: 'x' }] }).success).toBe(false);
    expect(QuestionBankBatchSchema.safeParse({ batch: 1, items: [{ id: 'nope', category: 'intro', text: 'x' }] }).success).toBe(false);
    expect(QuestionBankBatchSchema.safeParse({ batch: 0, items: [] }).success).toBe(false);
  });
});
