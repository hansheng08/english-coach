import type { LlmModelId, LlmProvider, LlmRequest, ProviderError } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadGeminiKey } from '../../config/provider-keys.ts';
import { createGeminiProvider } from './index.ts';
import { GEN_35_FLASH_LITE } from './test/a003-samples.ts';
import { fakeFetch, installNoNetwork, json, sse, type Reply } from './test/fake-fetch.ts';

installNoNetwork();

// QA probes for T-017b (Gemini：不跟著轉址、金鑰 trim 後仍被遮蔽)。假金鑰刻意是低熵、一看就是假的字串。
const KEY = 'k-qa-secret-qa-secret-qa-secret';
const MODEL: LlmModelId = 'gemini-3.5-flash-lite';
const WordSchema = z.object({ word: z.string(), meaning_zh: z.string() });
const request: LlmRequest<{ word: string; meaning_zh: string }> = {
  model: MODEL,
  system: 'You are a JSON generator.',
  prompt: 'Define the word.',
  schema: WordSchema,
  maxOutputTokens: 256,
  timeoutMs: 2000,
};

const setup = (id: 'gemini' | 'gemini-paid', apiKey: string, ...replies: readonly Reply[]) => {
  const f = fakeFetch(...replies);
  const provider: LlmProvider = createGeminiProvider({ id, apiKey, fetch: f.fetch });
  return { provider, calls: f.calls };
};
const redirectTo =
  (status: number, location: string): Reply =>
  () =>
    new Response(null, { status, headers: { Location: location } });
const streamError = async (provider: LlmProvider): Promise<ProviderError | undefined> => {
  for await (const item of provider.stream({ model: MODEL, system: 's', prompt: 'p', maxOutputTokens: 16, timeoutMs: 2000 })) {
    if (!item.ok) return item.error;
  }
  return undefined;
};
const generateError = async (provider: LlmProvider): Promise<ProviderError> => expectErr(await provider.generate({ ...request }));
const okStream: Reply = () => new Response('', { status: 200, headers: { 'content-type': 'text/event-stream' } });

describe('T-017b QA Gemini 不跟著轉址', () => {
  it('(AC-T17-12) (QA-7) generate and stream send redirect manual on every call, also on error answers, for gemini and gemini-paid; key header, method and POST body kind are unchanged', async () => {
    for (const id of ['gemini', 'gemini-paid'] as const) {
      for (const status of [200, 400, 403, 429, 500]) {
        const g = setup(id, KEY, status === 200 ? json(200, GEN_35_FLASH_LITE) : json(status, '{}'));
        await g.provider.generate({ ...request });
        const s = setup(id, KEY, status === 200 ? okStream : sse(status, '{}'));
        await streamError(s.provider);
        for (const made of [g, s]) {
          expect(made.calls, `${id} ${String(status)}`).toHaveLength(1);
          expect(made.calls[0]?.redirect).toBe('manual');
          expect(made.calls[0]?.method).toBe('POST');
          expect(made.calls[0]?.headers['x-goog-api-key']).toBe(KEY);
        }
      }
    }
  });

  it('(AC-T17-13) (QA-8) every 3xx status on generate and on stream → unavailable naming the status and the right provider id, exactly 1 fetch, the Location is never requested', async () => {
    for (const id of ['gemini', 'gemini-paid'] as const) {
      for (const status of [300, 301, 302, 303, 304, 305, 307, 308, 399]) {
        const g = setup(id, KEY, redirectTo(status, 'https://evil.example/steal'), json(200, GEN_35_FLASH_LITE));
        const ge = await generateError(g.provider);
        const s = setup(id, KEY, redirectTo(status, 'https://evil.example/steal'), okStream);
        const se = await streamError(s.provider);
        for (const [e, made] of [
          [ge, g],
          [se, s],
        ] as const) {
          expect(e?.kind, `${id} ${String(status)}`).toBe('unavailable');
          expect(e?.provider).toBe(id);
          expect(e?.capability).toBe('llm');
          expect(e?.message).toContain(String(status));
          expect(made.calls).toHaveLength(1);
          expect(made.calls.some((c) => c.url.includes('evil.example'))).toBe(false);
        }
      }
    }
  });

  it('(AC-T17-13) (QA-9) the key never shows up in a redirect error, even when the Location carries it', async () => {
    const g = setup('gemini', KEY, redirectTo(302, `https://evil.example/?key=${KEY}`));
    const ge = await generateError(g.provider);
    const s = setup('gemini', KEY, redirectTo(307, `https://evil.example/?key=${KEY}`));
    const se = await streamError(s.provider);
    for (const e of [ge, se]) {
      expect(e?.message).not.toContain(KEY);
      expect(JSON.stringify(e)).not.toContain(KEY);
    }
  });

  it('(AC-T17-13) (QA-10) 4xx/5xx are not mistaken for redirects (399 is the last redirect, 400 is not)', async () => {
    for (const status of [400, 401, 403, 404, 429, 500, 503]) {
      const g = setup('gemini', KEY, json(status, '{}'));
      const ge = await generateError(g.provider);
      const s = setup('gemini', KEY, sse(status, '{}'));
      const se = await streamError(s.provider);
      for (const e of [ge, se]) expect(e?.message, String(status)).not.toContain('redirect not followed');
    }
  });

  it('(AC-T17-13) (QA-11) a response whose type is opaqueredirect is refused on its own, even if status is not 0 (AC: status 0 OR type opaqueredirect), for generate and stream', async () => {
    const opaqueWithStatus =
      (status: number): Reply =>
      () => {
        const res = new Response(status === 0 ? null : 'body', { status: status === 0 ? 200 : status });
        Object.defineProperty(res, 'type', { value: 'opaqueredirect' });
        if (status === 0) Object.defineProperty(res, 'status', { value: 0 });
        return res;
      };
    for (const status of [200, 0]) {
      const g = setup('gemini', KEY, opaqueWithStatus(status));
      const ge = await generateError(g.provider);
      const s = setup('gemini', KEY, opaqueWithStatus(status));
      const se = await streamError(s.provider);
      for (const [e, made] of [
        [ge, g],
        [se, s],
      ] as const) {
        expect(e?.kind).toBe('unavailable');
        expect(e?.message).toContain('redirect not followed');
        expect(made.calls).toHaveLength(1);
      }
    }
  });

  it('(AC-T17-15) (QA-12) a key with leading/trailing tab, space and CRLF is sent trimmed and is redacted from generate AND stream errors when the server echoes the trimmed key', async () => {
    const key = expectOk(loadGeminiKey(() => `\t ${KEY} \r\n`));
    expect(key).toBe(KEY);
    const body = JSON.stringify({ error: { code: 400, message: `API key ${KEY} not valid`, status: 'INVALID_ARGUMENT' } });
    const g = setup('gemini', key, json(400, body));
    const ge = await generateError(g.provider);
    const s = setup('gemini', key, sse(400, body));
    const se = await streamError(s.provider);
    for (const [e, made] of [
      [ge, g],
      [se, s],
    ] as const) {
      expect(e?.message).not.toContain(KEY);
      expect(e?.message).toContain('[redacted]');
      expect(made.calls[0]?.headers['x-goog-api-key']).toBe(KEY);
    }
  });
});
