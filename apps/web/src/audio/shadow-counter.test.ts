import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createShadowCounter, listenLimitMs } from './shadow-counter';

function make(targetCount: number, referenceMs = 2000) {
  const clock = { t: 0 };
  let completions = 0;
  const counter = createShadowCounter({
    targetCount,
    referenceMs,
    now: () => clock.t,
    onComplete: () => (completions += 1),
  });
  return { counter, clock, completions: () => completions };
}

describe('shadow-counter', () => {
  it('(AC-T28-5) (TC-6) the listen limit is reference × 2 + 2 s and stops at the current count', () => {
    expect(listenLimitMs(2000)).toBe(6000);
    const { counter, clock } = make(2);
    counter.startListening();
    clock.t = 5999;
    expect(counter.tick().listening).toBe(true);
    clock.t = 6000;
    const s = counter.tick();
    expect(s).toMatchObject({ count: 0, listening: false, completed: false });
  });

  it('(AC-T28-5) (TC-6) each counted utterance restarts the limit', () => {
    const { counter, clock } = make(3);
    counter.startListening();
    clock.t = 5000;
    expect(counter.reportAutoCount(1).count).toBe(1);
    clock.t = 10_000; // 5000 ms after the last count, limit is 6000
    expect(counter.tick().listening).toBe(true);
    clock.t = 11_000;
    expect(counter.tick()).toMatchObject({ count: 1, listening: false });
  });

  it('(AC-T28-5) (TC-6) manual +1 stops at the target of 2 and reports completion once', () => {
    const { counter, completions } = make(2);
    expect(counter.addManual().count).toBe(1);
    expect(counter.addManual()).toMatchObject({ count: 2, completed: true });
    expect(counter.addManual().count).toBe(2);
    expect(completions()).toBe(1);
  });

  it('(AC-T28-5) (TC-6) a target of 3 needs 3 counts, automatic and manual add together', () => {
    const { counter, completions } = make(3);
    counter.startListening();
    counter.reportAutoCount(1);
    counter.reportAutoCount(1); // same count reported again adds nothing
    expect(counter.getState()).toMatchObject({ count: 1, completed: false });
    counter.addManual();
    expect(counter.getState().count).toBe(2);
    expect(completions()).toBe(0);
    expect(counter.reportAutoCount(2)).toMatchObject({ count: 3, completed: true, listening: false });
    expect(completions()).toBe(1);
  });

  it('(AC-T28-5) (TC-6) a new listening session counts from zero again', () => {
    const { counter } = make(3);
    counter.startListening();
    counter.reportAutoCount(1);
    counter.startListening();
    expect(counter.reportAutoCount(1).count).toBe(2);
  });
});

describe('T-028a static rules', () => {
  const FILES = ['vad.ts', 'level-meter.ts', 'shadow-counter.ts'] as const;
  const specifiers = (text: string): string[] =>
    [...text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');

  it('(AC-T28-6) (TC-7) the three files import no api, features, pwa, supabase or recorder code and never fetch', () => {
    for (const file of FILES) {
      const text = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
      for (const spec of specifiers(text)) {
        expect(spec, file).not.toMatch(/(^|\/)(api|features|pwa)(\/|$)|^@supabase\//);
        expect(spec, file).not.toMatch(/(^|\/)(recorder|evening-recorder|wav|pcm-capture\.worklet)(\.ts)?$/);
      }
      expect(text, file).not.toMatch(/\bfetch\s*\(/);
    }
  });
});
