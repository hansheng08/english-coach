import { ApiErrorBodySchema, NtdSchema, SettingsResponseSchema, SettingsSchema, ok } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import { makeTestSettingsStore } from '../_shared/db/test/fakes.ts';
import { createRouter } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const GOOD: TokenClaims = { role: 'authenticated', sub: '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c', is_anonymous: false };
const headers = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };

function setup(stored: unknown, over: Partial<SettingsStore> = {}) {
  const write = vi.fn<SettingsStore['write']>(() => Promise.resolve(ok(null)));
  const setPaidConsent = vi.fn<SettingsStore['setPaidConsent']>(() => Promise.resolve(ok(null)));
  const store = makeTestSettingsStore({
    read: () => Promise.resolve(ok({ settings: stored, slotStart: {} })),
    write,
    setPaidConsent,
    paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(42))),
    ...over,
  });
  const router = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(makeTestRouteDeps({ settingsStore: () => store })),
    }),
  );
  const post = (body: unknown) =>
    router(new Request('http://x/api/settings', { method: 'POST', headers, body: JSON.stringify(body) }));
  const get = () => router(new Request('http://x/api/settings', { method: 'GET', headers }));
  return { post, get, write, setPaidConsent };
}

describe('GET／POST /settings', () => {
  it('(AC-T20-5) (TC-7) {} in the database yields all defaults, for GET and POST, with the usage estimate', async () => {
    const t = setup({});
    for (const res of [await t.get(), await t.post({})]) {
      expect(res.status).toBe(200);
      const body = SettingsResponseSchema.parse(await res.json());
      expect(body.settings).toEqual(SettingsSchema.parse({}));
      expect(body.paidUsageThisMonthNtd).toBe(42);
    }
  });

  it('(AC-T20-2) (TC-3) paid keys and unknown keys in a patch are 400 validation and nothing is written', async () => {
    const t = setup({});
    for (const bad of [{ paid_consent_at: '2026-11-01T00:00:00Z' }, { monthly_paid_cap_ntd: 5 }, { foo: 1 }]) {
      const res = await t.post(bad);
      expect(res.status).toBe(400);
      expect(ApiErrorBodySchema.parse(await res.json()).error.kind).toBe('validation');
    }
    expect(t.write).not.toHaveBeenCalled();
  });

  it('(AC-T72-3) (TC-4) ui.shadow_auto_listen: a boolean is written and kept next to m2_seen; a non-boolean is 400 validation', async () => {
    const t = setup({ ui: { m2_seen: [15] } });
    const ok1 = await t.post({ ui: { shadow_auto_listen: true } });
    expect(ok1.status).toBe(200);
    expect(t.write).toHaveBeenCalledTimes(1);
    expect(t.write.mock.calls[0]?.[0].ui).toEqual({ m2_seen: [15], shadow_auto_listen: true });
    for (const bad of ['yes', 1, null]) {
      const res = await t.post({ ui: { shadow_auto_listen: bad } });
      expect(res.status).toBe(400);
      expect(ApiErrorBodySchema.parse(await res.json()).error.kind).toBe('validation');
    }
    expect(t.write).toHaveBeenCalledTimes(1);
  });

  it('(AC-T20-3) (TC-4) a non-increasing srs.step_days is 400 with the path, and neither write nor setPaidConsent runs', async () => {
    const t = setup({});
    const res = await t.post({ srs: { step_days: [3, 2, 14] }, paid: { consent: true, monthly_cap_ntd: 100 } });
    expect(res.status).toBe(400);
    const body = ApiErrorBodySchema.parse(await res.json());
    expect(JSON.stringify(body)).toContain('srs.step_days.1');
    expect(t.write).not.toHaveBeenCalled();
    expect(t.setPaidConsent).not.toHaveBeenCalled();
  });

  it('(AC-T20-4) (TC-6) paid goes through setPaidConsent once and slot_start reaches write', async () => {
    const t = setup({});
    const slot = { morning: '08:00', noon: '12:30', evening: '21:00' };
    const res = await t.post({ paid: { consent: true, monthly_cap_ntd: 300 }, slot_start: slot });
    expect(res.status).toBe(200);
    expect(t.setPaidConsent).toHaveBeenCalledTimes(1);
    expect(t.setPaidConsent).toHaveBeenCalledWith(true, 300);
    expect(t.write.mock.calls[0]?.[1]).toEqual(slot);
  });

  it('(AC-T20-7) (TC-11) consent needs a cap: missing or null → paid.monthly_cap_ntd; 0 and 1000 pass; 1001 and 1.5 fail', async () => {
    const t = setup({});
    for (const paid of [{ consent: true }, { consent: true, monthly_cap_ntd: null }, { consent: true, monthly_cap_ntd: 1001 }, { consent: true, monthly_cap_ntd: 1.5 }, { consent: true, monthly_cap_ntd: -1 }]) {
      const res = await t.post({ paid });
      expect(res.status).toBe(400);
      expect(JSON.stringify(await res.json())).toContain('paid.monthly_cap_ntd');
    }
    expect(t.write).not.toHaveBeenCalled();
    expect((await t.post({ paid: { consent: true, monthly_cap_ntd: 0 } })).status).toBe(200);
    expect((await t.post({ paid: { consent: true, monthly_cap_ntd: 1000 } })).status).toBe(200);
    expect((await t.post({ paid: { consent: false } })).status).toBe(200);
  });

  it('(AC-T20-5) a stored value that fails the schema is internal, not silently defaulted', async () => {
    const res = await setup({ llm: { provider: 'groq' } }).get();
    expect(res.status).toBe(500);
  });
});
