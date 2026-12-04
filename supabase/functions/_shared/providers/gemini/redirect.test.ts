import type { LlmModelId, LlmProvider, LlmRequest } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadGeminiKey } from '../../config/provider-keys.ts';
import { createGeminiProvider } from './index.ts';
import { GEN_35_FLASH_LITE } from './test/a003-samples.ts';
import { fakeFetch, installNoNetwork, json, type Reply } from './test/fake-fetch.ts';

installNoNetwork();

const KEY = 'k-secret-1';
const MODEL: LlmModelId = 'gemini-3.5-flash-lite';
const WordSchema = z.object({ word: z.string(), meaning_zh: z.string() });
type Word = z.infer<typeof WordSchema>;

const setup = (apiKey: string, ...replies: readonly Reply[]) => {
  const f = fakeFetch(...replies);
  const provider: LlmProvider = createGeminiProvider({ id: 'gemini', apiKey, fetch: f.fetch });
  return { provider, calls: f.calls };
};
const request: LlmRequest<Word> = {
  model: MODEL,
  system: 'You are a JSON generator.',
  prompt: 'Define the word.',
  schema: WordSchema,
  maxOutputTokens: 256,
  timeoutMs: 2000,
};
const redirectReply =
  (status: number): Reply =>
  () =>
    new Response(null, { status, headers: { Location: 'https://evil.example/x' } });
const opaque: Reply = () => Response.error(); // status 0（手動轉址在瀏覽器會是 opaqueredirect，同樣 status 0）
const SSE_OK = () => new Response('', { status: 200, headers: { 'content-type': 'text/event-stream' } });

async function firstError(provider: LlmProvider): Promise<string> {
  for await (const item of provider.stream({ model: MODEL, system: 's', prompt: 'p', maxOutputTokens: 16, timeoutMs: 2000 })) {
    if (!item.ok) return `${item.error.kind}|${item.error.message}`;
  }
  return 'no error';
}

describe('Gemini 不跟著轉址', () => {
  it('(AC-T17-12) (TC-21) generate 與 stream 的 fetch 都帶 redirect: manual', async () => {
    const g = setup(KEY, json(200, GEN_35_FLASH_LITE));
    expectOk(await g.provider.generate({ ...request }));
    expect(g.calls.map((c) => c.redirect)).toEqual(['manual']);
    const s = setup(KEY, SSE_OK);
    await firstError(s.provider);
    expect(s.calls.map((c) => c.redirect)).toEqual(['manual']);
  });

  it('(AC-T17-13) (TC-22) generate 302、stream 307 → unavailable、含狀態、fetch 只 1 次、不碰 evil.example', async () => {
    const g = setup(KEY, redirectReply(302));
    const e = expectErr(await g.provider.generate({ ...request }));
    expect(e.kind).toBe('unavailable');
    expect(e.message).toContain('302');
    expect(g.calls).toHaveLength(1);
    expect(g.calls.some((c) => c.url.includes('evil.example'))).toBe(false);

    const s = setup(KEY, redirectReply(307));
    const out = await firstError(s.provider);
    expect(out.startsWith('unavailable|')).toBe(true);
    expect(out).toContain('307');
    expect(s.calls).toHaveLength(1);
    expect(s.calls.some((c) => c.url.includes('evil.example'))).toBe(false);
  });

  it('(AC-T17-13) (TC-23) generate 收到 opaqueredirect → unavailable、redirect not followed、fetch 只 1 次', async () => {
    const g = setup(KEY, opaque);
    const e = expectErr(await g.provider.generate({ ...request }));
    expect(e.kind).toBe('unavailable');
    expect(e.message).toContain('redirect not followed');
    expect(g.calls).toHaveLength(1);
  });

  it('(AC-T17-15) (TC-25) 金鑰原值帶換行：伺服器帶出 trim 後的金鑰 → message 不含金鑰、含 [redacted]', async () => {
    const key = expectOk(loadGeminiKey(() => 'test-secret-123\n'));
    const g = setup(key, json(400, JSON.stringify({ error: { code: 400, message: 'bad key test-secret-123', status: 'INVALID_ARGUMENT' } })));
    const e = expectErr(await g.provider.generate({ ...request }));
    expect(e.message).not.toContain('test-secret-123');
    expect(e.message).toContain('[redacted]');
    expect(g.calls[0]?.headers['x-goog-api-key']).toBe('test-secret-123');
  });
});
