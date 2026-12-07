import { describe, expect, it } from 'vitest';
import { createFakeLlm, providerError } from '../news/test/fake-llm.ts';
import { checkEnrichItem, ENRICH_MAX_OUTPUT_TOKENS, ENRICH_TIMEOUT_MS, enrichCard } from './enrich.ts';

const CHUNK = 'take ownership';
const GOOD = { example_en: 'I will take ownership of this task today.', meaning_zh: '負起責任', synonyms: ['be accountable for', 'own it'] };
const INPUT = { chunk: CHUNK, sourceSentence: null, meaningZh: null };
const MODEL = 'gemini-3.5-flash-lite';

describe('checkEnrichItem (AC-T27-6)', () => {
  it('(AC-T27-6) (TC-8) a good item passes and comes back trimmed; meaning_zh is optional', () => {
    const r = checkEnrichItem(CHUNK, { ...GOOD, example_en: ` ${GOOD.example_en} ` });
    expect(r.ok ? r.value.exampleEn : null).toBe(GOOD.example_en);
    const noMeaning = checkEnrichItem(CHUNK, { example_en: GOOD.example_en, synonyms: GOOD.synonyms });
    expect(noMeaning.ok ? noMeaning.value.meaningZh : 'x').toBeNull();
  });

  it('(AC-T27-6) (TC-8) a bad example, bad synonyms or a bad meaning is an err result and never throws', () => {
    const cases = [
      { ...GOOD, example_en: 'Too short.' },
      { ...GOOD, example_en: 'This sentence has no chunk inside of it at all.' },
      { ...GOOD, synonyms: ['only one'] },
      { ...GOOD, synonyms: [CHUNK, 'own it'] },
      { ...GOOD, meaning_zh: 'english only' },
    ];
    for (const c of cases) expect(() => checkEnrichItem(CHUNK, c)).not.toThrow();
    for (const c of cases) expect(checkEnrichItem(CHUNK, c).ok).toBe(false);
  });
});

describe('enrichCard (AC-T27-5)', () => {
  it('(AC-T27-5) (TC-5) one call with the 512-token and 8-second limits returns the checked fields', async () => {
    const fake = createFakeLlm({ raw: GOOD });
    const r = await enrichCard(fake.llm, INPUT, MODEL);
    expect(r.ok ? r.value : null).toEqual({ exampleEn: GOOD.example_en, meaningZh: '負起責任', synonyms: GOOD.synonyms });
    expect(fake.calls()).toBe(1);
    expect(fake.requests[0]?.maxOutputTokens).toBe(ENRICH_MAX_OUTPUT_TOKENS);
    expect(fake.requests[0]?.timeoutMs).toBe(ENRICH_TIMEOUT_MS);
  });

  it('(AC-T27-6) (TC-8) a provider error and an output that breaks the rules both come back as errors', async () => {
    const down = await enrichCard(createFakeLlm({ error: providerError('unavailable') }).llm, INPUT, MODEL);
    expect(down.ok ? null : down.error.kind).toBe('unavailable');
    const bad = await enrichCard(createFakeLlm({ raw: { ...GOOD, synonyms: ['one'] } }).llm, INPUT, MODEL);
    expect(bad.ok ? null : bad.error.kind).toBe('invalid_response');
  });
});
