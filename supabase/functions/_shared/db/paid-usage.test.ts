import { UserIdSchema } from '@english-coach/contracts';
import { expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanDbClient, PlanQuery } from './client.ts';
import { PROVIDER_CALL_COLUMNS } from './provider-call.ts';
import { sumPaidUsageThisMonthNtd, taipeiMonthStart } from './paid-usage.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');

function fakeClient(data: unknown): { client: PlanDbClient; filters: string[] } {
  const filters: string[] = [];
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
    gte: (c, v) => {
      filters.push(`${c}>=${v}`);
      return q;
    },
    lte: () => q,
    or: () => q,
    order: () => q,
    limit: () => q,
    maybeSingle: () => q,
  };
  return { client: { from: () => q }, filters };
}

describe('sumPaidUsageThisMonthNtd (AC-T20-6)', () => {
  const now = new Date('2026-11-27T00:00:00Z');

  it('(AC-T20-6) (TC-9) the window starts at the first of the Taipei month and only paid rows are summed', async () => {
    expect(taipeiMonthStart(now).toISOString()).toBe('2026-10-31T16:00:00.000Z');
    const { client, filters } = fakeClient([{ cost_ntd: 3 }, { cost_ntd: 4 }]);
    expect(expectOk(await sumPaidUsageThisMonthNtd(client, USER, now))).toBe(7);
    expect(filters).toEqual([`user_id=${USER}`, 'tier=paid', 'created_at>=2026-10-31T16:00:00.000Z']);
  });

  it('(AC-T20-6) (TC-9) no rows is 0; the three cost columns are in PROVIDER_CALL_COLUMNS', async () => {
    expect(expectOk(await sumPaidUsageThisMonthNtd(fakeClient([]).client, USER, now))).toBe(0);
    expect(PROVIDER_CALL_COLUMNS).toEqual(expect.arrayContaining(['cost_ntd', 'input_tokens', 'output_tokens']));
  });
});
