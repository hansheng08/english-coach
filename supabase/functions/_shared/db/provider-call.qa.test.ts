import { UserIdSchema } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { PROVIDER_CALL_COLUMNS, providerCallRow, type ProviderCallRecord } from './provider-call.ts';

// QA probes for T-020 AC-T20-6 / AC-T20-17 (TC-8, TC-24): the written row is exactly the granted columns, with the cost estimate in it.
const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const llmPaid: ProviderCallRecord = {
  capability: 'llm',
  provider: 'gemini-paid',
  model: 'gemini-3.8-flash',
  tier: 'paid',
  errorKind: null,
  latencyMs: 120.4,
  inputTokens: 1_000_000,
  outputTokens: 0,
};

describe('QA T-020 providerCallRow', () => {
  it('(AC-T20-17) (TC-24) the row has exactly the PROVIDER_CALL_COLUMNS, in that order, and nothing else even if the record carries more', () => {
    const row = providerCallRow(USER, { ...llmPaid, prompt: 'secret text', transcript: 'secret' } as ProviderCallRecord);
    expect(Object.keys(row)).toEqual([...PROVIDER_CALL_COLUMNS]);
    expect(JSON.stringify(row)).not.toContain('secret');
    expect(PROVIDER_CALL_COLUMNS.slice(-3)).toEqual(['cost_ntd', 'input_tokens', 'output_tokens']);
    expect(PROVIDER_CALL_COLUMNS).toHaveLength(11);
  });

  it('(AC-T20-6) (TC-8) a paid call with usage stores the estimate and the token counts', () => {
    const row = providerCallRow(USER, llmPaid);
    expect(row).toMatchObject({
      user_id: USER,
      capability: 'llm',
      provider: 'gemini-paid',
      model: 'gemini-3.8-flash',
      tier: 'paid',
      status: 'ok',
      error_kind: null,
      latency_ms: 120,
      cost_ntd: 11,
      input_tokens: 1_000_000,
      output_tokens: 0,
    });
  });

  it('(AC-T20-6) (TC-8) free costs 0 and keeps its tokens; a missing token count is null, not 0; a paid call without usage costs 1', () => {
    const free = providerCallRow(USER, { ...llmPaid, provider: 'gemini', tier: 'free' });
    expect(free.cost_ntd).toBe(0);
    expect(free.input_tokens).toBe(1_000_000);
    const none = providerCallRow(USER, { capability: 'tts', provider: 'azure-speech-paid', model: null, tier: 'paid', errorKind: null, latencyMs: 5 });
    expect(none.cost_ntd).toBe(1);
    expect(none.input_tokens).toBeNull();
    expect(none.output_tokens).toBeNull();
    expect(providerCallRow(USER, { ...llmPaid, inputTokens: null, outputTokens: null }).input_tokens).toBeNull();
  });

  it('(AC-T20-6) (TC-8) a failed call is status error with its kind; a request that never went out costs 0; latency is a rounded, non-negative integer', () => {
    const failed = providerCallRow(USER, { ...llmPaid, errorKind: 'timeout', inputTokens: null, outputTokens: null });
    expect(failed).toMatchObject({ status: 'error', error_kind: 'timeout', cost_ntd: 1 });
    expect(providerCallRow(USER, { ...llmPaid, errorKind: 'paid_not_allowed' }).cost_ntd).toBe(0);
    expect(providerCallRow(USER, { ...llmPaid, latencyMs: -5 }).latency_ms).toBe(0);
    expect(providerCallRow(USER, { ...llmPaid, latencyMs: Number.NaN }).latency_ms).toBe(0);
    expect(providerCallRow(USER, { ...llmPaid, latencyMs: 849.6 }).latency_ms).toBe(850);
  });
});
