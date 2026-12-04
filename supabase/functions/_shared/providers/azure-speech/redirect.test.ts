import type { ProviderError, Result } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { loadAzureSpeechConfig } from '../../config/provider-keys.ts';
import { createAzureSpeechProviders } from './index.ts';
import { fakeFetch, makeWav, text, type Reply } from './test/fake-fetch.ts';

const KEY = 'fake-key-for-test';
const REGION = 'japaneast';
const wav = makeWav();

const make = (...replies: readonly Reply[]) => {
  const f = fakeFetch(...replies);
  const providers = createAzureSpeechProviders({ key: KEY, region: REGION, fetch: f.fetch });
  return { ...providers, calls: f.calls };
};
type Made = ReturnType<typeof make>;
const assess = (p: Made): Promise<Result<unknown, ProviderError>> =>
  p.pronunciation.assess(wav, 'Good morning.', { timeoutMs: 5000 });
const speak = (p: Made): Promise<Result<unknown, ProviderError>> =>
  p.tts.synthesize('Hi', 'azure:en-US-AvaNeural', { timeoutMs: 5000 });

const redirectReply =
  (status: number): Reply =>
  () =>
    new Response(null, { status, headers: { Location: 'https://evil.example/x' } });

/** status 0 的回應（Response.error()；手動轉址在瀏覽器會是 opaqueredirect，同樣 status 0）。 */
const opaque: Reply = () => Response.error();

describe('Azure Speech 不跟著轉址', () => {
  it('(AC-T17-12) (TC-21) 發音評估與 TTS 的 fetch 都帶 redirect: manual', async () => {
    const a = make(text(200, '{"RecognitionStatus":"NoMatch"}'));
    expectOk(await assess(a));
    expect(a.calls.map((c) => c.redirect)).toEqual(['manual']);
    const s = make(() => new Response(new Uint8Array(8).fill(1), { status: 200 }));
    expectOk(await speak(s));
    expect(s.calls.map((c) => c.redirect)).toEqual(['manual']);
  });

  it('(AC-T17-13) (TC-22) 3xx → unavailable、含狀態、fetch 只 1 次、不碰 evil.example', async () => {
    for (const status of [301, 302, 307, 308]) {
      for (const run of [assess, speak]) {
        const p = make(redirectReply(status));
        const e = expectErr(await run(p));
        expect(e.kind).toBe('unavailable');
        expect(e.message).toContain(String(status));
        expect(e.message).not.toContain(KEY);
        expect(p.calls).toHaveLength(1);
        expect(p.calls.some((c) => c.url.includes('evil.example'))).toBe(false);
      }
    }
  });

  it('(AC-T17-13) (TC-23) opaqueredirect（status 0）→ unavailable、redirect not followed、fetch 只 1 次', async () => {
    for (const run of [speak, assess]) {
      const p = make(opaque);
      const e = expectErr(await run(p));
      expect(e.kind).toBe('unavailable');
      expect(e.message).toContain('redirect not followed');
      expect(p.calls).toHaveLength(1);
    }
  });

  it('(AC-T17-15) (TC-25) 金鑰原值帶換行：伺服器帶出 trim 後的金鑰 → message 不含金鑰、含 [redacted]', async () => {
    const config = expectOk(loadAzureSpeechConfig((n) => (n === 'AZURE_SPEECH_KEY' ? 'test-secret-123\n' : REGION)));
    const f = fakeFetch(text(400, 'bad request for key test-secret-123'));
    const p = createAzureSpeechProviders({ ...config, fetch: f.fetch });
    const e = expectErr(await p.tts.synthesize('Hi', 'azure:en-US-AvaNeural', { timeoutMs: 5000 }));
    expect(e.message).not.toContain('test-secret-123');
    expect(e.message).toContain('[redacted]');
    expect(f.calls[0]?.headers.get('Ocp-Apim-Subscription-Key')).toBe('test-secret-123');
  });
});
