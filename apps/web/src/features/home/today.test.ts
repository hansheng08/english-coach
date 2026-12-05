import { describe, expect, it } from 'vitest';
import { checkin, completed, opened } from './test/builders';
import { slotOpened, stepStates } from './today';

describe('stepStates', () => {
  it('(AC-T26-2) (TC-2) morning: reading done makes shadowing the next step', () => {
    expect(stepStates('morning', [completed('morning', 'reading')])).toEqual(['done', 'next']);
  });

  it('(AC-T26-2) (TC-2) evening: a skipped middle step moves on; the first not-done step is next', () => {
    expect(stepStates('evening', [checkin('evening', 'rewrite_shadow', 'skipped')])).toEqual(['next', 'skipped', 'todo']);
  });

  it('(AC-T26-2) (TC-2) completed wins over skipped on the same step', () => {
    const events = [checkin('evening', 'first_answer', 'skipped'), completed('evening', 'first_answer')];
    expect(stepStates('evening', events)).toEqual(['done', 'next', 'todo']);
  });

  it('(AC-T26-2) (TC-2) events of other slots are ignored; no events means the first step is next', () => {
    expect(stepStates('noon', [completed('morning', 'reading')])).toEqual(['next']);
    expect(stepStates('morning', [])).toEqual(['next', 'todo']);
  });

  it('(AC-T26-3) (TC-4) slotOpened needs the opened event of that slot only', () => {
    expect(slotOpened('morning', [opened('morning')])).toBe(true);
    expect(slotOpened('morning', [opened('evening'), completed('morning', 'reading')])).toBe(false);
  });
});
