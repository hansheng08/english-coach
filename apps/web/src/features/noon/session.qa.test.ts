import { describe, expect, it, vi } from 'vitest';
import { buildNoonSession, isOrderCorrect, noonComposition } from './session';
import { collected, learning, makeCard, makeItem, makePlan, reviewing } from './test/builders';

// QA probes for T-033 session helpers (AC-T33-1, AC-T33-4, AC-T33-8). Low-entropy fakes.

describe('T-033 QA buildNoonSession / composition / order', () => {
  it('(QA-1) (AC-T33-1) (TC-2) a postponed card is omitted and the log has the card id but no chunk or meaning', () => {
    const card = makeCard(1, { chunk: 'secret-chunk', meaningZh: null, exampleEn: null, schedule: collected() });
    const item = makeItem(1);
    const log = vi.fn();
    const views = buildNoonSession(makePlan([item]), [card], [], log);
    expect(views).toEqual([]);
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]?.[0]);
    expect(line).toContain(card.id);
    expect(line).toContain('postpone');
    expect(line).not.toContain('secret-chunk');
      });

  it('(QA-2) (AC-T33-1) (TC-1) already-reviewed cards are skipped and remaining views follow card_ids with selectNoonMode', () => {
    const cards = [
      makeCard(1, { schedule: reviewing(), exampleEn: 'I push back on the plan.' }),
      makeCard(2, { schedule: learning(), exampleEn: 'We wrap up at noon.', chunk: 'wrap up' }),
      makeCard(3, { schedule: collected(), exampleEn: null, meaningZh: '聯絡' }),
    ];
    const items = [
      makeItem(1, { context_zh: '情境', blocks: ['I', 'push back', 'on the plan.'], shuffled_order: [1, 0, 2] }),
      makeItem(2, { plain_en: 'We finish at noon.', distractors: ['a', 'b', 'c'] }),
      makeItem(3, { cloze_en: 'Let us ____ soon.' }),
    ];
    const reviewed = cards[1];
    expect(reviewed).toBeDefined();
    if (reviewed === undefined) return;
    const views = buildNoonSession(makePlan(items), cards, [reviewed.id]);
    expect(views.map((v) => v.mode)).toEqual(['B', 'A_recall']);
    expect(views.map((v) => v.card.chunk)).toEqual([cards[0]?.chunk, cards[2]?.chunk]);
  });

  it('(QA-3) (AC-T33-8) (TC-11) noonComposition counts a due date as old and null as new', () => {
    const cards = [makeCard(1, { schedule: learning() }), makeCard(2, { schedule: collected() }), makeCard(3, { schedule: reviewing() })];
    expect(noonComposition(cards)).toEqual({ dueOld: 2, newCards: 1 });
  });

  it('(QA-4) (AC-T33-4) (TC-6) isOrderCorrect compares the text sequence, so two identical blocks may swap', () => {
    const blocks = ['the', 'cat', 'the', 'mat'];
    expect(isOrderCorrect(['the', 'cat', 'the', 'mat'], blocks)).toBe(true);
    expect(isOrderCorrect(['the', 'cat', 'mat', 'the'], blocks)).toBe(false);
    expect(isOrderCorrect(['the', 'cat', 'the'], blocks)).toBe(false);
  });
});
