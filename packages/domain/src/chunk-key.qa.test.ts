import { describe, expect, it } from 'vitest';
import vectors from './chunk-key-vectors.json';
import { chunkKey } from './chunk-key.ts';

// QA probes for T-063 (docs/tasks/T-063.md v1.0, ARCHITECTURE §4.22.3-§4.22.4).
// `refKey` below is written from the §4.22.3 text only (code-point sets W and K, six steps); it does not read chunk-key.ts or words.ts.

const W = new Set<number>([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]);
for (let c = 0x2000; c <= 0x200a; c += 1) W.add(c);

function inK(cp: number): boolean {
  return (cp >= 0x61 && cp <= 0x7a) || (cp >= 0x30 && cp <= 0x39) || cp === 0x27;
}

function refKey(input: string): string {
  // 1. ASCII hyphen -> space; 2. ASCII A-Z -> a-z only.
  const chars = Array.from(input).map((ch) => {
    if (ch === '-') return ' ';
    const cp = ch.codePointAt(0) ?? 0;
    return cp >= 0x41 && cp <= 0x5a ? String.fromCharCode(cp + 32) : ch;
  });
  // 3. split on runs of W.
  const words: string[][] = [[]];
  for (const ch of chars) {
    if (W.has(ch.codePointAt(0) ?? 0)) words.push([]);
    else words[words.length - 1]?.push(ch);
  }
  // 4. strip head and tail characters outside K; 5. drop empty words; 6. join with one space.
  const out: string[] = [];
  for (const w of words) {
    let i = 0;
    let j = w.length;
    while (i < j && !inK(w[i]?.codePointAt(0) ?? 0)) i += 1;
    while (j > i && !inK(w[j - 1]?.codePointAt(0) ?? 0)) j -= 1;
    if (j > i) out.push(w.slice(i, j).join(''));
  }
  return out.join(' ');
}

interface Vector {
  readonly input: string;
  readonly key: string;
}
const list = vectors as readonly Vector[];

// Hard-coded expectations, recomputed by hand-checked independent script from §4.22.3 (none of these are in the vector file).
const BOUNDARY: readonly (readonly [string, string])[] = [
  ['A-B_c', 'a b_c'],
  ['tab\u0009here', 'tab here'],
  ['\u2000\u2001\u2002 x \u200a', 'x'],
  ['x\u2007y', 'x y'],
  ['x\u2008y', 'x y'],
  ['x\u2009y', 'x y'],
  ['p\u2004q\u2005r\u2006s\u200at', 'p q r s t'],
  ['\u000bx\u000c', 'x'],
  ['x\u200cy', 'x\u200cy'],
  ['x\u001cy', 'x\u001cy'],
  ['x\u001fy', 'x\u001fy'],
  ['\'', '\''],
  ['\'\'', '\'\''],
  ['\'-\'', '\' \''],
  ['007 bond', '007 bond'],
  ['9 to 5', '9 to 5'],
  ['AZaz09@[`{', 'azaz09'],
  ['a@b', 'a@b'],
  ['a{b', 'a{b'],
  ['a`b', 'a`b'],
  ['a[b', 'a[b'],
  [':9/', '9'],
  ['/a:', 'a'],
  ['na\u00efve', 'na\u00efve'],
  ['Zo\u00eb', 'zo'],
  ['e\u0301', 'e'],
  ['a\u2010b', 'a\u2010b'],
  ['a - b', 'a b'],
  ['\u000d\u000a\u0009', ''],
  ['x\u00a0\u00a0y', 'x y'],
  ['  ', ''],
  ['it\u2019s', 'it\u2019s'],
  ['a\u2013b', 'a\u2013b'],
  ['\u2022 bullet point \u2022', 'bullet point'],
  ['C++ code', 'c code'],
  ['wi-fi: on/off', 'wi fi on/off'],
  ['a.b.c', 'a.b.c'],
  ['...ellipsis...', 'ellipsis'],
  ['Hello, World! How\'s it going?', 'hello world how\'s it going'],
  ['\ud83d\ude00', ''],
  ['x\ud83d\ude00y', 'x\ud83d\ude00y'],
  ['\ud83d\ude00x\ud83d\ude00 y', 'x y'],
  ['a\u200bb c', 'a\u200bb c'],
  ['\u200b', ''],
  ['\ufeffx\ufeff', 'x'],
  ['A\u3000B\u2028C\u2029D', 'a b c d'],
  ['-', ''],
  ['Buy-in', 'buy in'],
  ['BUY  IN', 'buy in'],
  ['don\'t-stop', 'don\'t stop']
];

describe('T-063 QA chunk_key (independent recomputation)', () => {
  it('(QA-T63-1) every vector key in the JSON file equals the key recomputed from the §4.22.3 text, and equals chunkKey', () => {
    expect(list.length).toBeGreaterThanOrEqual(30);
    expect(list.filter((v) => refKey(v.input) !== v.key).map((v) => v.input)).toEqual([]);
    expect(list.filter((v) => chunkKey(v.input) !== v.key).map((v) => v.input)).toEqual([]);
  });

  it('(QA-T63-2) at least 10 boundary inputs outside the vector file have the hard-coded key, in both refKey and chunkKey', () => {
    expect(BOUNDARY.length).toBeGreaterThanOrEqual(10);
    const known = new Set(list.map((v) => v.input));
    expect(BOUNDARY.filter(([input]) => known.has(input))).toEqual([]);
    expect(BOUNDARY.filter(([input, key]) => refKey(input) !== key).map(([input]) => input)).toEqual([]);
    expect(BOUNDARY.filter(([input, key]) => chunkKey(input) !== key).map(([input]) => input)).toEqual([]);
  });

  it('(QA-T63-3) 20000 deterministic random strings give the same key in refKey and chunkKey', () => {
    const alphabet = [
      'a', 'B', 'z', 'Z', '0', '9', "'", '-', '.', ',', '!', ' ', ' ', '\t', '\n', '\r', '\v', '\f', '\u00a0', '\u0085',
      '\u180e', '\u200b', '\u200a', '\u2009', '\u2000', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff', '\u1680',
      '\u2010', '\u2014', '\u2212', '\u2019', '\ud83d\ude00', '\u2060', '\u200c', '\uff41', '\u000e', '\u001f', '\u001c', '\u0001',
      '\u007f', '\u0080', '\u00e9', '\u0301', '\u2007', '\u2008', 'x', 'Q', '_', '(', ')', '"', '`', '~', '/', '\u4e2d',
    ];
    let seed = 20261206;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const mismatches: string[] = [];
    for (let n = 0; n < 20000; n += 1) {
      const len = Math.floor(next() * 14);
      let s = '';
      for (let j = 0; j < len; j += 1) s += alphabet[Math.floor(next() * alphabet.length)] ?? '';
      if (refKey(s) !== chunkKey(s)) mismatches.push(JSON.stringify(s));
    }
    expect(mismatches).toEqual([]);
  });

  it('(QA-T63-4) a key is idempotent and contains no leading, trailing or doubled space', () => {
    for (const [input] of BOUNDARY) {
      const k = chunkKey(input);
      expect(chunkKey(k)).toBe(k);
      expect(k).not.toMatch(/^ | $|  /);
    }
  });

  it('(QA-T63-5) the shared vectors cover each non-ASCII member of W and the three look-alikes outside W', () => {
    const inputs = new Set(list.map((v) => v.input));
    const mustHave = [0xa0, 0x1680, 0x2003, 0x2028, 0x202f, 0x205f, 0x3000, 0xfeff, 0x85, 0x180e, 0x200b];
    for (const cp of mustHave) {
      expect([...inputs].some((s) => s.includes(String.fromCharCode(cp)))).toBe(true);
    }
    expect([...inputs].some((s) => s.includes('\ud83d\ude00'))).toBe(true);
  });
});
