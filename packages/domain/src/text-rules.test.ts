import { describe, expect, it } from 'vitest';
import { checkChunk, checkExampleEn, checkMeaningZh, checkSynonyms } from './text-rules.ts';

describe('text rules (AC-T27-2)', () => {
  it('(AC-T27-2) (TC-2) C3: 1 to 30 characters with a Han character; the value is trimmed', () => {
    expect(checkMeaningZh(' 負起責任 ')).toEqual({ ok: true, value: '負起責任' });
    expect(checkMeaningZh('a'.repeat(5)).ok).toBe(false);
    expect(checkMeaningZh('   ').ok).toBe(false);
    expect(checkMeaningZh('負'.repeat(30)).ok).toBe(true);
    expect(checkMeaningZh('負'.repeat(31)).ok).toBe(false);
  });

  it('(AC-T27-2) (TC-2) E1: 5 to 25 words, contains the chunk, no slash and no line break', () => {
    const chunk = 'take ownership';
    expect(checkExampleEn('I will take ownership of this task.', chunk).ok).toBe(true);
    expect(checkExampleEn('Take ownership now.', chunk).ok).toBe(false); // 3 words
    expect(checkExampleEn('We should really finish the work today.', chunk).ok).toBe(false); // no chunk
    expect(checkExampleEn('I will take ownership / of this task.', chunk).ok).toBe(false);
    expect(checkExampleEn('I will take ownership\nof this task.', chunk).ok).toBe(false);
    expect(checkExampleEn(`${'word '.repeat(24)}take ownership`, chunk).ok).toBe(false); // 26 words
  });

  it('(AC-T27-2) (TC-2) S1: 2 to 4 items of 1 to 6 words, not the chunk, no duplicates', () => {
    const chunk = 'take ownership';
    expect(checkSynonyms(['be accountable for', 'own it'], chunk).ok).toBe(true);
    expect(checkSynonyms(['own it'], chunk).ok).toBe(false);
    expect(checkSynonyms(['a b', 'c d', 'e f', 'g h', 'i j'], chunk).ok).toBe(false);
    expect(checkSynonyms(['Take-Ownership', 'own it'], chunk).ok).toBe(true); // 連字號不再當相等（TC-17）
    expect(checkSynonyms(['own it', 'Own It'], chunk).ok).toBe(false);
    expect(checkSynonyms(['one two three four five six seven', 'own it'], chunk).ok).toBe(false);
  });

  it('(AC-T27-2) (TC-2) K1: the chunk format', () => {
    expect(checkChunk('take ownership').ok).toBe(true);
    expect(checkChunk("don't worry").ok).toBe(true);
    expect(checkChunk('').ok).toBe(false);
    expect(checkChunk('take  ownership').ok).toBe(false);
    expect(checkChunk('take 2 things').ok).toBe(false);
    expect(checkChunk('!!!').ok).toBe(false);
  });

  it('(AC-T27-2) (TC-2) failures are validation errors that carry only a rule name', () => {
    const r = checkMeaningZh('secret english text');
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : JSON.stringify(r.error)).not.toContain('secret');
    expect(r.ok ? '' : r.error.kind).toBe('validation');
  });

  it('(AC-T27-18) (TC-17) simple normalization: case and spaces are folded, hyphens are not, and there is no chunkKey', () => {
    const chunk = 'take ownership';
    expect(checkExampleEn('We will  TAKE   Ownership of this task.', chunk).ok).toBe(true);
    expect(checkExampleEn('We will take-ownership of this task now.', chunk).ok).toBe(false);
    expect(checkExampleEn('We should really finish the work today.', chunk).ok).toBe(false);
    expect(checkSynonyms(['  TAKE   ownership ', 'own it'], chunk).ok).toBe(false);
    expect(checkSynonyms(['own it', '  OWN   it '], chunk).ok).toBe(false);
    expect(checkSynonyms(['Take-Ownership', 'own it'], chunk).ok).toBe(true);
    const source = [checkExampleEn, checkSynonyms].map((f) => f.toString()).join('\n');
    expect(source).not.toContain('chunkKey');
    expect(source).not.toContain('detectChunkHits');
  });
});
