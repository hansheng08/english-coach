import { err, ok, type AppError, type CheckinEvent, type Result } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import { makeTestDbClient, makeTestSettingsStore } from '../_shared/db/test/fakes.ts';
import { userDbFrom } from '../_shared/db/user-db.ts';
import { createRouter } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const UUID = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: UUID, is_anonymous: false };
const bearer = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };

type Rows = Readonly<Record<string, unknown>>;

function setup(opts: { readonly now: string; readonly slotStart?: unknown; readonly read?: Result<{ settings: unknown; slotStart: unknown }, AppError> }) {
  const rows: Rows[] = [];
  let userDbCalls = 0;
  let reads = 0;
  const client = makeTestDbClient({
    from: () => ({
      insert: (row) => {
        rows.push(row);
        return Promise.resolve({ data: null, error: null });
      },
    }),
  });
  const routeDeps = makeTestRouteDeps({
    userDb: (ctx) => {
      userDbCalls += 1;
      return userDbFrom(client, ctx.userId);
    },
    now: () => new Date(opts.now),
    settingsStore: () =>
      makeTestSettingsStore({
        read: () => {
          reads += 1;
          return Promise.resolve(opts.read ?? ok({ settings: {}, slotStart: opts.slotStart ?? {} }));
        },
      }),
  });
  const handle = createRouter(makeTestRouterDeps({ auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }), routeDeps: ok(routeDeps) }));
  const send = (e: CheckinEvent): Promise<Response> =>
    handle(new Request('http://localhost/api/checkins', { method: 'POST', headers: bearer, body: JSON.stringify(e) }));
  return { send, rows, userDbCalls: () => userDbCalls, reads: () => reads };
}

const event = (planDate: string, slot: CheckinEvent['slot'], status: CheckinEvent['status'], step?: string): CheckinEvent =>
  ({ planDate, slot, step: step ?? (status === 'opened' ? 'slot' : slot === 'morning' ? 'reading' : slot === 'noon' ? 'cards' : 'first_answer'), status }) as CheckinEvent;

describe('POST /checkins opened slot check', () => {
  it('(AC-T47-1) (TC-1) default start times: the minute a slot starts belongs to it, the minute before does not', async () => {
    // 台北 12:30 = 04:30Z；12:29 = 04:29Z（預設中午 12:30 開始）。
    const atNoon = setup({ now: '2026-11-27T04:30:00Z' });
    expect((await atNoon.send(event('2026-11-27', 'noon', 'opened'))).status).toBe(204);
    expect((await atNoon.send(event('2026-11-27', 'morning', 'opened'))).status).toBe(204);
    expect(atNoon.rows.map((r) => r['slot'])).toEqual(['noon']);

    const before = setup({ now: '2026-11-27T04:29:00Z' });
    expect((await before.send(event('2026-11-27', 'noon', 'opened'))).status).toBe(204);
    expect((await before.send(event('2026-11-27', 'morning', 'opened'))).status).toBe(204);
    expect(before.rows.map((r) => r['slot'])).toEqual(['morning']);
  });

  it('(AC-T47-1) (TC-2) the slot_start read at request time wins: noon at 13:00 makes 12:40 a morning minute', async () => {
    const s = setup({ now: '2026-11-27T04:40:00Z', slotStart: { noon: '13:00' } });
    expect((await s.send(event('2026-11-27', 'noon', 'opened'))).status).toBe(204);
    expect((await s.send(event('2026-11-27', 'morning', 'opened'))).status).toBe(204);
    expect(s.rows.map((r) => r['slot'])).toEqual(['morning']);
    expect(s.userDbCalls()).toBe(1);
  });

  it('(AC-T47-1) (TC-3) 23:59 still evening; at 00:00 yesterday evening is not written but today morning is', async () => {
    const late = setup({ now: '2026-11-27T15:59:00Z' });
    expect((await late.send(event('2026-11-27', 'evening', 'opened'))).status).toBe(204);
    expect(late.rows.map((r) => r['slot'])).toEqual(['evening']);

    const midnight = setup({ now: '2026-11-27T16:00:00Z' });
    expect((await midnight.send(event('2026-11-27', 'evening', 'opened'))).status).toBe(204);
    expect(midnight.userDbCalls()).toBe(0);
    expect((await midnight.send(event('2026-11-28', 'morning', 'opened'))).status).toBe(204);
    expect(midnight.rows.map((r) => [r['plan_date'], r['slot']])).toEqual([['2026-11-28', 'morning']]);
  });
});

describe('POST /checkins settings dependence', () => {
  it('(AC-T47-2) (TC-4) completed and skipped never read the settings and are written as sent', async () => {
    const s = setup({ now: '2026-11-27T04:00:00Z', read: err({ kind: 'db_failed', message: 'down' }) });
    for (const slot of ['morning', 'evening'] as const) {
      for (const status of ['completed', 'skipped'] as const) {
        expect((await s.send(event('2026-11-27', slot, status))).status).toBe(204);
      }
    }
    expect(s.rows).toHaveLength(4);
    expect(s.reads()).toBe(0);
  });

  it('(AC-T47-2) (TC-5) opened with a failing read is that error, with an invalid stored slotStart is 500 internal; nothing is written', async () => {
    const failing = setup({ now: '2026-11-27T04:00:00Z', read: err({ kind: 'db_failed', message: 'down' }) });
    const res = await failing.send(event('2026-11-27', 'noon', 'opened'));
    expect(res.status).toBe(500);
    expect(await res.text()).toContain('db_failed');
    expect(failing.userDbCalls()).toBe(0);

    const invalid = setup({ now: '2026-11-27T04:00:00Z', slotStart: { morning: '09:00', noon: '09:10' } });
    const bad = await invalid.send(event('2026-11-27', 'noon', 'opened'));
    expect(bad.status).toBe(500);
    expect(await bad.text()).toContain('internal');
    expect(invalid.userDbCalls()).toBe(0);
    // 讀取失敗與不合格都不影響 completed。
    expect((await invalid.send(event('2026-11-27', 'noon', 'completed'))).status).toBe(204);
    expect(invalid.rows).toHaveLength(1);
  });
});
