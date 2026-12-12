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
  ['3rd party', null],
  ['COVID-19', null],
  ['a/b testing', null],
  ["'--'", null],
  ['take off', 'take off'],
  ['“Hello”', 'Hello'],
];

describe('toChunkText (AC-T27-20)', () => {
  it.each(VECTORS)('(AC-T27-20) (TC-6) vector %j → %j', (input, expected) => {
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
