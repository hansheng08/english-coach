import { err, ok } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import { makeTestPlanStore } from '../db/test/fakes.ts';
import { prepareNoon } from './prepare-noon.ts';
import { cardId, date, dbFailed, dueCard, newCard } from './test/mem-store.ts';

const PLAN_DATE = date('2026-11-24');
const TODAY_MS = Date.parse('2026-11-24T10:00:00+08:00');
const YESTERDAY_MS = Date.parse('2026-11-23T23:00:00+08:00');
const LEASE = '2026-11-24T05:00:00.000000+00:00';

/** The T-025a card set: due old cards, new cards, one card with nothing to ask about. */
const baseCards = () => [
  dueCard(1, '2026-11-01', { exampleEn: null, meaningZh: null }),
  ...Array.from({ length: 14 }, (_, i) => dueCard(i + 2, `2026-11-${String(i + 2).padStart(2, '0')}`)),
  dueCard(16, '2026-11-20'),
  ...Array.from({ length: 12 }, (_, i) => newCard(i + 21)),
];

function setup(cards: ReturnType<typeof baseCards>) {
  const readNewsSettings = vi.fn(() => Promise.resolve(err(dbFailed())));
  const readProviderSettings = vi.fn(() => Promise.resolve(err(dbFailed())));
  const store = makeTestPlanStore({ listCardCandidates: () => Promise.resolve(ok(cards)), readNewsSettings, readProviderSettings });
  return { store, readNewsSettings, readProviderSettings };
}

describe('prepareNoon (T-061a: existing cards only)', () => {
  it('(AC-T61-7) (TC-11) selects, postpones and fills in like T-025a; no seeds, no frozen extras, nothing but listCardCandidates is read', async () => {
    const s = setup(baseCards());
    const list = expectOk(await prepareNoon(s, PLAN_DATE, LEASE));
    expect(list.cardIds).not.toContain(cardId(1)); // nothing to ask about → postponed
    expect(list.cardIds).toContain(cardId(16)); // the 16th old card fills in
    expect(list.cardIds).toHaveLength(25);
    expect(list.noonItems.map((n) => n.card_id)).toEqual(list.cardIds);
    expect(list.seedRemaining).toBeNull();
    expect(s.readNewsSettings).not.toHaveBeenCalled();
    expect(s.readProviderSettings).not.toHaveBeenCalled();
  });

  it('(AC-T61-7) (TC-11) the question text is always buildNoonItem(card, undefined, planDate): only the rule-made cloze_en', async () => {
    const list = expectOk(await prepareNoon(setup([newCard(1)]), PLAN_DATE, LEASE));
    expect(list.noonItems[0]).toEqual({
      card_id: cardId(1),
      plain_en: null,
      cloze_en: 'Rising costs ____ of chiplets.',
      distractors: null,
      context_zh: null,
      blocks: null,
      shuffled_order: null,
    });
  });

  it("(AC-T61-7) (TC-11) today's news new cards stay out of the new pool; the result equals the one without them", async () => {
    const baseline = expectOk(await prepareNoon(setup(baseCards()), PLAN_DATE, LEASE));
    const extras = [
      newCard(101, { sourceType: 'news', createdAtMs: TODAY_MS, priorityNew: true }),
      newCard(102, { sourceType: 'news', createdAtMs: TODAY_MS, priorityNew: true }),
    ];
    const withExtras = expectOk(await prepareNoon(setup([...baseCards(), ...extras]), PLAN_DATE, LEASE));
    expect(withExtras.cardIds).toEqual(baseline.cardIds);
    expect(withExtras.cardIds).not.toContain(cardId(101));
    expect(withExtras.cardIds).not.toContain(cardId(102));
  });

  it("(AC-T61-7) (TC-11) a due old news card made today, yesterday's news card and manual cards are kept", async () => {
    const cards = [
      dueCard(201, '2026-11-20', { sourceType: 'news', createdAtMs: TODAY_MS }),
      newCard(202, { sourceType: 'news', createdAtMs: YESTERDAY_MS, priorityNew: true }),
      newCard(203, { sourceType: 'manual', createdAtMs: TODAY_MS, priorityNew: true }),
      newCard(204, { sourceType: 'news', createdAtMs: TODAY_MS, priorityNew: true }),
    ];
    const list = expectOk(await prepareNoon(setup(cards), PLAN_DATE, LEASE));
    expect(list.cardIds).toContain(cardId(201));
    expect(list.cardIds).toContain(cardId(202));
    expect(list.cardIds).toContain(cardId(203));
    expect(list.cardIds).not.toContain(cardId(204));
  });

  it('(AC-T61-7) reading the candidate cards fails → a cards failure carrying the original error', async () => {
    const store = makeTestPlanStore({ listCardCandidates: () => Promise.resolve(err(dbFailed())) });
    const failure = expectErr(await prepareNoon({ store }, PLAN_DATE, LEASE));
    expect(failure.step).toBe('cards');
    expect(failure.error.kind).toBe('db_failed');
  });
});
