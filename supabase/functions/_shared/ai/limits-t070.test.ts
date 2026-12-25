import { describe, expect, it } from 'vitest';
import { DIAGNOSE_MAX_OUTPUT_TOKENS } from './diagnose.ts';
import { ENRICH_BATCH_MAX_OUTPUT_TOKENS, ENRICH_MAX_OUTPUT_TOKENS } from './enrich.ts';
import { GENERATE_CARD_MAX_OUTPUT_TOKENS, buildGenerateCardRequest } from './generate-card.ts';
import { LOOKUP_MAX_OUTPUT_TOKENS } from './lookup.ts';
import { RESUME_QUESTIONS_MAX_OUTPUT_TOKENS } from './resume-questions.ts';
import { NOON_MATERIAL_MAX_OUTPUT_TOKENS } from '../plan/noon-material.ts';
import { REWRITE_PROMPT } from '../news/rewrite.ts';
import { buildBody } from '../providers/gemini/transport.ts';

describe('LLM output limits (ADR-025 決定 5)', () => {
  it('(AC-T70-7) (TC-9) every call uses the §5.8.0 maxOutputTokens', () => {
    expect(LOOKUP_MAX_OUTPUT_TOKENS).toBe(2_048);
    expect(ENRICH_MAX_OUTPUT_TOKENS).toBe(4_096);
    expect(ENRICH_BATCH_MAX_OUTPUT_TOKENS).toBe(8_192);
    expect(GENERATE_CARD_MAX_OUTPUT_TOKENS).toBe(4_096);
    expect(buildGenerateCardRequest('hello', 'gemini-3.8-flash').maxOutputTokens).toBe(4_096);
    expect(DIAGNOSE_MAX_OUTPUT_TOKENS).toBe(8_192);
    expect(RESUME_QUESTIONS_MAX_OUTPUT_TOKENS).toBe(8_192);
    expect(NOON_MATERIAL_MAX_OUTPUT_TOKENS).toBe(16_384);
  });

  it('(AC-T70-8) (TC-11) the Gemini adapter never sends thinkingConfig', () => {
    const req = { system: 's', prompt: 'p', maxOutputTokens: 8_192 };
    for (const json of [true, false]) {
      const body = buildBody(req, json);
      expect(body).not.toContain('thinkingConfig');
      expect(body).toContain('"maxOutputTokens":8192');
    }
  });

  it('(AC-T70-9) (TC-12) the rewrite prompt still asks for 250-300 words', () => {
    expect(REWRITE_PROMPT).toContain('250-300 words');
  });
});
