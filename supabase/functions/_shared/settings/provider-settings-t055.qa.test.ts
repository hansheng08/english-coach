// QA probe for T-055 AC-T55-6 (TC-10): the factory's write must stay not stubbed (the existing test only checks setPaidConsent).
import { SettingsSchema } from '@english-coach/contracts';
import { expectErr } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { makeTestSettingsStore } from '../db/test/fakes.ts';

describe('makeTestSettingsStore write default (T-055 QA)', () => {
  it('(AC-T55-6) (TC-10) QA: write without an override is not stubbed: write', async () => {
    const store = makeTestSettingsStore();
    const e = expectErr(await store.write(SettingsSchema.parse({}), null));
    expect(e.kind).toBe('internal');
    expect(e.message).toBe('not stubbed: write');
  });

  it('(AC-T55-6) (TC-10) QA: setPaidConsent without an override is not stubbed: setPaidConsent', async () => {
    const store = makeTestSettingsStore();
    const e = expectErr(await store.setPaidConsent(false, null));
    expect(e.kind).toBe('internal');
    expect(e.message).toBe('not stubbed: setPaidConsent');
  });
});
