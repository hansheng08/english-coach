import { NtdSchema, type SttProvider } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from './registry.ts';
import { createProviders } from './wiring.ts';

const GROQ_KEY = 'groq-key-not-real';
const ZERO = NtdSchema.parse(0);
const envWith = (vars: Readonly<Record<string, string>>) => (name: string) => vars[name];

const AUDIO = { format: 'webm-opus', bytes: new Uint8Array([1, 2, 3]) } as const;
const OPTS = { language: 'en', wordTimestamps: true, timeoutMs: 1000 } as const;

describe('createProviders with Groq (T-037a, ARCHITECTURE §5.4.1)', () => {
  it('(AC-T37-2) (TC-2) a Groq key makes the default stt the free Groq adapter, called with that key', async () => {
    const calls: { readonly url: string; readonly auth: string | null }[] = [];
    const fakeFetch = vi.fn((input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, auth: new Headers(init?.headers).get('Authorization') });
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    const reg = createProviders({ env: envWith({ GROQ_API_KEY: GROQ_KEY }), fetch: fakeFetch });
    const stt: SttProvider = expectOk(reg.resolve('stt', DEFAULT_SETTINGS, ZERO));
    expect(stt.id).toBe('groq');
    expect(stt.tier).toBe('free');
    expect(fakeFetch).not.toHaveBeenCalled();

    await stt.transcribe(AUDIO, OPTS);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('api.groq.com');
    expect(calls[0]?.auth).toBe(`Bearer ${GROQ_KEY}`);
  });

  it('(AC-T37-2) (TC-3) a missing or blank key is not_configured and the message holds no key', () => {
    const noFetch = vi.fn(() => Promise.reject(new Error('network is not allowed in tests')));
    for (const env of [() => undefined, envWith({ GROQ_API_KEY: '   ' })]) {
      const reg = createProviders({ env, fetch: noFetch });
      const e = expectErr(reg.resolve('stt', DEFAULT_SETTINGS, ZERO));
      expect(e.kind).toBe('not_configured');
      expect(JSON.stringify(e)).not.toContain('key-not-real');
    }
    expect(noFetch).not.toHaveBeenCalled();
  });

  it('(AC-T37-2) (TC-3) Gemini and Azure results do not change when a Groq key is set', () => {
    const env = envWith({ GROQ_API_KEY: GROQ_KEY, GEMINI_API_KEY: 'gemini-key-not-real', AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'eastasia' });
    const reg = createProviders({ env, fetch: vi.fn(() => Promise.reject(new Error('no network'))) });
    expect(expectOk(reg.resolve('llm', DEFAULT_SETTINGS, ZERO)).id).toBe('gemini');
    expect(expectOk(reg.resolve('tts', DEFAULT_SETTINGS, ZERO)).id).toBe('gemini');
    expect(expectOk(reg.resolve('tts', { ...DEFAULT_SETTINGS, tts: { provider: 'azure-speech' } }, ZERO)).id).toBe('azure-speech');
    expect(expectOk(reg.resolve('pronunciation', DEFAULT_SETTINGS, ZERO)).id).toBe('azure-speech');
    const without = createProviders({ env: () => undefined, fetch: vi.fn(() => Promise.reject(new Error('no network'))) });
    expect(expectErr(without.resolve('llm', DEFAULT_SETTINGS, ZERO)).kind).toBe('not_configured');
    expect(expectErr(without.resolve('tts', DEFAULT_SETTINGS, ZERO)).kind).toBe('not_configured');
  });
});
