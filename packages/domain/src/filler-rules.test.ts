import type { Transcript } from '@english-coach/contracts';
import { FILLER_BASES, FILLER_CANDIDATE_PHRASES } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { FILLER_RULES_VERSION, SHORT_PAUSE_THRESHOLD_MS, analyzeFillers } from './filler-rules.ts';
import type { FillerAnalysis, FillerGapMode } from './filler-rules.ts';
import rawVectors from './filler-rules-vectors.json';

type Vector = {
  readonly id: string;
  readonly text: string;
  readonly words?: readonly string[];
  readonly gapsMs?: readonly number[];
  readonly gapMode: string;
  readonly expected: {
    readonly fillerCount: number;
    readonly candidates: readonly { readonly phrase: string; readonly span: readonly number[] }[];
    readonly basis: string;
  };
};

const vectors: readonly Vector[] = rawVectors;

const modeOf = (v: Vector): FillerGapMode => (v.gapMode === 'punctuation-only' ? 'punctuation-only' : 'timestamps');

// §4.23.7：每個字 300 ms、從 0 起；gapsMs[i] ＝ 第 i 與 i+1 個字之間的靜音。
function build(text: string, words: readonly string[], gapsMs: readonly number[] | undefined): Transcript {
  let t = 0;
  const timed = words.map((word, i) => {
    const startMs = t;
    const endMs = startMs + 300;
    t = endMs + (gapsMs?.[i] ?? 0);
    return { word, startMs, endMs, confidence: null };
  });
  const last = timed[timed.length - 1];
  return {
    text,
    language: 'en',
    durationMs: Math.max(1, last?.endMs ?? 0),
    provider: 'groq',
    model: 'whisper-large-v3-turbo',
    timing: 'words',
    words: timed,
  };
}

const splitWords = (text: string): string[] => text.split(/\s+/).filter((w) => w !== '');
const stripPunct = (w: string): string => w.replace(/^[^A-Za-z']+|[^A-Za-z']+$/g, '');

// 兩種字形：words 帶標點、words 不帶標點（標點只在 text）。有寫 words 的向量只跑一次。
function shapesOf(v: Vector): { label: string; transcript: Transcript }[] {
  if (v.words !== undefined) return [{ label: 'explicit words', transcript: build(v.text, v.words, v.gapsMs) }];
  const raw = splitWords(v.text);
  return [
    { label: 'with punctuation', transcript: build(v.text, raw, v.gapsMs) },
    { label: 'without punctuation', transcript: build(v.text, raw.map(stripPunct), v.gapsMs) },
  ];
}

const summarize = (a: FillerAnalysis): Vector['expected'] => ({
  fillerCount: a.fillerSpans.length,
  candidates: a.candidates.map((c) => ({ phrase: c.phrase, span: [c.span.start, c.span.end] })),
  basis: a.basis,
});

const PRD_IDS = new Set(['V01', 'V02', 'V03', 'V04', 'V05', 'V06', 'V07', 'V08', 'V09', 'V10']);

describe('filler rules vectors (ARCHITECTURE §4.23.7)', () => {
  it('(AC-T38-2) (TC-2) vector file holds V01 to V52', () => {
    const ids = vectors.map((v) => v.id);
    for (let n = 1; n <= 52; n += 1) {
      expect(ids).toContain(`V${String(n).padStart(2, '0')}`);
    }
  });

  it('(AC-T38-2) constants match the spec', () => {
    expect(SHORT_PAUSE_THRESHOLD_MS).toBe(500);
    expect(FILLER_RULES_VERSION).toBe('filler-rules-v1');
  });

  for (const v of vectors) {
    const prd = PRD_IDS.has(v.id) ? `(TC-3) (PRD AC-15 例句 ${String(Number(v.id.slice(1)))}) ` : '';
    for (const shape of shapesOf(v)) {
      it(`(AC-T38-2) (TC-2) ${prd}${v.id} ${shape.label}: ${JSON.stringify(v.text)}`, () => {
        const a = analyzeFillers(shape.transcript, modeOf(v));
        expect(summarize(a)).toEqual(v.expected);
        if (PRD_IDS.has(v.id)) {
          // (TC-3) 贅詞次數與候選次數同 PRD AC-15
          expect(a.fillerSpans.length).toBe(v.expected.fillerCount);
          expect(a.candidates.length).toBe(v.expected.candidates.length);
        }
      });
    }
  }
});

describe('filler rules properties (§4.23.7 必測性質 1～3)', () => {
  it('(AC-T38-3) (TC-4) is reproducible', () => {
    for (const v of vectors) {
      for (const shape of shapesOf(v)) {
        expect(analyzeFillers(shape.transcript, modeOf(v))).toEqual(analyzeFillers(shape.transcript, modeOf(v)));
      }
    }
  });

  it('(AC-T38-3) (TC-4) gapMode never changes fillerSpans', () => {
    for (const v of vectors) {
      for (const shape of shapesOf(v)) {
        const a = analyzeFillers(shape.transcript, 'timestamps');
        const b = analyzeFillers(shape.transcript, 'punctuation-only');
        expect(b.fillerSpans).toEqual(a.fillerSpans);
      }
    }
  });

  it('(AC-T38-3) (TC-5) candidates are ordered, disjoint, and never overlap fillerSpans', () => {
    for (const v of vectors) {
      for (const shape of shapesOf(v)) {
        for (const mode of ['timestamps', 'punctuation-only'] as const) {
          const a = analyzeFillers(shape.transcript, mode);
          let prevEnd = 0;
          for (const c of a.candidates) {
            expect(c.span.start).toBeGreaterThanOrEqual(prevEnd);
            prevEnd = c.span.end;
            for (const f of a.fillerSpans) {
              expect(c.span.start < f.end && f.start < c.span.end).toBe(false);
            }
          }
          for (let i = 1; i < a.fillerSpans.length; i += 1) {
            expect(a.fillerSpans[i]?.start ?? 0).toBeGreaterThan(a.fillerSpans[i - 1]?.start ?? 0);
          }
        }
      }
    }
  });

  it('(AC-T38-3) (TC-5) fillerCount excludes candidates', () => {
    // V49: one filler (um) plus one candidate (like) -> fillerSpans holds only um
    const v = vectors.find((x) => x.id === 'V49');
    expect(v).toBeDefined();
    if (v === undefined) return;
    for (const shape of shapesOf(v)) {
      const a = analyzeFillers(shape.transcript, 'timestamps');
      expect(a.fillerSpans).toEqual([{ start: 2, end: 3 }]);
      expect(a.candidates).toHaveLength(1);
    }
  });

  it('(AC-T38-3) does not throw on timing none or empty words', () => {
    const none: Transcript = {
      text: 'um',
      language: 'en',
      durationMs: 1,
      provider: 'groq',
      model: 'whisper-large-v3-turbo',
      timing: 'none',
    };
    expect(analyzeFillers(none, 'timestamps')).toEqual({ fillerSpans: [], candidates: [], basis: 'none' });
  });
});

describe('filler rules coverage (§4.23.7 覆蓋要求)', () => {
  const positive = (phrase: string): boolean =>
    vectors.some((v) => v.expected.candidates.some((c) => c.phrase === phrase));
  const negative = (phrase: string): boolean =>
    vectors.some((v) => {
      const words = (v.words ?? splitWords(v.text)).map((w) => stripPunct(w).toLowerCase()).join(' ');
      return words.includes(phrase) && !v.expected.candidates.some((c) => c.phrase === phrase);
    });

  for (const phrase of FILLER_CANDIDATE_PHRASES) {
    it(`(AC-T38-5) (TC-8) candidate "${phrase}" has a positive and a negative vector`, () => {
      expect(positive(phrase)).toBe(true);
      expect(negative(phrase)).toBe(true);
    });
  }

  it('(AC-T38-5) (TC-8) every basis value appears in a vector', () => {
    for (const basis of FILLER_BASES) {
      expect(vectors.some((v) => v.expected.basis === basis)).toBe(true);
    }
  });

  it('(AC-T38-5) (TC-8) digit spelling mismatch (V51) and match (V52) are covered', () => {
    const v51 = vectors.find((v) => v.id === 'V51');
    const v52 = vectors.find((v) => v.id === 'V52');
    expect(v51?.expected.basis).toBe('gaps_only');
    expect(v52?.expected.basis).toBe('punctuation_and_gaps');
  });

  it('(AC-T38-5) (TC-8) F-1 families have variant and counter-example vectors', () => {
    const v11 = vectors.find((v) => v.id === 'V11');
    const v43 = vectors.find((v) => v.id === 'V43');
    const v12 = vectors.find((v) => v.id === 'V12');
    const v44 = vectors.find((v) => v.id === 'V44');
    expect(v11?.expected.fillerCount).toBe(7);
    expect(v43?.expected.fillerCount).toBe(17);
    expect(v12?.expected.fillerCount).toBe(0);
    expect(v44?.expected.fillerCount).toBe(0);
  });
});
