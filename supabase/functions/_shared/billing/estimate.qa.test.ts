import { LLM_PRICE_USD_PER_MILLION, STT_PRICE_USD_PER_MILLION, USD_TO_NTD } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { estimateCostNtd } from './estimate.ts';

// QA probes for T-020 AC-T20-6 (TC-8): the estimate is charged in whole NT$, rounded up, 35 per USD.
const llm = (model: string, inputTokens: number | null, outputTokens: number | null, tier: 'free' | 'paid' = 'paid') =>
  ({ capability: 'llm', model, tier, errorKind: null, inputTokens, outputTokens }) as const;

/** Independent oracle: integer arithmetic in micro-NTD, no floating point. */
const oracle = (inPrice: number, outPrice: number, i: number, o: number): number => {
  const microUsd = Math.round(inPrice * 100) * i + Math.round(outPrice * 100) * o; // 1e-8 USD units
  return Math.ceil((microUsd * USD_TO_NTD) / 1e8);
};

describe('QA T-020 estimateCostNtd', () => {
  it('(AC-T20-6) (TC-8) every llm model follows its own row of the price table, input and output priced separately', () => {
    for (const [model, p] of Object.entries(LLM_PRICE_USD_PER_MILLION)) {
      for (const [i, o] of [[1_000_000, 0], [0, 1_000_000], [123_456, 654_321], [2_000_000, 3_000_000]] as const) {
        expect(estimateCostNtd(llm(model, i, o))).toBe(oracle(p.inputPerMillion, p.outputPerMillion, i, o));
      }
    }
    // the models differ, so a swapped row or a swapped input/output price would show
    expect(estimateCostNtd(llm('gemini-3.8-flash', 1_000_000, 0))).toBe(11);
    expect(estimateCostNtd(llm('gemini-3.8-flash', 0, 1_000_000))).toBe(88);
    expect(estimateCostNtd(llm('gemini-3.5-flash-lite', 1_000_000, 0))).toBe(4);
    expect(estimateCostNtd(llm('gemini-3.5-flash-lite', 0, 1_000_000))).toBe(14);
    // 0.1 / 0.4 USD per million, written out by hand
    expect(estimateCostNtd(llm('gemini-3.1-flash-lite', 1_000_000, 0))).toBe(4);
    expect(estimateCostNtd(llm('gemini-3.1-flash-lite', 0, 1_000_000))).toBe(14);
  });

  it('(AC-T20-6) (TC-8) rounding is up, never down or nearest: just over a whole NT$ costs the next one, an exact whole NT$ costs exactly that', () => {
    // 2_000_000 tokens in at 0.1 USD/M = 0.2 USD = 7 NTD exactly; one more token tips it to 8
    expect(estimateCostNtd(llm('gemini-3.5-flash-lite', 2_000_000, 0))).toBe(7);
    expect(estimateCostNtd(llm('gemini-3.5-flash-lite', 2_000_001, 0))).toBe(8);
    // 1 in + 1 out token is a fraction of a cent but a paid call with usage never costs less than 1
    expect(estimateCostNtd(llm('gemini-3.5-flash-lite', 1, 1))).toBe(1);
    // 1 token over 1 NTD: 1_000_000 * 0.1 / 35 ~ 0.2857M tokens per NTD
    expect(estimateCostNtd(llm('gemini-3.5-flash-lite', 285_714, 0))).toBe(1);
    expect(estimateCostNtd(llm('gemini-3.5-flash-lite', 285_715, 0))).toBe(2);
  });

  it('(AC-T20-6) (TC-8) a paid call with usage that is exactly 0 tokens costs nothing more than the table says (0 in, 0 out)', () => {
    expect(estimateCostNtd(llm('gemini-3.5-flash-lite', 0, 0))).toBe(0);
  });

  it('(AC-T20-6) (TC-8) paid without usable usage costs 1: one count missing, an unknown model, no model, or a capability without a price', () => {
    expect(estimateCostNtd(llm('gemini-3.8-flash', 1_000_000, null))).toBe(1);
    expect(estimateCostNtd(llm('gemini-3.8-flash', null, 1_000_000))).toBe(1);
    expect(estimateCostNtd(llm('gemini-3.8-flash', null, null))).toBe(1);
    expect(estimateCostNtd(llm('not-a-model', 500, 500))).toBe(1);
    expect(estimateCostNtd({ capability: 'llm', model: null, tier: 'paid', errorKind: null, inputTokens: 500, outputTokens: 500 })).toBe(1);
    for (const capability of ['pronunciation', 'tts'] as const) {
      expect(estimateCostNtd({ capability, model: 'x', tier: 'paid', errorKind: null, inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(1);
      expect(estimateCostNtd({ capability, model: null, tier: 'paid', errorKind: null })).toBe(1);
    }
  });

  it('(AC-T20-6) (TC-8) stt is priced from its own table (only the Gemini transcriber has a price); other stt models fall back to 1', () => {
    const [model, p] = Object.entries(STT_PRICE_USD_PER_MILLION)[0] ?? ['', undefined];
    expect(model).toBe('gemini-3.5-transcribe');
    expect(estimateCostNtd({ capability: 'stt', model, tier: 'paid', errorKind: null, inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(
      oracle(p?.inputPerMillion ?? 0, p?.outputPerMillion ?? 0, 1_000_000, 1_000_000),
    );
    expect(estimateCostNtd({ capability: 'stt', model: 'whisper-large-v3-turbo', tier: 'paid', errorKind: null, inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(1);
    expect(estimateCostNtd({ capability: 'stt', model, tier: 'paid', errorKind: null, inputTokens: 1_000_000, outputTokens: 0 })).toBe(35);
    expect(estimateCostNtd({ capability: 'stt', model, tier: 'paid', errorKind: null, inputTokens: 0, outputTokens: 1_000_000 })).toBe(88);
    // an llm model name on the stt capability has no stt price
    expect(estimateCostNtd({ capability: 'stt', model: 'gemini-3.8-flash', tier: 'paid', errorKind: null, inputTokens: 1_000_000, outputTokens: 0 })).toBe(1);
  });

  it('(AC-T20-6) (TC-8) free costs 0 for every capability and error; a request that never went out costs 0 even when paid; a failed paid call that did go out is charged', () => {
    for (const capability of ['llm', 'stt', 'pronunciation', 'tts'] as const) {
      for (const errorKind of [null, 'timeout', 'rate_limited', 'not_configured'] as const) {
        expect(estimateCostNtd({ capability, model: 'gemini-3.8-flash', tier: 'free', errorKind, inputTokens: 9_999_999, outputTokens: 9_999_999 })).toBe(0);
      }
    }
    for (const errorKind of ['not_configured', 'paid_not_allowed'] as const) {
      expect(estimateCostNtd({ ...llm('gemini-3.8-flash', 1_000_000, 1_000_000), errorKind })).toBe(0);
      expect(estimateCostNtd({ capability: 'tts', model: null, tier: 'paid', errorKind })).toBe(0);
    }
    for (const errorKind of ['timeout', 'rate_limited', 'unavailable', 'invalid_response', 'quota_exhausted'] as const) {
      expect(estimateCostNtd({ capability: 'tts', model: null, tier: 'paid', errorKind })).toBe(1);
      expect(estimateCostNtd({ ...llm('gemini-3.8-flash', 1_000_000, 0), errorKind })).toBe(11);
    }
  });
});
