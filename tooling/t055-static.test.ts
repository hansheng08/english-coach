import { describe, expect, it } from 'vitest';
import fakesSrc from '../supabase/functions/_shared/db/test/fakes.ts?raw';
import prepareSrc from '../supabase/functions/_shared/plan/prepare.ts?raw';
import providerSettingsSrc from '../supabase/functions/_shared/settings/provider-settings.ts?raw';
import planSrc from '../supabase/functions/api/plan.ts?raw';
import ttsSrc from '../supabase/functions/api/tts.ts?raw';

describe('T-055 static checks', () => {
  it('(AC-T55-7) (TC-11) routes do not import DEFAULT_SETTINGS; no file uses the secret client; PlanDeps.llm carries AppError', () => {
    expect(planSrc).not.toContain('DEFAULT_SETTINGS');
    expect(ttsSrc).not.toContain('DEFAULT_SETTINGS');
    for (const src of [planSrc, ttsSrc, providerSettingsSrc, prepareSrc]) {
      expect(src).not.toContain('createServiceClient');
      expect(src).not.toContain('secretKey');
    }
    expect(prepareSrc).toMatch(/readonly llm: Result<RewriteDeps, AppError>/);
  });

  it('(AC-T55-6) (TC-10) the settings store factory names no provider or model', () => {
    const start = fakesSrc.indexOf('export function makeTestSettingsStore');
    const body = fakesSrc.slice(start, fakesSrc.indexOf('\n}\n', start));
    expect(body).toContain('settings: {}, slotStart: {}');
    for (const word of ['gemini', 'azure', 'groq', 'whisper', 'flash']) expect(body).not.toContain(word);
  });
});
