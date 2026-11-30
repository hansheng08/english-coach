import { SettingsPatchSchema, SettingsSchema, type SettingsPatch } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { mergeSettings } from './merge.ts';

// QA probes for T-020 AC-T20-2 (TC-2): group-by-group merge, whole-group replacement, union that never shrinks.
const patchOf = (p: unknown) => SettingsPatchSchema.parse(p);
/** A patch carrying an explicit undefined, which parsing would never produce. */
const asPatch = (v: unknown): SettingsPatch => v as SettingsPatch;
const CONSENT = { paid_consent_at: '2026-11-01T00:00:00.000Z', monthly_paid_cap_ntd: 300 };

describe('QA T-020 mergeSettings', () => {
  it('(AC-T20-2) (TC-2) every provider group and cards merge key by key: untouched keys and untouched groups stay as they were', () => {
    const cur = SettingsSchema.parse({
      llm: { model: 'gemini-3.8-flash', diagnose_model: 'gemini-3.1-flash-lite' },
      stt: { model: 'azure-stt-short', provider: 'azure-speech' },
      pronunciation: { scoring: false },
      tts: { provider: 'gemini', voice: 'gemini:Puck' },
      cards: { prefetch: false },
    });
    const out = mergeSettings(
      cur,
      patchOf({ llm: { provider: 'gemini-paid' }, stt: { model: 'gemini-3.5-transcribe' }, pronunciation: { provider: 'azure-speech-paid' }, tts: { voice: 'gemini:Kore' }, cards: {} }),
    );
    expect(out.llm).toEqual({ provider: 'gemini-paid', model: 'gemini-3.8-flash', diagnose_model: 'gemini-3.1-flash-lite' });
    expect(out.stt).toEqual({ provider: 'azure-speech', model: 'gemini-3.5-transcribe' });
    expect(out.pronunciation).toEqual({ provider: 'azure-speech-paid', scoring: false });
    expect(out.tts).toEqual({ provider: 'gemini', voice: 'gemini:Kore' });
    expect(out.cards).toEqual({ prefetch: false });
    expect(out.srs).toEqual(cur.srs);
    expect(out.news).toEqual(cur.news);
  });

  it('(AC-T20-2) (TC-2) a key that is present but undefined in the patch does not wipe the stored value', () => {
    const cur = SettingsSchema.parse({ llm: { model: 'gemini-3.8-flash' } });
    const patch = asPatch({ llm: { model: undefined, provider: 'gemini-paid' } });
    expect(mergeSettings(cur, patch).llm).toEqual({ provider: 'gemini-paid', model: 'gemini-3.8-flash', diagnose_model: null });
  });

  it('(AC-T20-2) (TC-2) an explicit null clears diagnose_model, false turns a flag off, and true turns it back on', () => {
    const cur = SettingsSchema.parse({ llm: { diagnose_model: 'gemini-3.8-flash' } });
    expect(mergeSettings(cur, patchOf({ llm: { diagnose_model: null } })).llm.diagnose_model).toBeNull();
    expect(mergeSettings(cur, patchOf({ pronunciation: { scoring: false } })).pronunciation.scoring).toBe(false);
    const off = mergeSettings(cur, patchOf({ cards: { prefetch: false } }));
    expect(off.cards.prefetch).toBe(false);
    expect(mergeSettings(off, patchOf({ cards: { prefetch: true } })).cards.prefetch).toBe(true);
  });

  it('(AC-T20-2) (TC-2) srs and news are replaced as a whole: the patch value wins for every key, even where it equals the default', () => {
    const cur = SettingsSchema.parse({ srs: { step_days: [2, 5, 9], after_last_days: 20, forgot_days: 2 }, news: { lookback_hours: 100 } });
    const out = mergeSettings(cur, patchOf({ srs: { step_days: [3, 7, 14] }, news: { lookback_hours: 24 } }));
    expect(out.srs).toEqual({ step_days: [3, 7, 14], after_last_days: 14, forgot_days: 1 });
    expect(out.news.lookback_hours).toBe(24);
    expect(out.news.rotation_order).toEqual(SettingsSchema.parse({}).news.rotation_order);
  });

  it('(AC-T20-2) (TC-2) m2_seen is a sorted union without duplicates and never shrinks, whatever the patch says', () => {
    const cur = SettingsSchema.parse({ ui: { m2_seen: [60, 15] } });
    expect(mergeSettings(cur, patchOf({})).ui.m2_seen).toEqual([60, 15].sort((a, b) => a - b));
    expect(mergeSettings(cur, patchOf({ ui: { m2_seen: [] } })).ui.m2_seen).toEqual([15, 60]);
    expect(mergeSettings(cur, patchOf({ ui: { m2_seen: [15, 15] } })).ui.m2_seen).toEqual([15, 60]);
    expect(mergeSettings(SettingsSchema.parse({}), patchOf({ ui: { m2_seen: [60, 15, 60] } })).ui.m2_seen).toEqual([15, 60]);
  });

  it('(AC-T20-2) (TC-2) the paid keys are carried over untouched and the inputs are not mutated', () => {
    const cur = SettingsSchema.parse({ ...CONSENT, ui: { m2_seen: [15] }, llm: { model: 'gemini-3.8-flash' } });
    const before = JSON.stringify(cur);
    const patch = patchOf({ llm: { model: 'gemini-3.1-flash-lite' }, ui: { m2_seen: [60] }, srs: { step_days: [2, 4, 8] } });
    const patchBefore = JSON.stringify(patch);
    const out = mergeSettings(cur, patch);
    expect(out.paid_consent_at).toBe(CONSENT.paid_consent_at);
    expect(out.monthly_paid_cap_ntd).toBe(300);
    expect(JSON.stringify(cur)).toBe(before);
    expect(JSON.stringify(patch)).toBe(patchBefore);
    expect(out.ui.m2_seen).not.toBe(cur.ui.m2_seen);
    expect(SettingsSchema.safeParse(out).success).toBe(true);
  });
});
