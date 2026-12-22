import { MONTHLY_PAID_CAP_NTD_MAX, MonthlyPaidCapNtdSchema, SettingsSchema, type SettingsPatch } from '@english-coach/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApi, MOCK_PAID_USAGE_NTD } from './index';

// QA probes for T-020 AC-T20-15 (TC-22): the mock client keeps settings in memory, checks patches with the contracts schemas, and never touches the network.
/** A patch the type system would refuse (that is the point of these probes). */
const asPatch = (v: unknown): SettingsPatch => v as SettingsPatch;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('QA T-020 mock settings', () => {
  it('(AC-T20-15) (TC-22) get and save never call fetch; the first read is the defaults with the mock usage; each runtime starts fresh', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('network')));
    vi.stubGlobal('fetch', fetchSpy);
    const a = createMockApi('').client;
    const first = await a.getSettings();
    expect(first.ok && first.value.settings).toEqual(SettingsSchema.parse({}));
    expect(first.ok && first.value.paidUsageThisMonthNtd).toBe(MOCK_PAID_USAGE_NTD);
    await a.saveSettings({ llm: { model: 'gemini-3.8-flash' } });
    const again = await a.getSettings();
    expect(again.ok && again.value.settings.llm.model).toBe('gemini-3.8-flash');
    const other = await createMockApi('').client.getSettings();
    expect(other.ok && other.value.settings.llm.model).toBe('gemini-3.5-flash-lite');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('(AC-T20-15) (TC-22) a patch changes group by group, srs is replaced whole, m2_seen only grows, and the response equals what a later read returns', async () => {
    const c = createMockApi('').client;
    const r1 = await c.saveSettings({ llm: { provider: 'gemini', model: 'gemini-3.8-flash' }, ui: { m2_seen: [60] } });
    const r2 = await c.saveSettings({ llm: { diagnose_model: 'gemini-3.1-flash-lite' }, ui: { m2_seen: [15] }, srs: { step_days: [2, 4, 8], after_last_days: 14, forgot_days: 1 } });
    const r3 = await c.saveSettings({ ui: { m2_seen: [] } });
    expect(r1.ok && r1.value.settings.llm.model).toBe('gemini-3.8-flash');
    expect(r2.ok && r2.value.settings.llm).toEqual({ provider: 'gemini', model: 'gemini-3.8-flash', diagnose_model: 'gemini-3.1-flash-lite' });
    expect(r2.ok && r2.value.settings.srs).toEqual({ step_days: [2, 4, 8], after_last_days: 14, forgot_days: 1 });
    expect(r2.ok && r2.value.settings.ui.m2_seen).toEqual([15, 60]);
    expect(r3.ok && r3.value.settings.ui.m2_seen).toEqual([15, 60]);
    const read = await c.getSettings();
    expect(read).toEqual(r3);
  });

  it('(AC-T20-15) (TC-22) a patch the schema rejects returns a validation error with the path and leaves the stored value alone', async () => {
    const c = createMockApi('').client;
    for (const bad of [{ llm: { provider: 'groq' } }, { foo: 1 }, { paid_consent_at: '2026-11-01T00:00:00Z' }, { srs: { step_days: [3, 2, 14] } }, { paid: { consent: true } }]) {
      const r = await c.saveSettings(asPatch(bad));
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error.kind).toBe('validation');
      expect(!r.ok && r.error.kind === 'validation' && r.error.issues.length).toBeGreaterThan(0);
    }
    const srsBad = await c.saveSettings(asPatch({ srs: { step_days: [3, 2, 14] } }));
    expect(!srsBad.ok && srsBad.error.kind === 'validation' && srsBad.error.issues.map((i) => i.path)).toContain('srs.step_days.1');
    // T-067（AC-T67-1）：預設 tts 改為 gemini＋gemini:Kore，所以改供應商為 azure-speech 才會是前綴不符。
    const mismatch = await c.saveSettings({ tts: { provider: 'azure-speech' } });
    expect(!mismatch.ok && mismatch.error.kind === 'validation' && mismatch.error.issues.map((i) => i.path)).toContain('tts.voice');
    const read = await c.getSettings();
    expect(read.ok && read.value.settings).toEqual(SettingsSchema.parse({}));
  });

  it('(AC-T20-15) (TC-22) paid: consent sets a timestamp and the cap; withdrawing clears both; a bad cap is refused; the usage never changes', async () => {
    const c = createMockApi('').client;
    const on = await c.saveSettings({ paid: { consent: true, monthly_cap_ntd: MonthlyPaidCapNtdSchema.parse(0) } });
    expect(on.ok && on.value.settings.paid_consent_at).not.toBeNull();
    expect(on.ok && on.value.settings.monthly_paid_cap_ntd).toBe(0);
    expect(on.ok && Number.isNaN(Date.parse(on.value.settings.paid_consent_at ?? ''))).toBe(false);
    const cap = await c.saveSettings({ paid: { consent: true, monthly_cap_ntd: MonthlyPaidCapNtdSchema.parse(MONTHLY_PAID_CAP_NTD_MAX) } });
    expect(cap.ok && cap.value.settings.monthly_paid_cap_ntd).toBe(1000);
    const tooBig = await c.saveSettings(asPatch({ paid: { consent: true, monthly_cap_ntd: 1001 } }));
    expect(tooBig.ok).toBe(false);
    const stillOn = await c.getSettings();
    expect(stillOn.ok && stillOn.value.settings.monthly_paid_cap_ntd).toBe(1000);
    const off = await c.saveSettings({ paid: { consent: false } });
    expect(off.ok && off.value.settings.paid_consent_at).toBeNull();
    expect(off.ok && off.value.settings.monthly_paid_cap_ntd).toBeNull();
    expect(off.ok && off.value.paidUsageThisMonthNtd).toBe(MOCK_PAID_USAGE_NTD);
  });

  it('(AC-T20-15) (TC-22) slot_start in a patch is stored and returned; without it the stored slot stays; the error scenario fails every save and keeps the data', async () => {
    const c = createMockApi('').client;
    const slot = { morning: '08:00', noon: '13:00', evening: '22:00' };
    const saved = await c.saveSettings({ slot_start: slot });
    expect(saved.ok && saved.value.slotStart).toEqual(slot);
    const next = await c.saveSettings({ cards: { prefetch: false } });
    expect(next.ok && next.value.slotStart).toEqual(slot);
    const bad = await c.saveSettings({ slot_start: { morning: '10:00', noon: '10:10', evening: '21:00' } });
    expect(bad.ok).toBe(false);

    const failing = createMockApi('?scenario=error').client;
    const r = await failing.saveSettings({ cards: { prefetch: false } });
    expect(r.ok).toBe(false);
    const read = await failing.getSettings();
    expect(read.ok && read.value.settings.cards.prefetch).toBe(true);
  });
});
