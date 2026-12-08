import { UserIdSchema } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { DbResponse, PlanDbClient, PlanQuery } from './client.ts';
import { sumPaidUsageThisMonthNtd, taipeiMonthStart } from './paid-usage.ts';

// QA probes for T-020 AC-T20-6 (TC-9): the month is the Taipei calendar month; only valid paid rows add up.
const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const OTHER = '9c1a0d2e-6f7a-4b3c-8d9e-1f2a3b4c5d6e';

function fakeClient(respond: () => DbResponse<unknown>): { client: PlanDbClient; filters: string[]; tables: string[]; selects: string[] } {
  const filters: string[] = [];
  const tables: string[] = [];
  const selects: string[] = [];
  const q: PlanQuery = {
    then: (f, r) => Promise.resolve(respond()).then(f, r),
    select: (c) => {
      selects.push(c);
      return q;
    },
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
  return {
    client: {
      from: (t) => {
        tables.push(t);
        return q;
      },
    },
    filters,
    tables,
    selects,
  };
}

const iso = (d: Date) => d.toISOString();

describe('QA T-020 taipeiMonthStart', () => {
  it('(AC-T20-6) (TC-9) the month flips at midnight Taipei (16:00 UTC the day before), not at midnight UTC', () => {
    // 2026-11-30 23:59:59 Taipei is still November; 2026-12-01 00:00:00 Taipei is December
    expect(iso(taipeiMonthStart(new Date('2026-11-30T15:59:59.999Z')))).toBe('2026-10-31T16:00:00.000Z');
    expect(iso(taipeiMonthStart(new Date('2026-11-30T16:00:00.000Z')))).toBe('2026-11-30T16:00:00.000Z');
    // UTC says Oct 31 but it is already Nov 1 in Taipei
    expect(iso(taipeiMonthStart(new Date('2026-10-31T16:00:00.000Z')))).toBe('2026-10-31T16:00:00.000Z');
    expect(iso(taipeiMonthStart(new Date('2026-10-31T15:59:59.999Z')))).toBe('2026-09-30T16:00:00.000Z');
  });

  it('(AC-T20-6) (TC-9) year end and leap February use the calendar month of Taipei', () => {
    expect(iso(taipeiMonthStart(new Date('2026-12-31T16:00:00.000Z')))).toBe('2026-12-31T16:00:00.000Z');
    expect(iso(taipeiMonthStart(new Date('2026-12-31T15:59:59.999Z')))).toBe('2026-11-30T16:00:00.000Z');
    expect(iso(taipeiMonthStart(new Date('2028-02-29T15:59:59.999Z')))).toBe('2028-01-31T16:00:00.000Z');
    expect(iso(taipeiMonthStart(new Date('2028-02-29T16:00:00.000Z')))).toBe('2028-02-29T16:00:00.000Z');
    expect(iso(taipeiMonthStart(new Date('2028-03-15T00:00:00.000Z')))).toBe('2028-02-29T16:00:00.000Z');
  });
});

describe('QA T-020 sumPaidUsageThisMonthNtd', () => {
  const now = new Date('2026-12-31T16:30:00Z'); // already January 2027 in Taipei

  it('(AC-T20-6) (TC-9) reads provider_call.cost_ntd for this user, paid tier only, from the Taipei month start, and adds every row', async () => {
    const t = fakeClient(() => ({ data: [{ cost_ntd: 1 }, { cost_ntd: 0 }, { cost_ntd: 12 }, { cost_ntd: 100 }], error: null }));
    expect(expectOk(await sumPaidUsageThisMonthNtd(t.client, USER, now))).toBe(113);
    expect(t.tables).toEqual(['provider_call']);
    expect(t.selects).toEqual(['cost_ntd']);
    expect(t.filters).toEqual([`user_id=${USER}`, 'tier=paid', 'created_at>=2026-12-31T16:00:00.000Z']);
    const other = fakeClient(() => ({ data: [], error: null }));
    await sumPaidUsageThisMonthNtd(other.client, OTHER as typeof USER, now);
    expect(other.filters[0]).toBe(`user_id=${OTHER}`);
  });

  it('(AC-T20-6) (TC-9) no rows, null data or a single row of 0 is 0', async () => {
    for (const data of [[], null, [{ cost_ntd: 0 }]]) {
      expect(expectOk(await sumPaidUsageThisMonthNtd(fakeClient(() => ({ data, error: null })).client, USER, now))).toBe(0);
    }
  });

  it('(AC-T20-6) (TC-9) a database error is returned as the error; rows of the wrong shape or with an invalid cost are db_failed, never summed', async () => {
    const dbErr = await sumPaidUsageThisMonthNtd(fakeClient(() => ({ data: null, error: { message: 'boom' } })).client, USER, now);
    expect(expectErr(dbErr).kind).toBe('db_failed');
    for (const data of [[{ cost_ntd: -1 }], [{ cost_ntd: 1.5 }], [{ cost_ntd: 0.5 }, { cost_ntd: 0.5 }], [{ cost_ntd: '3' }], [{ other: 3 }], { cost_ntd: 3 }, [{ cost_ntd: 3 }, { cost_ntd: -3 }]]) {
      const r = await sumPaidUsageThisMonthNtd(fakeClient(() => ({ data, error: null })).client, USER, now);
      expect(expectErr(r).kind).toBe('db_failed');
    }
  });
});
