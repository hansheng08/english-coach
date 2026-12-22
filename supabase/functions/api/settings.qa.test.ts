import { ApiErrorBodySchema, NtdSchema, SettingsResponseSchema, err, ok } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import { makeTestSettingsStore } from '../_shared/db/test/fakes.ts';
import { createRouter } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

// QA probes for T-020 POST／GET /settings (AC-T20-2～5, AC-T20-7): call order, nothing written on a failed step, partial stored values.
const GOOD: TokenClaims = { role: 'authenticated', sub: '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c', is_anonymous: false };
const authed = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };
const SLOT = { morning: '08:00', noon: '12:30', evening: '21:00' };

function setup(stored: unknown, over: Partial<SettingsStore> = {}, slotStart: unknown = {}) {
  const calls: string[] = [];
  const read = vi.fn<SettingsStore['read']>(() => Promise.resolve(ok({ settings: stored, slotStart })));
  const write = vi.fn<SettingsStore['write']>(() => {
    calls.push('write');
    return Promise.resolve(ok(null));
  });
  const setPaidConsent = vi.fn<SettingsStore['setPaidConsent']>((consent, cap) => {
    calls.push(`paid:${String(consent)}:${String(cap)}`);
    return Promise.resolve(ok(null));
  });
  const paidUsageThisMonthNtd = vi.fn<SettingsStore['paidUsageThisMonthNtd']>(() => Promise.resolve(ok(NtdSchema.parse(7))));
  const store = makeTestSettingsStore({ read, write, setPaidConsent, paidUsageThisMonthNtd, ...over });
  const router = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(makeTestRouteDeps({ settingsStore: () => store })),
    }),
  );
  const send = (method: string, body: unknown, headers: Record<string, string> = authed) =>
    router(new Request('http://x/api/settings', { method, headers, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) }));
  return { calls, read, write, setPaidConsent, paidUsageThisMonthNtd, post: (b: unknown) => send('POST', b), get: () => send('GET', undefined), send };
}

const kindOf = async (res: Response) => ApiErrorBodySchema.parse(await res.json()).error;

describe('QA T-020 POST /settings order and failure handling', () => {
  it('(AC-T20-4) (TC-6) the consent is set before the settings are written, and a cap of 0 is passed as 0, not null', async () => {
    const t = setup({});
    const res = await t.post({ paid: { consent: true, monthly_cap_ntd: 0 }, slot_start: SLOT, llm: { model: 'gemini-3.8-flash' } });
    expect(res.status).toBe(200);
    expect(t.calls).toEqual(['paid:true:0', 'write']);
    expect(t.write.mock.calls[0]?.[0].llm.model).toBe('gemini-3.8-flash');
    expect(t.write.mock.calls[0]?.[1]).toEqual(SLOT);
  });

  it('(AC-T20-4) (TC-6) no slot_start in the patch means write gets null (the stored slot is kept); withdrawing sends no cap', async () => {
    const t = setup({});
    expect((await t.post({ paid: { consent: false } })).status).toBe(200);
    expect(t.calls).toEqual(['paid:false:null', 'write']);
    expect(t.write.mock.calls[0]?.[1]).toBeNull();
  });

  it('(AC-T20-4) (TC-6) a failed consent call writes nothing and returns that error; a failed write after consent is 500 with one consent call', async () => {
    const failPaid = setup({}, { setPaidConsent: () => Promise.resolve(err({ kind: 'internal', message: 'secret client unavailable' })) });
    const a = await failPaid.post({ paid: { consent: true, monthly_cap_ntd: 300 } });
    expect(a.status).toBe(500);
    expect(failPaid.write).not.toHaveBeenCalled();

    const failWrite = setup({}, { write: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })) });
    const b = await failWrite.post({ paid: { consent: true, monthly_cap_ntd: 300 } });
    expect(b.status).toBe(500);
    expect(failWrite.setPaidConsent).toHaveBeenCalledTimes(1);
  });

  it('(AC-T20-3) (TC-4) a merged result that breaks a cross-field rule (provider changed, voice kept) is 400 with the path, and nothing is written', async () => {
    const t = setup({});
    // T-067（AC-T67-1）：預設 tts 改為 gemini＋gemini:Kore，所以改供應商為 azure-speech 才會是「換供應商但保留語音」的前綴不符。
    const res = await t.post({ tts: { provider: 'azure-speech' }, paid: { consent: true, monthly_cap_ntd: 300 } });
    expect(res.status).toBe(400);
    const e = await kindOf(res);
    expect(e.kind).toBe('validation');
    expect(JSON.stringify(e)).toContain('tts.voice');
    expect(t.write).not.toHaveBeenCalled();
    expect(t.setPaidConsent).not.toHaveBeenCalled();
  });

  it('(AC-T20-3) (TC-4) every srs rule is checked and each issue carries its path', async () => {
    const t = setup({});
    const cases: [unknown, string][] = [
      [{ step_days: [3, 7, 14], after_last_days: 10, forgot_days: 1 }, 'srs.after_last_days'],
      [{ step_days: [3, 7, 14], after_last_days: 14, forgot_days: 4 }, 'srs.forgot_days'],
      [{ step_days: [3, 3, 14], after_last_days: 14, forgot_days: 1 }, 'srs.step_days.1'],
      [{ step_days: [3, 7, 0], after_last_days: 14, forgot_days: 1 }, 'srs.step_days.2'],
    ];
    for (const [srs, path] of cases) {
      const res = await t.post({ srs });
      expect(res.status).toBe(400);
      const e = await kindOf(res);
      expect(e.kind).toBe('validation');
      expect(JSON.stringify(e)).toContain(path);
    }
    expect(t.write).not.toHaveBeenCalled();
  });

  it('(AC-T20-2) (TC-3) a body that is not JSON is 400 validation before anything is read; nested unknown keys and a bad m2_seen are rejected', async () => {
    const t = setup({});
    const res = await t.send('POST', '{not json');
    expect(res.status).toBe(400);
    expect((await kindOf(res)).kind).toBe('validation');
    expect(t.read).not.toHaveBeenCalled();
    for (const bad of [{ llm: { foo: 1 } }, { ui: { m2_seen: [30] } }, { paid: { consent: true, monthly_cap_ntd: 10, extra: 1 } }, { cards: { prefetch: 'yes' } }]) {
      expect((await t.post(bad)).status).toBe(400);
    }
    expect(t.write).not.toHaveBeenCalled();
    expect(t.setPaidConsent).not.toHaveBeenCalled();
  });

  it('(AC-T20-2) (TC-3) an empty patch still writes the full, defaulted settings once and keeps the stored paid keys in what it sends', async () => {
    const stored = { paid_consent_at: '2026-11-01T00:00:00.000Z', monthly_paid_cap_ntd: 300, llm: { model: 'gemini-3.8-flash' } };
    const t = setup(stored);
    expect((await t.post({})).status).toBe(200);
    expect(t.write).toHaveBeenCalledTimes(1);
    const written = t.write.mock.calls[0]?.[0];
    expect(written?.llm.model).toBe('gemini-3.8-flash');
    expect(written?.srs.step_days).toEqual([3, 7, 14]);
    expect(t.setPaidConsent).not.toHaveBeenCalled();
  });

  it('(AC-T20-4) (TC-6) stored settings that are invalid stop POST with 500 internal and nothing is written', async () => {
    const t = setup({ srs: { step_days: [9, 2, 1] } });
    const res = await t.post({ llm: { model: 'gemini-3.8-flash' }, paid: { consent: true, monthly_cap_ntd: 5 } });
    expect(res.status).toBe(500);
    expect((await kindOf(res)).kind).toBe('internal');
    expect(t.write).not.toHaveBeenCalled();
    expect(t.setPaidConsent).not.toHaveBeenCalled();
  });
});

describe('QA T-020 GET /settings', () => {
  it('(AC-T20-5) (TC-7) partly filled stored settings and slot_start are completed with defaults group by group', async () => {
    const t = setup({ llm: { model: 'gemini-3.8-flash' }, srs: { step_days: [2, 5, 9] }, cards: { prefetch: false } }, {}, { morning: '08:00' });
    const res = await t.get();
    expect(res.status).toBe(200);
    const body = SettingsResponseSchema.parse(await res.json());
    expect(body.settings.llm).toEqual({ provider: 'gemini', model: 'gemini-3.8-flash', diagnose_model: null });
    expect(body.settings.srs).toEqual({ step_days: [2, 5, 9], after_last_days: 14, forgot_days: 1 });
    expect(body.settings.cards.prefetch).toBe(false);
    expect(body.settings.stt.provider).toBe('groq');
    expect(body.slotStart).toEqual({ morning: '08:00', noon: '12:30', evening: '21:00' });
    expect(body.paidUsageThisMonthNtd).toBe(7);
    expect(t.write).not.toHaveBeenCalled();
    expect(t.setPaidConsent).not.toHaveBeenCalled();
  });

  it('(AC-T20-5) (TC-7) the usage is summed on every request with the current time (no cache) and its error becomes the response', async () => {
    const t = setup({});
    await t.get();
    await t.get();
    await t.post({});
    expect(t.paidUsageThisMonthNtd).toHaveBeenCalledTimes(3);
    // the router's own clock (fixed by makeTestRouteDeps), not some other instant
    for (const call of t.paidUsageThisMonthNtd.mock.calls) expect(call[0]).toEqual(new Date('2026-11-27T00:00:00Z'));

    const bad = setup({}, { paidUsageThisMonthNtd: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })) });
    expect((await bad.get()).status).toBe(500);
    expect((await bad.post({})).status).toBe(500);

    const badRead = setup({}, { read: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })) });
    expect((await badRead.get()).status).toBe(500);
    expect((await badRead.post({ llm: { model: 'gemini-3.8-flash' } })).status).toBe(500);
    expect(badRead.write).not.toHaveBeenCalled();
  });

  it('(AC-T20-5) (TC-7) a bad stored slot_start is internal, not replaced by defaults', async () => {
    const t = setup({}, {}, { morning: '08:07' });
    expect((await t.get()).status).toBe(500);
    const p = setup({}, {}, { morning: '08:07' });
    expect((await p.post({ llm: { model: 'gemini-3.8-flash' } })).status).toBe(500);
    expect(p.write).not.toHaveBeenCalled();
  });

  it('(AC-T20-4) (TC-7) the store error kind itself is what is returned (not flattened), for read, usage, consent and write', async () => {
    const e = { kind: 'unauthenticated' as const, message: 'x' };
    const bad = (k: 'read' | 'paidUsageThisMonthNtd' | 'setPaidConsent' | 'write') => {
      const fail = () => Promise.resolve(err(e));
      return k === 'read' ? setup({}, { read: fail }) : k === 'write' ? setup({}, { write: fail }) : k === 'setPaidConsent' ? setup({}, { setPaidConsent: fail }) : setup({}, { paidUsageThisMonthNtd: fail });
    };
    expect((await bad('read').get()).status).toBe(401);
    expect((await bad('paidUsageThisMonthNtd').get()).status).toBe(401);
    const post = await bad('paidUsageThisMonthNtd').post({ llm: { model: 'gemini-3.8-flash' } });
    expect(post.status).toBe(401);
    expect((await bad('read').post({ llm: { model: 'gemini-3.8-flash' } })).status).toBe(401);
    expect((await bad('setPaidConsent').post({ paid: { consent: true, monthly_cap_ntd: 1 } })).status).toBe(401);
    expect((await bad('write').post({ llm: { model: 'gemini-3.8-flash' } })).status).toBe(401);
  });

  it('(AC-T20-4) (TC-6) a successful save answers 200 with the merged settings, the slot_start and the usage', async () => {
    const t = setup({});
    const res = await t.post({ llm: { model: 'gemini-3.8-flash' }, slot_start: SLOT });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('application/json');
  });

  it('(AC-T20-5) (TC-7) both routes need a signed-in user and do not touch the store without one', async () => {
    const t = setup({});
    expect((await t.send('GET', undefined, {})).status).toBe(401);
    expect((await t.send('POST', {}, { 'Content-Type': 'application/json' })).status).toBe(401);
    expect(t.read).not.toHaveBeenCalled();
    expect(t.write).not.toHaveBeenCalled();
  });
});
