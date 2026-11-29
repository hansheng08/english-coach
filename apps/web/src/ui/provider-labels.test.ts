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
    expect(Object.values(VOICE_LABELS)).toEqual(['Ava（女聲）', 'Andrew（男聲）', 'Kore（女聲）', 'Puck（男聲）']);
  });

  it('(AC-T20-14) (TC-21) the tables are exhaustive Records, so a missing ID is a compile error', () => {
    expectTypeOf<keyof typeof PROVIDER_LABELS>().toEqualTypeOf<ProviderId>();
    expectTypeOf<keyof typeof MODEL_LABELS>().toEqualTypeOf<LlmModelId | SttModelId>();
    expectTypeOf<keyof typeof VOICE_LABELS>().toEqualTypeOf<VoiceId>();
  });
});
