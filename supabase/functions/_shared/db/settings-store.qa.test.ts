import { NtdSchema, SettingsSchema, UserIdSchema, err, ok } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import type { DbResponse, PlanQuery } from './client.ts';
import { settingsStoreFrom, type SettingsDbClient } from './settings-store.ts';

// QA probes for T-020 AC-T20-19 (TC-27): the store's error paths and the shapes it will and will not accept.
const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');

function client(selectResponse: DbResponse<unknown>, rpcResponse: DbResponse<unknown> = { data: null, error: null }) {
  const rpcCalls: { fn: string; args: Readonly<Record<string, unknown>> }[] = [];
  const q: PlanQuery = {
    then: (f, r) => Promise.resolve(selectResponse).then(f, r),
    select: () => q,
    insert: () => q,
    upsert: () => q,
    update: () => q,
    eq: () => q,
    is: () => q,
    not: () => q,
    lt: () => q,
    gte: () => q,
    lte: () => q,
    or: () => q,
    order: () => q,
    limit: () => q,
    maybeSingle: () => q,
  };
  const c: SettingsDbClient = {
    plan: { from: () => q },
    rpc: (fn, args) => {
      rpcCalls.push({ fn, args });
      return Promise.resolve(rpcResponse);
    },
  };
  return { c, rpcCalls };
}

const noPaid = () => Promise.resolve(ok(null));

describe('QA T-020 settingsStoreFrom', () => {
  it('(AC-T20-19) (TC-27) read: no profile row, or null columns, read as empty objects (defaults come later); a database error is returned', async () => {
    for (const row of [null, undefined, { settings: null, slot_start: null }, {}]) {
      const r = expectOk(await settingsStoreFrom(client({ data: row, error: null }).c, USER, noPaid).read());
      expect(r).toEqual({ settings: {}, slotStart: {} });
    }
    const e = expectErr(await settingsStoreFrom(client({ data: null, error: { message: 'boom' } }).c, USER, noPaid).read());
    expect(e.kind).toBe('db_failed');
  });

  it('(AC-T20-19) (TC-27) read: a row that is not an object is db_failed, not an empty result', async () => {
    for (const row of ['x', 5, [1]]) {
      const e = expectErr(await settingsStoreFrom(client({ data: row, error: null }).c, USER, noPaid).read());
      expect(e.kind).toBe('db_failed');
    }
  });

  it('(AC-T20-19) (TC-27) write: a null slot start is sent as null, every other key is kept, and an rpc error is returned as an error, not thrown', async () => {
    const f = client({ data: null, error: null });
    const settings = SettingsSchema.parse({ llm: { model: 'gemini-3.8-flash' }, ui: { m2_seen: [15] } });
    expectOk(await settingsStoreFrom(f.c, USER, noPaid).write(settings, null));
    const args = f.rpcCalls[0]?.args;
    expect(args?.['p_slot_start']).toBeNull();
    const sent = args?.['p_settings'] as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['cards', 'llm', 'news', 'pronunciation', 'srs', 'stt', 'tts', 'ui']);
    // T-072（AC-T72-3）：舊資料沒有 ui.shadow_auto_listen 時，schema 補預設 false 一起寫入。
    expect(sent['ui']).toEqual({ m2_seen: [15], shadow_auto_listen: false });

    const bad = client({ data: null, error: null }, { data: null, error: { message: 'rls denied' } });
    expect(expectErr(await settingsStoreFrom(bad.c, USER, noPaid).write(settings, null)).kind).toBe('db_failed');
  });

  it('(AC-T20-19) (TC-27) setPaidConsent is exactly the function the composition root passes in', async () => {
    const setPaid = vi.fn(() => Promise.resolve(err({ kind: 'internal' as const, message: 'x' })));
    const store = settingsStoreFrom(client({ data: null, error: null }).c, USER, setPaid);
    const r = await store.setPaidConsent(true, NtdSchema.parse(5));
    expect(setPaid).toHaveBeenCalledWith(true, 5);
    expect(expectErr(r).kind).toBe('internal');
  });
});
