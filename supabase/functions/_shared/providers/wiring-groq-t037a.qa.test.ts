import { NtdSchema, type SttProvider } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from './registry.ts';
import { createProviders } from './wiring.ts';

// QA probes for T-037a Groq wiring (AC-T37-2). Fake low-entropy key; no network.
const KEY = 'k-qa-secret-qa-secret-qa-secret';
const ZERO = NtdSchema.parse(0);
const envWith = (vars: Readonly<Record<string, string>>) => (name: string) => vars[name];

describe('T-037a QA: Groq wiring (AC-T37-2)', () => {
  it('(QA-T37-29) (AC-T37-2) with only a Groq key, stt is the free Groq adapter sending that key through the injected fetch; llm and tts stay not_configured without leaking it', async () => {
    const seen: (string | null)[] = [];
    const fakeFetch = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get('Authorization'));
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    const reg = createProviders({ env: envWith({ GROQ_API_KEY: `  ${KEY}  ` }), fetch: fakeFetch });
    const stt: SttProvider = expectOk(reg.resolve('stt', DEFAULT_SETTINGS, ZERO));
    expect([stt.id, stt.tier, stt.capability]).toEqual(['groq', 'free', 'stt']);
    await stt.transcribe({ format: 'webm-opus', bytes: new Uint8Array([1]) }, { language: 'en', wordTimestamps: true, timeoutMs: 1000 });
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([`Bearer ${KEY}`]);
    for (const cap of ['llm', 'tts', 'pronunciation'] as const) {
      const e = expectErr(reg.resolve(cap, DEFAULT_SETTINGS, ZERO));
      expect(e.kind).toBe('not_configured');
      expect(JSON.stringify(e)).not.toContain('qa-secret');
    }
  });

  it('(QA-T37-30) (AC-T37-2) an empty or tab/newline-only key is not_configured for stt and never calls fetch', () => {
    const noFetch = vi.fn(() => Promise.reject(new Error('no network in QA probes')));
    for (const value of ['', '\t\n ']) {
      const e = expectErr(createProviders({ env: envWith({ GROQ_API_KEY: value }), fetch: noFetch }).resolve('stt', DEFAULT_SETTINGS, ZERO));
      expect(e.kind).toBe('not_configured');
    }
    expect(noFetch).not.toHaveBeenCalled();
  });
});
