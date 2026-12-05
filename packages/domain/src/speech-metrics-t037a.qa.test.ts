import type { WordTiming } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { speechDurationMs } from './index.ts';

// QA probes for T-037a speechDurationMs (AC-T37-3).
const w = (startMs: number, endMs: number): WordTiming => ({ word: 'qa', startMs, endMs, confidence: null });

describe('T-037a QA: speechDurationMs (AC-T37-3)', () => {
  it('(QA-T37-27) (AC-T37-3) uses array order (first start, last end), not the min start or the max end', () => {
    expect(speechDurationMs([w(100, 200), w(300, 9000), w(400, 500)])).toBe(400);
    expect(speechDurationMs([w(800, 900), w(50, 60), w(1000, 1500)])).toBe(700);
  });

  it('(QA-T37-28) (AC-T37-3) zero-length and equal times give 0; a frozen input works and is not changed; same input gives the same answer', () => {
    expect(speechDurationMs([w(700, 700)])).toBe(0);
    expect(speechDurationMs([w(1000, 1200), w(900, 1000)])).toBe(0);
    expect(speechDurationMs([w(1000, 1200), w(900, 999)])).toBe(0);
    const frozen = Object.freeze([Object.freeze(w(10, 20)), Object.freeze(w(30, 45))]);
    expect(speechDurationMs(frozen)).toBe(35);
    expect(speechDurationMs(frozen)).toBe(35);
    expect(frozen).toEqual([w(10, 20), w(30, 45)]);
  });
});
