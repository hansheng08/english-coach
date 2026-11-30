import { NtdSchema, UserIdSchema } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import type { DbResponse } from './client.ts';
import { setPaidConsent, type ConsentClient } from './paid-consent.ts';

const USER = UserIdSchema.parse('3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c');
const CAP = NtdSchema.parse(300);

function fakeClient(response: DbResponse<unknown> = { data: null, error: null }) {
  const calls: { fn: string; args: Readonly<Record<string, unknown>> }[] = [];
  const client: ConsentClient = {
    rpc: (fn, args) => {
      calls.push({ fn, args });
      return Promise.resolve(response);
    },
  };
  return { client, calls };
}

describe('setPaidConsent (B-032)', () => {
  it('(AC-T20-18) (TC-26) consent calls set_paid_consent once with the user id, true and the cap', async () => {
    const { client, calls } = fakeClient();
    expectOk(await setPaidConsent(client, USER, true, CAP));
    expect(calls).toEqual([{ fn: 'set_paid_consent', args: { p_user_id: USER, p_granted: true, p_monthly_cap_ntd: 300 } }]);
  });

  it('(AC-T20-18) (TC-26) withdrawing sends a null cap even when a cap is passed', async () => {
    const { client, calls } = fakeClient();
    expectOk(await setPaidConsent(client, USER, false, CAP));
    expect(calls).toEqual([{ fn: 'set_paid_consent', args: { p_user_id: USER, p_granted: false, p_monthly_cap_ntd: null } }]);
  });

  it('(AC-T20-18) (TC-26) an rpc error is an err (db_failed), not a thrown exception', async () => {
    const { client, calls } = fakeClient({ data: null, error: { code: '42501', message: 'permission denied' } });
    const e = expectErr(await setPaidConsent(client, USER, true, CAP));
    expect(e.kind).toBe('db_failed');
    expect(calls).toHaveLength(1);
  });
});
