import { LLM_MODEL_IDS, PROVIDER_IDS, STT_MODEL_IDS, VOICE_IDS } from '@english-coach/contracts';
import type { LlmModelId, ProviderId, SttModelId, VoiceId } from '@english-coach/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { MODEL_LABELS, PROVIDER_LABELS, VOICE_LABELS } from './provider-labels';

describe('provider-labels (AC-T20-14)', () => {
  it('(AC-T20-14) (TC-21) every provider, model and voice ID has a name', () => {
    expect(Object.keys(PROVIDER_LABELS).sort()).toEqual([...PROVIDER_IDS].sort());
    expect(Object.keys(MODEL_LABELS).sort()).toEqual([...LLM_MODEL_IDS, ...STT_MODEL_IDS].sort());
    expect(Object.keys(VOICE_LABELS).sort()).toEqual([...VOICE_IDS].sort());
  });

  it('(AC-T20-14) (TC-21) voices read 「短名（女聲／男聲）」', () => {
    for (const label of Object.values(VOICE_LABELS)) expect(label).toMatch(/^[A-Za-z]+（(女聲|男聲|中性)）$/);
    expect(Object.values(VOICE_LABELS).slice(0, 2)).toEqual(['Ava（女聲）', 'Andrew（男聲）']);
  });

  it('(AC-T67-8) (TC-10) 30 Gemini voices have names in the ARCH order; Kore, Puck and Pulcherrima read as specified', () => {
    const gemini = VOICE_IDS.filter((v) => v.startsWith('gemini:'));
    expect(gemini).toHaveLength(30);
    expect(VOICE_IDS).toHaveLength(32);
    expect(gemini.map((v) => VOICE_LABELS[v]).slice(0, 4)).toEqual(['Zephyr（女聲）', 'Puck（男聲）', 'Charon（男聲）', 'Kore（女聲）']);
    expect(VOICE_LABELS['gemini:Pulcherrima']).toBe('Pulcherrima（中性）');
  });

  it('(AC-T58-4) (TC-4) every label differs from its raw ID, so a raw ID never shows on screen', () => {
    for (const id of PROVIDER_IDS) expect(PROVIDER_LABELS[id]).not.toBe(id);
    for (const id of LLM_MODEL_IDS) expect(MODEL_LABELS[id]).not.toBe(id);
    for (const id of VOICE_IDS) expect(VOICE_LABELS[id]).not.toBe(id);
    expect(PROVIDER_LABELS.gemini).toBe('Gemini');
    expect(MODEL_LABELS['gemini-3.5-flash-lite']).toBe('Gemini 3.5 Flash-Lite');
  });

  it('(AC-T20-14) (TC-21) the tables are exhaustive Records, so a missing ID is a compile error', () => {
    expectTypeOf<keyof typeof PROVIDER_LABELS>().toEqualTypeOf<ProviderId>();
    expectTypeOf<keyof typeof MODEL_LABELS>().toEqualTypeOf<LlmModelId | SttModelId>();
    expectTypeOf<keyof typeof VOICE_LABELS>().toEqualTypeOf<VoiceId>();
  });
});
