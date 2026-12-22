import { describe, expect, it } from 'vitest';
import { USD_TO_NTD } from './billing.ts';
import { VOICE_IDS } from './ids.ts';
import {
  MONTHLY_PAID_CAP_NTD_MAX,
  MONTHLY_PAID_CAP_NTD_PREFILL,
  MonthlyPaidCapNtdSchema,
  SettingsPatchSchema,
  SettingsResponseSchema,
  SettingsSchema,
  SlotStartSchema,
  SrsSettingsSchema,
} from './settings.ts';

// QA probes for T-020 AC-T20-1, AC-T20-2, AC-T20-7 (ARCHITECTURE §4.15.1, §4.15.2, §4.15.5).
const paths = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }): string[] =>
  r.success || r.error === undefined ? [] : r.error.issues.map((i) => i.path.map(String).join('.'));
const CONSENT_AT = '2026-11-01T00:00:00.000Z';

describe('QA T-020 SettingsSchema', () => {
  it('(AC-T20-1) (TC-1) every default is the free option and the srs defaults are 3/7/14, 14, 1 (PRD AC-09)', () => {
    const s = SettingsSchema.parse({});
    expect(s.srs).toEqual({ step_days: [3, 7, 14], after_last_days: 14, forgot_days: 1 });
    expect(s.llm.diagnose_model).toBeNull();
    expect(s.pronunciation.scoring).toBe(true);
    expect(s.news.rotation_order).toHaveLength(3);
    // each parse gives fresh arrays: mutating one result must not leak into the next
    s.ui.m2_seen.push(15);
    s.srs.step_days[0] = 99;
    expect(SettingsSchema.parse({}).ui.m2_seen).toEqual([]);
    expect(SettingsSchema.parse({}).srs.step_days[0]).toBe(3);
  });

  it('(AC-T20-1) (TC-1) a voice has to belong to the provider: both prefixes, all four providers', () => {
    const azure = VOICE_IDS.filter((v) => v.startsWith('azure:'));
    const gemini = VOICE_IDS.filter((v) => v.startsWith('gemini:'));
    expect(azure).toHaveLength(2);
    // T-067（AC-T67-1、ARCH v1.33 §5.0.3）：Gemini 內建語音由 2 個擴為 30 個。
    expect(gemini).toHaveLength(30);
    for (const provider of ['azure-speech', 'azure-speech-paid'] as const) {
      for (const v of azure) expect(SettingsSchema.safeParse({ tts: { provider, voice: v } }).success).toBe(true);
      for (const v of gemini) expect(paths(SettingsSchema.safeParse({ tts: { provider, voice: v } }))).toContain('tts.voice');
    }
    for (const provider of ['gemini', 'gemini-paid'] as const) {
      for (const v of gemini) expect(SettingsSchema.safeParse({ tts: { provider, voice: v } }).success).toBe(true);
      for (const v of azure) expect(paths(SettingsSchema.safeParse({ tts: { provider, voice: v } }))).toContain('tts.voice');
    }
  });

  it('(AC-T20-1) (TC-1) each group accepts only its own provider ids and model ids', () => {
    expect(paths(SettingsSchema.safeParse({ llm: { provider: 'azure-speech' } }))).toContain('llm.provider');
    expect(paths(SettingsSchema.safeParse({ pronunciation: { provider: 'gemini' } }))).toContain('pronunciation.provider');
    expect(paths(SettingsSchema.safeParse({ stt: { provider: 'webspeech' } }))).toContain('stt.provider');
    expect(paths(SettingsSchema.safeParse({ llm: { model: 'whisper-large-v3-turbo' } }))).toContain('llm.model');
    expect(paths(SettingsSchema.safeParse({ stt: { model: 'gemini-3.8-flash' } }))).toContain('stt.model');
    expect(paths(SettingsSchema.safeParse({ ui: { m2_seen: [30] } }))).toContain('ui.m2_seen.0');
    expect(SettingsSchema.safeParse({ llm: { diagnose_model: 'gemini-3.8-flash' } }).success).toBe(true);
    expect(SettingsSchema.safeParse({ llm: { diagnose_model: 'nope' } }).success).toBe(false);
    for (const provider of ['groq', 'gemini', 'gemini-paid', 'azure-speech', 'azure-speech-paid'] as const) {
      expect(SettingsSchema.safeParse({ stt: { provider } }).success).toBe(true);
    }
  });

  it('(AC-T20-7) (TC-11) consent and the cap go together: a stored consent needs a cap, 0 counts as a cap, the timestamp needs an offset', () => {
    expect(paths(SettingsSchema.safeParse({ paid_consent_at: CONSENT_AT }))).toContain('monthly_paid_cap_ntd');
    expect(paths(SettingsSchema.safeParse({ paid_consent_at: CONSENT_AT, monthly_paid_cap_ntd: null }))).toContain('monthly_paid_cap_ntd');
    expect(SettingsSchema.safeParse({ paid_consent_at: CONSENT_AT, monthly_paid_cap_ntd: 0 }).success).toBe(true);
    expect(SettingsSchema.safeParse({ paid_consent_at: CONSENT_AT, monthly_paid_cap_ntd: 1000 }).success).toBe(true);
    expect(SettingsSchema.safeParse({ paid_consent_at: CONSENT_AT, monthly_paid_cap_ntd: 1001 }).success).toBe(false);
    expect(SettingsSchema.safeParse({ paid_consent_at: '2026-11-01 00:00', monthly_paid_cap_ntd: 5 }).success).toBe(false);
    // no consent: a null cap is the default; a stored cap without consent is tolerated
    expect(SettingsSchema.parse({}).monthly_paid_cap_ntd).toBeNull();
    expect(SettingsSchema.safeParse({ monthly_paid_cap_ntd: 200 }).success).toBe(true);
  });

  it('(AC-T20-7) (TC-11) the cap schema: integers 0..1000 only, numbers not strings; the prefill is 300 and inside the range; the rate is 35', () => {
    expect(MONTHLY_PAID_CAP_NTD_MAX).toBe(1000);
    expect(MONTHLY_PAID_CAP_NTD_PREFILL).toBe(300);
    expect(MonthlyPaidCapNtdSchema.safeParse(MONTHLY_PAID_CAP_NTD_PREFILL).success).toBe(true);
    for (const v of [0, 1, 999, 1000]) expect(MonthlyPaidCapNtdSchema.safeParse(v).success).toBe(true);
    for (const v of [-1, -0.5, 0.5, 1001, 1000.5, Number.NaN, Number.POSITIVE_INFINITY, '300', null, undefined]) {
      expect(MonthlyPaidCapNtdSchema.safeParse(v).success).toBe(false);
    }
    expect(USD_TO_NTD).toBe(35);
  });
});

describe('QA T-020 SettingsPatchSchema and response', () => {
  it('(AC-T20-2) (TC-3) groups are strict and partial; srs and news come whole; unknown keys fail at every level', () => {
    expect(SettingsPatchSchema.safeParse({}).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ llm: {} }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ llm: { diagnose_model: null } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ tts: { voice: 'gemini:Kore' } }).success).toBe(true);
    for (const bad of [
      { llm: { foo: 1 } },
      { stt: { scoring: true } },
      { pronunciation: { voice: 'gemini:Kore' } },
      { cards: { prefetch: true, other: 1 } },
      { ui: { m2_seen: [15], other: 1 } },
      { ui: {} },
      { paid_consent_at: CONSENT_AT },
      { monthly_paid_cap_ntd: 5 },
      { settings: {} },
    ]) {
      expect(SettingsPatchSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('(AC-T20-7) (TC-11) paid: consent true needs a real cap (missing or null fails with the path); 0 passes; false needs none; a bad cap fails either way', () => {
    const ok = (paid: unknown) => SettingsPatchSchema.safeParse({ paid }).success;
    expect(paths(SettingsPatchSchema.safeParse({ paid: { consent: true } }))).toEqual(['paid.monthly_cap_ntd']);
    expect(paths(SettingsPatchSchema.safeParse({ paid: { consent: true, monthly_cap_ntd: null } }))).toEqual(['paid.monthly_cap_ntd']);
    expect(ok({ consent: true, monthly_cap_ntd: 0 })).toBe(true);
    expect(ok({ consent: true, monthly_cap_ntd: 1000 })).toBe(true);
    expect(ok({ consent: false })).toBe(true);
    expect(ok({ consent: false, monthly_cap_ntd: null })).toBe(true);
    expect(ok({ consent: false, monthly_cap_ntd: 1001 })).toBe(false);
    expect(ok({ consent: true, monthly_cap_ntd: 1.5 })).toBe(false);
    expect(ok({ monthly_cap_ntd: 5 })).toBe(false);
    expect(ok({ consent: 'yes', monthly_cap_ntd: 5 })).toBe(false);
  });

  it('(AC-T20-3) (TC-4) srs rules: strictly increasing steps, after_last >= third step, forgot <= first step, 1..365 integers', () => {
    const ok = (srs: unknown) => SrsSettingsSchema.safeParse(srs).success;
    expect(ok({ step_days: [1, 2, 3], after_last_days: 3, forgot_days: 1 })).toBe(true);
    expect(ok({ step_days: [365, 365, 365] })).toBe(false);
    expect(ok({ step_days: [1, 2, 3], after_last_days: 2 })).toBe(false);
    expect(ok({ step_days: [3, 7, 14], forgot_days: 4 })).toBe(false);
    expect(ok({ step_days: [3, 7, 14], forgot_days: 3 })).toBe(true);
    expect(ok({ step_days: [3, 7, 366] })).toBe(false);
    expect(ok({ step_days: [0, 7, 14] })).toBe(false);
    expect(ok({ step_days: [3, 7.5, 14] })).toBe(false);
    expect(paths(SrsSettingsSchema.safeParse({ step_days: [3, 2, 14] }))).toEqual(['step_days.1']);
    expect(paths(SrsSettingsSchema.safeParse({ step_days: [3, 7, 7] }))).toEqual(['step_days.2']);
  });

  it('(AC-T20-5) (TC-7) the response needs complete settings, a slot start and an integer, non-negative usage', () => {
    const base = { settings: SettingsSchema.parse({}), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: 0 };
    expect(SettingsResponseSchema.safeParse(base).success).toBe(true);
    expect(SettingsResponseSchema.safeParse({ ...base, paidUsageThisMonthNtd: -1 }).success).toBe(false);
    expect(SettingsResponseSchema.safeParse({ ...base, paidUsageThisMonthNtd: 1.5 }).success).toBe(false);
    expect(SettingsResponseSchema.safeParse({ settings: base.settings, slotStart: base.slotStart }).success).toBe(false);
    expect(SettingsResponseSchema.safeParse({ ...base, settings: undefined }).success).toBe(false);
    expect(SettingsResponseSchema.safeParse({ settings: base.settings, paidUsageThisMonthNtd: base.paidUsageThisMonthNtd }).success).toBe(false);
  });
});
