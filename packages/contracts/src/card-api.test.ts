import { describe, expect, it } from 'vitest';
import {
  CardEnrichmentSchema,
  CardLookupRequestSchema,
  CardLookupResponseSchema,
  CreateCardRequestSchema,
  CreateCardResponseSchema,
} from './card.ts';

const VALID = { chunk: 'take ownership', sourceType: 'manual' } as const;
const CARD = {
  id: '00000000-0000-4000-8000-000000000001',
  chunk: 'take ownership',
  meaningZh: null,
  exampleEn: null,
  synonyms: [],
  sourceSentence: null,
  sourceType: 'manual',
  schedule: { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null },
  priorityNew: false,
  ttsPath: null,
  generatedBy: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  masteredAt: null,
};

const issuesOf = (input: unknown) => {
  const r = CreateCardRequestSchema.safeParse(input);
  return r.success ? [] : r.error.issues;
};

describe('CreateCardRequestSchema (AC-T27-1)', () => {
  it('(AC-T27-1) (TC-1) a valid request passes; optional fields are accepted when valid', () => {
    expect(CreateCardRequestSchema.safeParse(VALID).success).toBe(true);
    const full = {
      chunk: 'take ownership',
      sourceType: 'news',
      sourceSentence: 'She said we should take ownership of the outage.',
      meaningZh: '負起責任',
      exampleEn: 'I will take ownership of this task today.',
      synonyms: ['be accountable for', 'own it'],
    };
    expect(CreateCardRequestSchema.safeParse(full).success).toBe(true);
  });

  it('(AC-T27-1) (TC-1) extra fields (including chunkKey, chunk_key and userId), seed, an empty chunk, a long sentence and one synonym are rejected', () => {
    for (const extra of [{ chunkKey: 'x' }, { chunk_key: 'x' }, { userId: 'x' }, { other: 1 }]) {
      expect(CreateCardRequestSchema.safeParse({ ...VALID, ...extra }).success).toBe(false);
    }
    expect(CreateCardRequestSchema.safeParse({ ...VALID, sourceType: 'seed' }).success).toBe(false);
    expect(CreateCardRequestSchema.safeParse({ ...VALID, chunk: '' }).success).toBe(false);
    expect(CreateCardRequestSchema.safeParse({ ...VALID, sourceSentence: 'x'.repeat(401) }).success).toBe(false);
    expect(CreateCardRequestSchema.safeParse({ ...VALID, sourceSentence: 'x'.repeat(400) }).success).toBe(true);
    expect(CreateCardRequestSchema.safeParse({ ...VALID, synonyms: ['only one'] }).success).toBe(false);
  });

  it('(AC-T27-1) (TC-1) news needs a sourceSentence: omitted and null add the fixed issue; an empty string is rejected on every sourceType', () => {
    for (const sourceSentence of [undefined, null]) {
      const issues = issuesOf({ chunk: 'take ownership', sourceType: 'news', ...(sourceSentence === undefined ? {} : { sourceSentence }) });
      expect(issues).toHaveLength(1);
      expect(issues[0]?.path).toEqual(['sourceSentence']);
      expect(issues[0]?.code).toBe('custom');
      expect(issues[0]?.message).toBe('sourceSentence is required when sourceType is news');
    }
    for (const sourceType of ['news', 'manual', 'evening', 'shadowing']) {
      const issues = issuesOf({ chunk: 'take ownership', sourceType, sourceSentence: '' });
      expect(issues.length).toBeGreaterThan(0);
      expect(issues.every((i) => i.path[0] === 'sourceSentence')).toBe(true);
    }
  });

  it('(AC-T27-1) (TC-1) manual, evening and shadowing accept an omitted or null sourceSentence; a sentence of three spaces counts as a value and is not trimmed', () => {
    for (const sourceType of ['manual', 'evening', 'shadowing']) {
      expect(CreateCardRequestSchema.safeParse({ chunk: 'take ownership', sourceType }).success).toBe(true);
      expect(CreateCardRequestSchema.safeParse({ chunk: 'take ownership', sourceType, sourceSentence: null }).success).toBe(true);
    }
    for (const sourceType of ['news', 'manual']) {
      const r = CreateCardRequestSchema.safeParse({ chunk: 'take ownership', sourceType, sourceSentence: '   ' });
      expect(r.success).toBe(true);
      expect(r.success ? r.data.sourceSentence : null).toBe('   ');
    }
    const news = CreateCardRequestSchema.safeParse({ chunk: 'take ownership', sourceType: 'news', sourceSentence: 'A real sentence.' });
    expect(news.success).toBe(true);
  });

  it('(AC-T27-1) (TC-1) the response schema is strict and CardSchema has no chunkKey', () => {
    expect(CreateCardResponseSchema.safeParse({ card: CARD, alreadyCollected: false }).success).toBe(true);
    expect(CreateCardResponseSchema.safeParse({ card: CARD, alreadyCollected: false, extra: 1 }).success).toBe(false);
    const parsed = CreateCardResponseSchema.safeParse({ card: { ...CARD, chunkKey: 'x' }, alreadyCollected: true });
    expect(parsed.success ? 'chunkKey' in parsed.data.card : false).toBe(false);
  });

  it('(AC-T27-1) (TC-1) lookup, lookup response and enrichment schemas are strict', () => {
    expect(CardLookupRequestSchema.safeParse({ selection: 'ownership', sentence: 'We take ownership.' }).success).toBe(true);
    expect(CardLookupRequestSchema.safeParse({ selection: 'x'.repeat(81), sentence: 's' }).success).toBe(false);
    expect(CardLookupRequestSchema.safeParse({ selection: 'a', sentence: 's', extra: 1 }).success).toBe(false);
    const meta = { llmModel: 'gemini-3.5-flash-lite', provider: 'gemini' };
    expect(CardLookupResponseSchema.safeParse({ meaningZh: '負責', meta }).success).toBe(true);
    expect(CardLookupResponseSchema.safeParse({ meaningZh: '負責', meta, extra: 1 }).success).toBe(false);
    expect(CardEnrichmentSchema.safeParse({ exampleEn: null, meaningZh: null, synonyms: null, generatedBy: null }).success).toBe(true);
    expect(CardEnrichmentSchema.safeParse({ exampleEn: null, meaningZh: null, synonyms: null }).success).toBe(false);
  });
});
