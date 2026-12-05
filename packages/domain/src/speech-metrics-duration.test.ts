import { describe, expect, it } from 'vitest';
import type { WordTiming } from '@english-coach/contracts';
import { speechDurationMs } from './speech-metrics.ts';

const w = (word: string, startMs: number, endMs: number): WordTiming => ({ word, startMs, endMs, confidence: null });

describe('speechDurationMs (ARCHITECTURE §4.8.2)', () => {
  it('(AC-T37-3) (TC-4) is 0 for no words', () => {
    expect(speechDurationMs([])).toBe(0);
  });

  it('(AC-T37-3) (TC-4) one word is endMs - startMs', () => {
    expect(speechDurationMs([w('hi', 500, 900)])).toBe(400);
  });

  it('(AC-T37-3) (TC-4) several words run from the first start to the last end', () => {
    expect(speechDurationMs([w('a', 100, 300), w('b', 400, 5000), w('c', 6000, 7200)])).toBe(7100);
  });

  it('(AC-T37-3) (TC-4) a negative result is 0 and the input is not changed', () => {
    const input = [w('a', 5000, 6000), w('b', 100, 200)];
    const copy = input.map((x) => ({ ...x }));
    expect(speechDurationMs(input)).toBe(0);
    expect(input).toEqual(copy);
  });
});
