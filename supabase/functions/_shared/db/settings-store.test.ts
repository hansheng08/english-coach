import { NtdSchema, ok, SettingsSchema, SlotStartSchema, UserIdSchema, type Settings } from '@english-coach/contracts';
import { expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanQuery } from './client.ts';
import { settingsStoreFrom, type SettingsDbClient } from './settings-store.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const NOW = new Date('2026-11-27T00:00:00Z');

function fakeClient(data: unknown) {
  const filters: string[] = [];
  const tables: string[] = [];
  const rpcCalls: { fn: string; args: Readonly<Record<string, unknown>> }[] = [];
  const q: PlanQuery = {
    then: (f, r) => Promise.resolve<DbResponse<unknown>>({ data, error: null }).then(f, r),
    select: () => q,
    insert: () => q,
    upsert: () => q,
    update: () => q,
    eq: (c, v) => {
      filters.push(`${c}=${String(v)}`);
      return q;
    },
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
  const client: SettingsDbClient = {
    plan: {
      from: (table) => {
        tables.push(table);
        return q;
      },
    },
    rpc: (fn, args) => {
      rpcCalls.push({ fn, args });
      return Promise.resolve({ data: null, error: null });
    },
  };
  return { client, filters, tables, rpcCalls };
}

const noPaid: Parameters<typeof settingsStoreFrom>[2] = () => Promise.resolve(ok(null));

describe('settingsStoreFrom (AC-T20-19)', () => {
  it('(AC-T20-19) (TC-27) write calls only write_profile_settings, without the two paid keys, and passes slot_start through', async () => {
    const f = fakeClient(null);
    const store = settingsStoreFrom(f.client, USER, noPaid);
    const slotStart = SlotStartSchema.parse({});
    const base: Settings = SettingsSchema.parse({});
    const withPaid: Settings = { ...base, paid_consent_at: '2026-11-01T00:00:00.000Z', monthly_paid_cap_ntd: NtdSchema.parse(300) };
    expectOk(await store.write(withPaid, slotStart));
    expect(f.rpcCalls).toHaveLength(1);
    expect(f.rpcCalls[0]?.fn).toBe('write_profile_settings');
    const args = f.rpcCalls[0]?.args;
    const sent = args?.['p_settings'];
    expect(sent).not.toHaveProperty('paid_consent_at');
    expect(sent).not.toHaveProperty('monthly_paid_cap_ntd');
    const rest = Object.fromEntries(Object.entries(base).filter(([k]) => k !== 'paid_consent_at' && k !== 'monthly_paid_cap_ntd'));
    expect(sent).toEqual(rest);
    expect(args?.['p_slot_start']).toEqual(slotStart);
    expect(f.tables).toEqual([]);
  });

  it('(AC-T20-19) (TC-27) read selects the profile row filtered by the user id', async () => {
    const f = fakeClient({ settings: { llm: { model: 'm' } }, slot_start: { morning: '07:00' } });
    const store = settingsStoreFrom(f.client, USER, noPaid);
    const r = expectOk(await store.read());
    expect(r).toEqual({ settings: { llm: { model: 'm' } }, slotStart: { morning: '07:00' } });
    expect(f.tables).toEqual(['profile']);
    expect(f.filters).toEqual([`user_id=${USER}`]);
  });

  it('(AC-T20-19) (TC-27) paidUsageThisMonthNtd queries provider_call with the same user id', async () => {
    const f = fakeClient([{ cost_ntd: 5 }]);
    const store = settingsStoreFrom(f.client, USER, noPaid);
    expect(expectOk(await store.paidUsageThisMonthNtd(NOW))).toBe(5);
    expect(f.tables).toEqual(['provider_call']);
    expect(f.filters).toContain(`user_id=${USER}`);
  });
});
