import { describe, expect, expectTypeOf, it } from 'vitest';
import { VOICE_IDS } from './ids.ts';
import { DEFAULT_TTS_VOICE } from './tts.ts';
import {
  MONTHLY_PAID_CAP_NTD_MAX,
  MonthlyPaidCapNtdSchema,
  SettingsPatchSchema,
  SettingsSchema,
  SlotStartSchema,
  SrsSettingsSchema,
  TtsSettingsSchema,
  type SrsSettings,
} from './settings.ts';

describe('SettingsSchema (AC-T20-1, AC-T20-7)', () => {
  it('(AC-T20-1) (TC-1) parse({}) fills every default; free providers; paid keys null', () => {
    const s = SettingsSchema.parse({});
    expect(s.llm).toEqual({ provider: 'gemini', model: 'gemini-3.5-flash-lite', diagnose_model: null });
    expect(s.stt).toEqual({ provider: 'groq', model: 'whisper-large-v3-turbo' });
    expect(s.pronunciation).toEqual({ provider: 'azure-speech', scoring: true });
    expect(s.tts).toEqual({ provider: 'gemini', voice: 'gemini:Kore' });
    expect(s.srs.step_days).toEqual([3, 7, 14]);
    expect(s.cards.prefetch).toBe(true);
    expect(s.ui.m2_seen).toEqual([]);
    expect([s.paid_consent_at, s.monthly_paid_cap_ntd]).toEqual([null, null]);
  });

  it('(AC-T72-3) (TC-4) ui.shadow_auto_listen defaults to false for old data; the patch takes a boolean only and needs at least one ui key', () => {
    expect(SettingsSchema.parse({}).ui.shadow_auto_listen).toBe(false);
    expect(SettingsSchema.parse({ ui: { m2_seen: [15] } }).ui.shadow_auto_listen).toBe(false);
    expect(SettingsSchema.parse({ ui: { shadow_auto_listen: true } }).ui.shadow_auto_listen).toBe(true);
    expect(SettingsPatchSchema.safeParse({ ui: { shadow_auto_listen: true } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ ui: { shadow_auto_listen: false } }).success).toBe(true);
    for (const bad of ['yes', 1, null]) expect(SettingsPatchSchema.safeParse({ ui: { shadow_auto_listen: bad } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ ui: {} }).success).toBe(false);
  });

  it('(AC-T20-1) (TC-1) a wrong provider or a voice from another provider fails with the path', () => {
    const a = SettingsSchema.safeParse({ llm: { provider: 'groq' } });
    expect(a.success ? [] : a.error.issues.map((i) => i.path.join('.'))).toContain('llm.provider');
    const b = SettingsSchema.safeParse({ tts: { provider: 'gemini', voice: 'azure:en-US-AvaNeural' } });
    expect(b.success ? [] : b.error.issues.map((i) => i.path.join('.'))).toContain('tts.voice');
  });

  it('(AC-T20-7) (TC-11) the cap is an integer 0..1000; consent without a cap is invalid', () => {
    expect(MONTHLY_PAID_CAP_NTD_MAX).toBe(1000);
    for (const v of [0, 300, 1000]) expect(MonthlyPaidCapNtdSchema.safeParse(v).success).toBe(true);
    for (const v of [-1, 1.5, 1001]) expect(MonthlyPaidCapNtdSchema.safeParse(v).success).toBe(false);
    expect(SettingsSchema.safeParse({ paid_consent_at: '2026-11-01T00:00:00Z' }).success).toBe(false);
  });

  it('(AC-T20-1) slot_start defaults and ordering', () => {
    expect(SlotStartSchema.parse({})).toEqual({ morning: '07:30', noon: '12:30', evening: '21:00' });
    expect(SlotStartSchema.safeParse({ morning: '12:00', noon: '12:10' }).success).toBe(false);
  });
});

function pathsOf(input: unknown): (string | number)[][] {
  const r = SrsSettingsSchema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => i.path.map((p) => (typeof p === 'symbol' ? String(p) : p)));
}

describe('VOICE_IDS and the Gemini default (AC-T67-1)', () => {
  it('(AC-T67-1) (TC-1) VOICE_IDS is 2 Azure voices then 30 Gemini voices in the ARCH order, and Kore is the default', () => {
    expect(VOICE_IDS).toHaveLength(32);
    expect(VOICE_IDS.slice(0, 2)).toEqual(['azure:en-US-AvaNeural', 'azure:en-US-AndrewNeural']);
    expect(VOICE_IDS.slice(2).every((v) => v.startsWith('gemini:'))).toBe(true);
    expect(VOICE_IDS.slice(2, 6)).toEqual(['gemini:Zephyr', 'gemini:Puck', 'gemini:Charon', 'gemini:Kore']);
    expect(VOICE_IDS.at(-1)).toBe('gemini:Sulafat');
    expect(new Set(VOICE_IDS).size).toBe(32);
    expect(DEFAULT_TTS_VOICE).toBe('gemini:Kore');
  });

  it('(AC-T67-1) (TC-1) every Gemini voice fits gemini and gemini-paid but not Azure; an Azure voice does not fit gemini', () => {
    for (const voice of VOICE_IDS.filter((v) => v.startsWith('gemini:'))) {
      for (const provider of ['gemini', 'gemini-paid'] as const) expect(SettingsSchema.safeParse({ tts: { provider, voice } }).success).toBe(true);
      expect(SettingsSchema.safeParse({ tts: { provider: 'azure-speech', voice } }).success).toBe(false);
    }
    expect(SettingsSchema.safeParse({ tts: { provider: 'gemini', voice: 'azure:en-US-AndrewNeural' } }).success).toBe(false);
  });
});

describe('TtsSettingsSchema defaults (AC-T21-4)', () => {
  it('(AC-T21-4) parse({}) gives the default provider and DEFAULT_TTS_VOICE', () => {
    expect(TtsSettingsSchema.parse({})).toEqual({ provider: 'gemini', voice: 'gemini:Kore' });
  });

  it('(AC-T21-4) a custom voice is kept and a non-voice value fails', () => {
    expect(TtsSettingsSchema.parse({ voice: 'azure:en-US-AndrewNeural' }).voice).toBe('azure:en-US-AndrewNeural');
    expect(TtsSettingsSchema.safeParse({ voice: 1 }).success).toBe(false);
  });
});

describe('SrsSettingsSchema defaults (AC-T8-1)', () => {
  it('parse({}) gives the documented defaults', () => {
    expect(SrsSettingsSchema.parse({})).toEqual({ step_days: [3, 7, 14], after_last_days: 14, forgot_days: 1 });
  });

  it('fills the other fields when only forgot_days is given', () => {
    const r = SrsSettingsSchema.safeParse({ forgot_days: 2 });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data).toEqual({ step_days: [3, 7, 14], after_last_days: 14, forgot_days: 2 });
    }
  });

  it('step_days is a 3-element tuple type', () => {
    expectTypeOf<SrsSettings['step_days']>().toEqualTypeOf<[number, number, number]>();
  });
});

describe('SrsSettingsSchema rejects (AC-T8-2)', () => {
  const rejects: [string, unknown][] = [
    ['step day 0', { step_days: [0, 7, 14] }],
    ['step day 366', { step_days: [3, 7, 366], after_last_days: 365 }],
    ['after_last_days 0', { after_last_days: 0 }],
    ['after_last_days 366', { after_last_days: 366 }],
    ['forgot_days 0', { forgot_days: 0 }],
    ['forgot_days 366', { forgot_days: 366 }],
    ['non-integer step', { step_days: [3.5, 7, 14] }],
    ['non-integer after_last_days', { after_last_days: 14.5 }],
    ['non-integer forgot_days', { forgot_days: 1.5 }],
    ['2 steps', { step_days: [3, 7] }],
    ['4 steps', { step_days: [3, 7, 14, 30] }],
    ['descending', { step_days: [7, 3, 14] }],
  ];
  for (const [name, input] of rejects) {
    it(`rejects ${name}`, () => {
      expect(SrsSettingsSchema.safeParse(input).success).toBe(false);
    });
  }

  it('equal first two steps -> path step_days.1', () => {
    expect(SrsSettingsSchema.safeParse({ step_days: [3, 3, 14] }).success).toBe(false);
    expect(pathsOf({ step_days: [3, 3, 14] })).toContainEqual(['step_days', 1]);
  });

  it('equal last two steps -> path step_days.2', () => {
    expect(SrsSettingsSchema.safeParse({ step_days: [3, 7, 7], after_last_days: 14 }).success).toBe(false);
    expect(pathsOf({ step_days: [3, 7, 7], after_last_days: 14 })).toContainEqual(['step_days', 2]);
  });

  it('after_last_days below step_days[2] -> path after_last_days', () => {
    const input = { step_days: [3, 7, 14], after_last_days: 13 };
    expect(SrsSettingsSchema.safeParse(input).success).toBe(false);
    expect(pathsOf(input)).toContainEqual(['after_last_days']);
  });

  it('forgot_days above step_days[0] -> path forgot_days', () => {
    const input = { step_days: [3, 7, 14], forgot_days: 4 };
    expect(SrsSettingsSchema.safeParse(input).success).toBe(false);
    expect(pathsOf(input)).toContainEqual(['forgot_days']);
  });
});

describe('SrsSettingsSchema accepts boundaries (AC-T8-2)', () => {
  const accepts: [string, unknown][] = [
    ['after_last_days == step_days[2]', { step_days: [3, 7, 14], after_last_days: 14 }],
    ['forgot_days == step_days[0]', { step_days: [3, 7, 14], forgot_days: 3 }],
    ['minimum', { step_days: [1, 2, 3], after_last_days: 3, forgot_days: 1 }],
    ['maximum', { step_days: [363, 364, 365], after_last_days: 365, forgot_days: 363 }],
  ];
  for (const [name, input] of accepts) {
    it(`accepts ${name}`, () => {
      expect(SrsSettingsSchema.safeParse(input).success).toBe(true);
    });
  }
});
