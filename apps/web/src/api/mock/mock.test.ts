import { PlanDateSchema, UserIdSchema } from '@english-coach/contracts';
import { selectNoonMode } from '@english-coach/domain';
import { describe, expect, it, vi } from 'vitest';
import { DEMO_USER_ID, demoSession } from './fixtures/demo-session';
import { MOCK_SCENARIOS, createMockApi, parseScenario } from './index';

const fixtureModules = import.meta.glob('./fixtures/*.ts');
const DEMO_PLAN_DATE = PlanDateSchema.parse('2026-11-29');

describe('mock api', () => {
  it('(AC-T18-4) (TC-7) every fixture file is covered here and passes its schema', () => {
    expect(Object.keys(fixtureModules).sort()).toEqual(['./fixtures/demo-session.ts', './fixtures/noon.ts']);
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
});

async function readyPlan(search: string) {
  const { client } = createMockApi(search);
  const plan = await client.planToday?.();
  if (plan === undefined || !plan.ok || plan.value.status !== 'ready') throw new Error('expected a ready plan');
  const cards = await client.listCards?.(plan.value.cardIds);
  if (cards === undefined || !cards.ok) throw new Error('expected cards');
  return { client, plan: plan.value, cards: cards.value };
}

describe('mock api: noon', () => {
  it('(AC-T33-12) (TC-15) default has 25 cards with all three question types; ?noon=short has 18 (14 due, 4 new); empty has 0', async () => {
    const full = await readyPlan('');
    expect(full.plan.cardIds).toHaveLength(25);
    expect(full.cards).toHaveLength(25);
    const modes = full.plan.cardIds.map((id) => {
      const card = full.cards.find((c) => c.id === id);
      const item = full.plan.noonItems.find((i) => i.card_id === id);
      return card === undefined ? 'missing' : selectNoonMode({ state: card.schedule.state, exampleEn: card.exampleEn, meaningZh: card.meaningZh }, item);
    });
    expect(new Set(modes)).toEqual(new Set(['B', 'A_choice', 'A_recall']));
    expect(full.plan.seedRemaining).toBe(512);

    const short = await readyPlan('?noon=short');
    expect(short.cards).toHaveLength(18);
    expect(short.cards.filter((c) => c.schedule.dueDate !== null)).toHaveLength(14);
    expect(short.plan.seedRemaining).toBe(0);

    const empty = await readyPlan('?scenario=empty');
    expect(empty.plan.cardIds).toHaveLength(0);
    expect(empty.plan.noonItems).toHaveLength(0);
  });

  it('(AC-T33-12) (TC-15) prep-pending answers pending; srs defaults; checkin succeeds; nothing touches the network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { client } = createMockApi('?scenario=prep-pending');
    const plan = await client.planToday?.();
    expect(plan?.ok && plan.value.status).toBe('pending');
    const srs = await client.getSrsSettings?.();
    expect(srs?.ok && srs.value.step_days).toEqual([3, 7, 14]);
    const checkin = await client.checkin?.({ planDate: DEMO_PLAN_DATE, slot: 'noon', step: 'slot', status: 'opened' });
    expect(checkin).toEqual({ ok: true, value: null });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('(AC-T59-1) (TC-2) ready plans of size 25, 18 and 0 carry meta null and fallbackReason null', async () => {
    for (const query of ['', '?noon=short', '?scenario=empty']) {
      const { plan } = await readyPlan(query);
      expect(plan.status).toBe('ready');
      expect(plan.meta).toBeNull();
      expect(plan.fallbackReason).toBeNull();
    }
  });

  it('(AC-T33-6) review applies applyReview once per card and a second review is a conflict', async () => {
    const { client, plan, cards } = await readyPlan('');
    const first = plan.cardIds[0];
    if (first === undefined) throw new Error('no card');
    const before = cards.find((c) => c.id === first);
    const done = await client.review?.({ cardId: first, mode: 'A', rating: 'forgot' });
    expect(done?.ok && done.value.schedule.state).toBe(before?.schedule.state === 'reviewing' ? 'learning' : before?.schedule.state);
    const again = await client.review?.({ cardId: first, mode: 'A', rating: 'fast' });
    expect(again && !again.ok && again.error.kind).toBe('conflict');
    const reviewed = await client.listReviewedCardIds?.(plan.planDate);
    expect(reviewed).toEqual({ ok: true, value: [first] });
  });
});
