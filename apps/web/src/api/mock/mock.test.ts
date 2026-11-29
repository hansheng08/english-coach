import { NtdSchema, UserIdSchema } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import { DEMO_USER_ID, demoSession } from './fixtures/demo-session';
import { MOCK_SCENARIOS, createMockApi, parseScenario } from './index';

const fixtureModules = import.meta.glob('./fixtures/*.ts');

describe('mock api', () => {
  it('(AC-T18-4) (TC-7) every fixture file is covered here and passes its schema', () => {
    expect(Object.keys(fixtureModules)).toEqual(['./fixtures/demo-session.ts']);
    expect(UserIdSchema.safeParse(DEMO_USER_ID).success).toBe(true);
    const session = demoSession();
    expect(session.ok).toBe(true);
    expect(session.ok && UserIdSchema.safeParse(session.value.userId).success).toBe(true);
  });

  it('(AC-T18-5) (TC-9) default: sign-in succeeds and getSession returns the demo identity', async () => {
    const { client } = createMockApi('');
    const signedIn = await client.signInWithPassword('a@example.com', 'x');
    const session = await client.getSession();
    expect(signedIn.ok).toBe(true);
    expect(session.ok && session.value?.userId).toBe(DEMO_USER_ID);
  });

  it('(AC-T18-5) (TC-9) error scenario: sign-in returns unauthenticated, getSession still returns the identity', async () => {
    const { client } = createMockApi('?scenario=error');
    const signedIn = await client.signInWithPassword('a@example.com', 'x');
    expect(!signedIn.ok && signedIn.error.kind).toBe('unauthenticated');
    expect((await client.getSession()).ok).toBe(true);
  });

  it('(AC-T18-7) (TC-11) parseScenario', () => {
    expect(parseScenario('')).toEqual({ scenario: 'default', unknown: null });
    expect(parseScenario('?scenario=error')).toEqual({ scenario: 'error', unknown: null });
    expect(parseScenario('?scenario=Error')).toEqual({ scenario: 'default', unknown: 'Error' });
    expect(parseScenario('?scenario=<b>x</b>')).toEqual({ scenario: 'default', unknown: '<b>x</b>' });
    for (const name of MOCK_SCENARIOS) expect(parseScenario(`?scenario=${name}`)).toEqual({ scenario: name, unknown: null });
  });

  it('(AC-T18-8) (TC-13) the preview info carries the marker and any unknown scenario name', () => {
    expect(createMockApi('?scenario=nope').preview).toEqual({ marker: '__EC_MOCK__', unknownScenario: 'nope' });
    expect(createMockApi('').preview?.unknownScenario).toBeNull();
  });

  it('(AC-T20-15) (TC-22) settings live in memory: defaults first, a patch overrides group by group, no network', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const { client } = createMockApi('');
    const first = await client.getSettings();
    expect(first.ok && first.value.settings.llm.model).toBe('gemini-3.5-flash-lite');
    expect(first.ok && first.value.paidUsageThisMonthNtd).toBe(42);
    const saved = await client.saveSettings({ llm: { model: 'gemini-3.8-flash' }, paid: { consent: true, monthly_cap_ntd: NtdSchema.parse(300) } });
    expect(saved.ok && [saved.value.settings.llm.provider, saved.value.settings.llm.model, saved.value.settings.monthly_paid_cap_ntd]).toEqual(['gemini', 'gemini-3.8-flash', 300]);
    const bad = await client.saveSettings({ srs: { step_days: [3, 2, 14], after_last_days: 14, forgot_days: 1 } });
    expect(!bad.ok && bad.error.kind === 'validation' && bad.error.issues[0]?.path).toBe('srs.step_days.1');
    const noCap = await client.saveSettings({ paid: { consent: true } });
    expect(!noCap.ok && noCap.error.kind).toBe('validation');
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('(AC-T20-9) (TC-14) the error scenario makes a save fail', async () => {
    const r = await createMockApi('?scenario=error').client.saveSettings({ cards: { prefetch: false } });
    expect(r.ok).toBe(false);
  });
});
