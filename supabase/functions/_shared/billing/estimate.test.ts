import { USD_TO_NTD } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { estimateCostNtd } from './estimate.ts';

const base = { capability: 'llm', model: 'gemini-3.5-flash-lite', errorKind: null } as const;

describe('estimateCostNtd (AC-T20-6)', () => {
  it('(AC-T20-6) (TC-8) a free call costs 0 even with usage', () => {
    expect(estimateCostNtd({ ...base, tier: 'free', inputTokens: 5000, outputTokens: 5000 })).toBe(0);
  });

  it('(AC-T20-6) (TC-8) a paid call with usage follows the price table, rounded up with USD_TO_NTD = 35', () => {
    expect(USD_TO_NTD).toBe(35);
    // 1M in × 0.1 + 1M out × 0.4 = 0.5 USD → 17.5 → 18
    expect(estimateCostNtd({ ...base, tier: 'paid', inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(18);
    expect(estimateCostNtd({ ...base, tier: 'paid', inputTokens: 10, outputTokens: 10 })).toBe(1);
  });

  it('(AC-T20-6) (TC-8) a paid call without usage costs 1; a request that was never sent costs 0', () => {
    expect(estimateCostNtd({ ...base, tier: 'paid', inputTokens: null, outputTokens: null })).toBe(1);
    expect(estimateCostNtd({ ...base, tier: 'paid' })).toBe(1);
    expect(estimateCostNtd({ ...base, tier: 'paid', errorKind: 'paid_not_allowed' })).toBe(0);
  });
});
