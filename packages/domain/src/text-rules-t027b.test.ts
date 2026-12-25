import { ChunkTextSchema } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { toChunkText } from './text-rules.ts';

// ARCHITECTURE §4.22.11 的 16 筆測試向量。
const VECTORS: readonly (readonly [string, string | null])[] = [
  ['Don’t worry,', "Don't worry"],
  ['buy-in.', 'buy-in'],
  ['3 times', null],
  ['café', null],
  ['"Hello!"', 'Hello'],
  ['  take   off  ', 'take off'],
  ['U.S. market', null],
  ['- ', null],
  ['‘quoted’', "'quoted'"],
  ['(get) buy-in!', 'get buy-in'],
  ['3rd party', '3rd party'],
  ['COVID-19', 'COVID-19'],
  ['a/b testing', null],
  ["'--'", null],
  ['take off', 'take off'],
  ['“Hello”', 'Hello'],
  // T-070 (AC-T70-6, ADR-025 決定 3)
  ['5G network', '5G network'],
  ['H200 chip,', 'H200 chip'],
  ['2026', null],
  ['100 200', null],
];

describe('toChunkText (AC-T27-20)', () => {
  it.each(VECTORS)('(AC-T27-20) (AC-T70-6) (TC-6) (TC-8) vector %j → %j', (input, expected) => {
    expect(toChunkText(input)).toBe(expected);
  });

  it('(AC-T27-20) (TC-6) every non-null result passes ChunkTextSchema and is not longer than the selection', () => {
    for (const [input] of VECTORS) {
      const out = toChunkText(input);
      if (out === null) continue;
      expect(ChunkTextSchema.safeParse(out).success).toBe(true);
      expect(out.length).toBeLessThanOrEqual(input.length);
    }
  });

  it('(AC-T27-20) (TC-6) the same input gives the same result twice', () => {
    for (const [input] of VECTORS) expect(toChunkText(input)).toBe(toChunkText(input));
  });
});
