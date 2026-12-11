// QA adversarial probes for T-036 resume questions (AC-T36-1, ARCH §5.8.6: only the first 6,000 characters are sent).
import { err, type LlmProvider, type LlmRequest, type ProviderError, type Result } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { generateResumeQuestions, RESUME_END, RESUME_START } from './resume-questions.ts';

function spyLlm() {
  const requests: LlmRequest<unknown>[] = [];
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      requests.push(req);
      return Promise.resolve(err({ kind: 'timeout', provider: 'gemini', capability: 'llm', message: 'x' }));
    },
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
  return { llm, requests };
}
const body = (prompt: string) => prompt.slice(RESUME_START.length + 1, prompt.length - RESUME_END.length - 1);

describe('QA T-036 resume questions', () => {
  it('(QA-T36-6) 6,001 characters in → exactly the first 6,000 are sent (AC-T36-1)', async () => {
    const { llm, requests } = spyLlm();
    await generateResumeQuestions(llm, `${'a'.repeat(6000)}Z`, 'gemini-3.5-flash-lite');
    expect(body(requests[0]?.prompt ?? '')).toBe('a'.repeat(6000));
  });

  it('(QA-T36-7) the 6,000 limit counts characters, not UTF-16 units (AC-T36-1)', async () => {
    const { llm, requests } = spyLlm();
    await generateResumeQuestions(llm, '\u{1F600}'.repeat(6001), 'gemini-3.5-flash-lite');
    expect(Array.from(body(requests[0]?.prompt ?? ''))).toHaveLength(6000);
  });

  it('(QA-T36-8) the model given by the caller is the one sent (TechLead point ③)', async () => {
    const { llm, requests } = spyLlm();
    await generateResumeQuestions(llm, 'text', 'gemini-3.8-flash');
    expect(requests[0]?.model).toBe('gemini-3.8-flash');
  });
});
