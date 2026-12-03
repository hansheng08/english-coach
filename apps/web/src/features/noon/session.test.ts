import { describe, expect, it, vi } from 'vitest';
import { buildNoonSession, isOrderCorrect, noonComposition, randomSeed } from './session';
import { cardId, collected, learning, makeCard, makeItem, makePlan, reviewing, threeKinds } from './test/builders';

describe('buildNoonSession', () => {
  it('(AC-T33-1) (TC-1) follows card_ids order, skips cards already reviewed today, mode follows selectNoonMode', () => {
    const { cards, items } = threeKinds();
    const extraCards = [makeCard(4, { schedule: learning() }), makeCard(5, { schedule: reviewing() })];
    const extraItems = [makeItem(4), makeItem(5, { context_zh: 'x', blocks: ['a', 'b', 'c'], shuffled_order: [1, 2, 0] })];
    const all = [...cards, ...extraCards];
    const plan = makePlan([...items, ...extraItems]);
    const views = buildNoonSession(plan, all, [cardId(2)], vi.fn());
    expect(views.map((v) => v.card.id)).toEqual([cardId(1), cardId(3), cardId(4), cardId(5)]);
    expect(views.map((v) => v.mode)).toEqual(['B', 'A_recall', 'A_recall', 'B']);
    expect(views.map((v) => v.item.card_id)).toEqual(views.map((v) => v.card.id));
  });

  it('(AC-T33-1) (TC-1) a plan with all three kinds yields B, A_choice and A_recall', () => {
    const { cards, items } = threeKinds();
    const views = buildNoonSession(makePlan(items), cards, [], vi.fn());
    expect(views.map((v) => v.mode)).toEqual(['B', 'A_choice', 'A_recall']);
  });

  it('(AC-T33-1) (TC-2) a postponed card (no example, no meaning) is not asked and logs one line without card text', () => {
    const cards = [makeCard(1, { exampleEn: null, meaningZh: null, chunk: 'secret chunk' }), makeCard(2)];
    const items = [makeItem(1), makeItem(2)];
    const log = vi.fn<(line: string) => void>();
    const views = buildNoonSession(makePlan(items), cards, [], log);
    expect(views.map((v) => v.card.id)).toEqual([cardId(2)]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toContain(cardId(1));
    expect(log.mock.calls[0]?.[0]).not.toContain('secret chunk');
  });

  it('(AC-T33-1) (TC-2) a card without a noon item or without a loaded card is skipped', () => {
    const plan = makePlan([makeItem(1), makeItem(2)]);
    const log = vi.fn<(line: string) => void>();
    const views = buildNoonSession({ ...plan, noonItems: [makeItem(1)] }, [makeCard(1), makeCard(2)], [], log);
    expect(views.map((v) => v.card.id)).toEqual([cardId(1)]);
    expect(buildNoonSession(plan, [makeCard(2)], [], log).map((v) => v.card.id)).toEqual([cardId(2)]);
    expect(log).toHaveBeenCalledTimes(2);
  });
});

describe('noonComposition and isOrderCorrect', () => {
  it('(AC-T33-8) (TC-11) counts cards with a due date as old and without as new', () => {
    const cards = [...Array.from({ length: 14 }, (_, i) => makeCard(i + 1, { schedule: learning() })), ...Array.from({ length: 4 }, (_, i) => makeCard(i + 20, { schedule: collected() }))];
    expect(noonComposition(cards)).toEqual({ dueOld: 14, newCards: 4 });
  });

  it('(AC-T33-4) (TC-6) compares the text sequence, so duplicate blocks may go in either place', () => {
    expect(isOrderCorrect(['the', 'big', 'the'], ['the', 'big', 'the'])).toBe(true);
    expect(isOrderCorrect(['big', 'the', 'the'], ['the', 'big', 'the'])).toBe(false);
    expect(isOrderCorrect(['the'], ['the', 'big'])).toBe(false);
  });
});

describe('makePlan', () => {
  it('(AC-T59-1) (TC-1) always sets meta and fallbackReason to null, and keeps other overrides', () => {
    const plain = makePlan([]);
    expect(plain.meta).toBeNull();
    expect(plain.fallbackReason).toBeNull();
    const over = makePlan([], { seedRemaining: 0 });
    expect(over.meta).toBeNull();
    expect(over.fallbackReason).toBeNull();
    expect(over.seedRemaining).toBe(0);
  });

  it('(AC-T61-18) (TC-27) noonFallbackReason defaults to null and can be overridden', () => {
    expect(makePlan([]).noonFallbackReason).toBeNull();
    expect(makePlan([], { noonFallbackReason: 'no_consent' }).noonFallbackReason).toBe('no_consent');
    expect(makePlan([], { noonFallbackReason: null }).noonFallbackReason).toBeNull();
  });
});

describe('randomSeed', () => {
  it('(AC-T33-2) (TC-3) takes the seed from crypto.getRandomValues', () => {
    const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
      if (array instanceof Uint32Array) array[0] = 12345;
      return array;
    });
    expect(randomSeed()).toBe(12345);
    spy.mockRestore();
  });
});
