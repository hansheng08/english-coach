import { LlmModelIdSchema, ok } from '@english-coach/contracts';
import type { LlmProvider, LlmRequest } from '@english-coach/contracts';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import type { ProviderCallRecord } from '../db/provider-call.ts';
import { recordLlmCalls } from './prepare-noon.ts';

const CHOSEN = LlmModelIdSchema.parse('gemini-3.8-flash');
const CLASSIFIER = LlmModelIdSchema.parse('gemini-3.5-flash-lite');

const fakeLlm = (): LlmProvider => ({
  id: 'gemini',
  capability: 'llm',
  tier: 'free',
  displayName: 'Gemini',
  generate: <T>(req: LlmRequest<T>) => Promise.resolve(ok(req.schema.parse('x'))),
  stream: async function* () {
    await Promise.resolve();
  },
});

const request = (model: LlmRequest<string>['model']): LlmRequest<string> => ({ model, system: 's', prompt: 'p', schema: z.string(), maxOutputTokens: 10, timeoutMs: 1000 });

describe('recordLlmCalls names the model the user chose (AC-T72-8)', () => {
  it('(AC-T72-8) (TC-9) sent() is the chosen model even when the first request is the classifier; provider_call keeps each real model', async () => {
    const calls: ProviderCallRecord[] = [];
    const rec = recordLlmCalls(ok({ llm: fakeLlm(), model: CHOSEN }), {
      now: () => new Date(0),
      recordCall: (r) => {
        calls.push(r);
        return Promise.resolve(ok(null));
      },
      logLine: () => undefined,
    });
    expect(rec.sent()).toBeNull();
    if (!rec.llm.ok) throw new Error('llm should be ok');
    await rec.llm.value.llm.generate(request(CLASSIFIER));
    await rec.llm.value.llm.generate(request(CHOSEN));
    expect(rec.sent()).toEqual({ provider: 'gemini', model: CHOSEN });
    expect(calls.map((c) => c.model)).toEqual([CLASSIFIER, CHOSEN]);
  });
});
