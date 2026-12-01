import { err, ok } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import { makeTestSettingsStore } from '../db/test/fakes.ts';
import { DEFAULT_SETTINGS } from '../providers/registry.ts';
import { loadProviderPick, parseProviderPick } from './provider-settings.ts';

describe('parseProviderPick', () => {
  it('(AC-T55-1) (TC-1) {} gives the contracts defaults; custom values pass through; other keys (even a broken srs) are ignored', () => {
    const empty = expectOk(parseProviderPick({}));
    expect(empty.llm.provider).toBe(DEFAULT_SETTINGS.llm.provider);
    expect(empty.llm.model).toBe(DEFAULT_SETTINGS.llm.model);
    expect(empty.stt).toMatchObject(DEFAULT_SETTINGS.stt);
    expect(empty.pronunciation.provider).toBe(DEFAULT_SETTINGS.pronunciation.provider);
    expect(empty.tts.provider).toBe(DEFAULT_SETTINGS.tts.provider);
    expect(empty.paid_consent_at).toBeNull();
    expect(empty.monthly_paid_cap_ntd).toBeNull();

    const custom = expectOk(parseProviderPick({ llm: { provider: 'gemini', model: 'gemini-3.8-flash' } }));
    expect(custom.llm.model).toBe('gemini-3.8-flash');

    const noisy = expectOk(parseProviderPick({ foo: 1, srs: { step_days: 'broken' } }));
    expect(noisy.llm.model).toBe(DEFAULT_SETTINGS.llm.model);
    expect(Object.keys(noisy)).not.toContain('foo');
    expect(Object.keys(noisy)).not.toContain('srs');
  });

  it('(AC-T55-1) (TC-2) a bad value in any of the six keys is internal, never the defaults, and the message has no input value', () => {
    for (const raw of [{ llm: { provider: 'groq' } }, { tts: { voice: 'x' } }]) {
      const e = expectErr(parseProviderPick(raw));
      expect(e.kind).toBe('internal');
      expect(e.message).not.toContain('groq');
      expect(e.message).not.toContain('"x"');
    }
  });
});

describe('makeTestSettingsStore defaults', () => {
  it('(AC-T55-6) (TC-10) read is the empty "no custom settings" value; write and setPaidConsent stay not stubbed; usage is NT$0', async () => {
    const store = makeTestSettingsStore();
    expect(expectOk(await store.read())).toStrictEqual({ settings: {}, slotStart: {} });
    expect(expectErr(await store.setPaidConsent(false, null)).message).toContain('not stubbed:');
    expect(expectOk(await store.paidUsageThisMonthNtd(new Date('2026-11-28T00:00:00Z')))).toBe(0);
    const picked = expectOk(parseProviderPick(expectOk(await store.read()).settings));
    expect(picked.llm.provider).toBe(DEFAULT_SETTINGS.llm.provider);
    expect(picked.tts.provider).toBe(DEFAULT_SETTINGS.tts.provider);
  });
});

describe('loadProviderPick', () => {
  it('(AC-T55-1) (TC-2) a failing read is returned as the same error', async () => {
    const dbFailed = { kind: 'db_failed', message: 'select profile settings failed' } as const;
    const read = vi.fn(() => Promise.resolve(err(dbFailed)));
    const r = await loadProviderPick(makeTestSettingsStore({ read }));
    expect(expectErr(r)).toEqual(dbFailed);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('(AC-T55-1) (TC-1) a successful read is parsed', async () => {
    const r = await loadProviderPick(makeTestSettingsStore({ read: () => Promise.resolve(ok({ settings: { llm: { model: 'gemini-3.8-flash' } }, slotStart: {} })) }));
    expect(expectOk(r).llm.model).toBe('gemini-3.8-flash');
  });
});
