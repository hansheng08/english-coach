import { SettingsPatchSchema, SettingsSchema } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { mergeSettings } from './merge.ts';

const patchOf = (p: unknown) => SettingsPatchSchema.parse(p);

describe('mergeSettings (AC-T20-2)', () => {
  it('(AC-T20-2) (TC-2) groups merge key by key; srs is replaced whole; m2_seen is a union', () => {
    const current = SettingsSchema.parse({ llm: { model: 'gemini-3.8-flash' }, ui: { m2_seen: [15] } });
    const srs = { step_days: [2, 5, 9], after_last_days: 10, forgot_days: 1 };
    const out = mergeSettings(current, patchOf({ llm: { provider: 'gemini-paid' }, srs, ui: { m2_seen: [60] } }));
    expect(out.llm).toEqual({ provider: 'gemini-paid', model: 'gemini-3.8-flash', diagnose_model: null });
    expect(out.srs.step_days).toEqual([2, 5, 9]);
    expect(out.ui.m2_seen).toEqual([15, 60]);
    expect(mergeSettings(out, patchOf({ ui: { m2_seen: [] } })).ui.m2_seen).toEqual([15, 60]);
  });

  it('(AC-T72-3) (TC-4) shadow_auto_listen and m2_seen do not overwrite each other', () => {
    const current = SettingsSchema.parse({ ui: { m2_seen: [15], shadow_auto_listen: true } });
    const seenOnly = mergeSettings(current, patchOf({ ui: { m2_seen: [60] } }));
    expect(seenOnly.ui).toEqual({ m2_seen: [15, 60], shadow_auto_listen: true });
    const flagOnly = mergeSettings(seenOnly, patchOf({ ui: { shadow_auto_listen: false } }));
    expect(flagOnly.ui).toEqual({ m2_seen: [15, 60], shadow_auto_listen: false });
    expect(mergeSettings(flagOnly, patchOf({})).ui.shadow_auto_listen).toBe(false);
  });

  it('(AC-T20-2) (TC-3) paid keys and unknown keys are rejected by the patch schema', () => {
    expect(SettingsPatchSchema.safeParse({ paid_consent_at: '2026-11-01T00:00:00Z' }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ monthly_paid_cap_ntd: 5 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ foo: 1 }).success).toBe(false);
  });

  it('(AC-T20-2) an empty patch changes nothing and the paid keys are kept', () => {
    const current = SettingsSchema.parse({ paid_consent_at: '2026-11-01T00:00:00Z', monthly_paid_cap_ntd: 300 });
    expect(mergeSettings(current, patchOf({}))).toEqual(current);
  });
});
