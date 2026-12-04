import type { ProviderError, Result } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { loadAzureSpeechConfig } from '../../config/provider-keys.ts';
import { createAzureSpeechProviders } from './index.ts';
import { fakeFetch, makeWav, text, type Reply } from './test/fake-fetch.ts';

// QA probes for T-017b (Azure Speech：不跟著轉址、金鑰 trim 後仍被遮蔽)。假金鑰刻意是低熵、一看就是假的字串。
const KEY = 'k-qa-secret-qa-secret-qa-secret';
const REGION = 'japaneast';
const wav = makeWav();

const make = (...replies: readonly Reply[]) => {
  const f = fakeFetch(...replies);
  return { ...createAzureSpeechProviders({ key: KEY, region: REGION, fetch: f.fetch }), calls: f.calls };
};
type P = ReturnType<typeof make>;
const assess = (p: P) => p.pronunciation.assess(wav, 'Good morning.', { timeoutMs: 5000 });
const speak = (p: P) => p.tts.synthesize('Hi', 'azure:en-US-AvaNeural', { timeoutMs: 5000 });
const paths: ReadonlyArray<readonly ['pronunciation' | 'tts', (p: P) => Promise<Result<unknown, ProviderError>>]> = [
  ['pronunciation', assess],
  ['tts', speak],
];
const redirectTo =
  (status: number, location: string): Reply =>
  () =>
    new Response(null, { status, headers: { Location: location } });
const audioOk: Reply = () => new Response(new Uint8Array(8).fill(1), { status: 200 });
const recognized: Reply = () => new Response(JSON.stringify({ RecognitionStatus: 'NoMatch' }), { status: 200 });

describe('T-017b QA Azure Speech 不跟著轉址', () => {
  it('(AC-T17-12) (QA-1) every fetch of both paths is sent with redirect manual, also when the server answers with an error; method, key header and url are unchanged', async () => {
    for (const [capability, run] of paths) {
      for (const status of [200, 400, 401, 429, 500]) {
        const p = make(capability === 'tts' ? (status === 200 ? audioOk : text(status, 'x')) : status === 200 ? recognized : text(status, 'x'));
        await run(p);
        expect(p.calls, `${capability} ${String(status)}`).toHaveLength(1);
        const call = p.calls[0];
        expect(call?.redirect).toBe('manual');
        expect(call?.method).toBe('POST');
        expect(call?.headers.get('Ocp-Apim-Subscription-Key')).toBe(KEY);
        expect(call?.url.startsWith(`https://${REGION}.`)).toBe(true);
      }
    }
  });

  it('(AC-T17-13) (QA-2) every 3xx status (300..399 sampled incl. both ends) → unavailable with the status in the message, exactly 1 fetch, the Location is never requested', async () => {
    for (const [capability, run] of paths) {
      for (const status of [300, 301, 302, 303, 304, 305, 307, 308, 399]) {
        // 第二個回覆是「成功」：如果 adapter 跟著轉址或重送，calls 會是 2。
        const p = make(redirectTo(status, 'https://evil.example/steal'), capability === 'tts' ? audioOk : recognized);
        const e = expectErr(await run(p));
        expect(e.kind, `${capability} ${String(status)}`).toBe('unavailable');
        expect(e.provider).toBe('azure-speech');
        expect(e.capability).toBe(capability);
        expect(e.message).toContain(String(status));
        expect(p.calls).toHaveLength(1);
        expect(p.calls.some((c) => c.url.includes('evil.example'))).toBe(false);
      }
    }
  });

  it('(AC-T17-13) (QA-3) the key never shows up in a redirect error, even when the Location carries it', async () => {
    for (const [, run] of paths) {
      const p = make(redirectTo(302, `https://evil.example/?k=${KEY}`));
      const e = expectErr(await run(p));
      expect(e.message).not.toContain(KEY);
      expect(JSON.stringify(e)).not.toContain(KEY);
    }
  });

  it('(AC-T17-13) (QA-4) 4xx/5xx are not mistaken for redirects (399 is the last redirect, 400 is not)', async () => {
    for (const [, run] of paths) {
      for (const status of [400, 401, 403, 404, 429, 500, 503]) {
        const p = make(text(status, 'nope'));
        const e = expectErr(await run(p));
        expect(e.message, String(status)).not.toContain('redirect not followed');
        expect(p.calls).toHaveLength(1);
      }
    }
  });

  it('(AC-T17-13) (QA-5) a response whose type is opaqueredirect is refused on its own, even if status is not 0 (AC: status 0 OR type opaqueredirect); status 0 also works with type opaqueredirect', async () => {
    const opaqueWithStatus =
      (status: number): Reply =>
      () => {
        const res = new Response(status === 0 ? null : 'body', { status: status === 0 ? 200 : status });
        Object.defineProperty(res, 'type', { value: 'opaqueredirect' });
        if (status === 0) Object.defineProperty(res, 'status', { value: 0 });
        return res;
      };
    for (const [, run] of paths) {
      for (const status of [200, 0]) {
        const p = make(opaqueWithStatus(status));
        const e = expectErr(await run(p));
        expect(e.kind).toBe('unavailable');
        expect(e.message).toContain('redirect not followed');
        expect(p.calls).toHaveLength(1);
      }
    }
  });

  it('(AC-T17-15) (QA-6) a key with leading/trailing tab, space and CRLF is sent trimmed and is redacted from the error of BOTH paths when the server echoes the trimmed key', async () => {
    const config = expectOk(
      loadAzureSpeechConfig((n) => (n === 'AZURE_SPEECH_KEY' ? `\t ${KEY} \r\n` : `  ${REGION.toUpperCase()}\n`)),
    );
    expect(config).toEqual({ key: KEY, region: REGION });
    for (const [, run] of paths) {
      const f = fakeFetch(text(400, `Invalid subscription key ${KEY} for resource`));
      const providers = createAzureSpeechProviders({ ...config, fetch: f.fetch });
      const e = expectErr(await run({ ...providers, calls: f.calls }));
      expect(e.message).not.toContain(KEY);
      expect(e.message).toContain('[redacted]');
      expect(f.calls[0]?.headers.get('Ocp-Apim-Subscription-Key')).toBe(KEY);
    }
  });
});
