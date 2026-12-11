import type { Transcript } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { analyzeFillers } from './filler-rules.ts';
import { computeSpeechMetrics } from './speech-metrics.ts';
import type { FillerRulesConfig } from './speech-metrics.ts';

const CONFIG: FillerRulesConfig = { rules: 'filler-rules-v1', gapMode: 'timestamps' };

function make(words: readonly (readonly [string, number, number])[], durationMs: number, text = ''): Transcript {
  return {
    text,
    language: 'en',
    durationMs,
    provider: 'groq',
    model: 'whisper-large-v3-turbo',
    timing: 'words',
    words: words.map(([word, startMs, endMs]) => ({ word, startMs, endMs, confidence: null })),
  };
}

const sample = make(
  [
    ['Um,', 0, 300],
    ['so,', 300, 600],
    ['we', 3000, 3300],
    ['ship', 3300, 3600],
    ['uh', 3600, 3900],
  ],
  60000,
  'Um, so, we ship uh',
);

describe('computeSpeechMetrics with FillerRulesConfig (ARCHITECTURE §4.23.2)', () => {
  it('(AC-T38-4) (TC-6) fillerCount equals fillerSpans.length and excludes candidates', () => {
    const r = computeSpeechMetrics(sample, CONFIG);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.fillerCount).toBe(r.value.fillerSpans.length);
    expect(r.value.fillerCount).toBe(2);
    expect(r.value.fillerCandidates).toEqual([{ phrase: 'so', span: { start: 1, end: 2 } }]);
    const a = analyzeFillers(sample, CONFIG.gapMode);
    expect(r.value.fillerSpans).toEqual(a.fillerSpans);
    expect(r.value.fillerBasis).toBe(a.basis);
  });

  it('(AC-T38-4) (TC-6) pauseCount, wordCount and wpm match the array overload', () => {
    const legacy = computeSpeechMetrics(sample, ['um', 'uh']);
    const next = computeSpeechMetrics(sample, CONFIG);
    expect(legacy.ok && next.ok).toBe(true);
    if (!legacy.ok || !next.ok) return;
    expect(next.value.pauseCount).toBe(legacy.value.pauseCount);
    expect(next.value.wordCount).toBe(legacy.value.wordCount);
    expect(next.value.wpm).toBe(legacy.value.wpm);
    expect(next.value.pauseCount).toBe(1);
  });

  it('(AC-T38-4) (TC-6) returns the same validation errors as the array overload', () => {
    const none: Transcript = {
      text: '',
      language: 'en',
      durationMs: 1000,
      provider: 'groq',
      model: 'whisper-large-v3-turbo',
      timing: 'none',
    };
    const zero = make([['a', 0, 1]], 0);
    const unsorted = make(
      [
        ['a', 500, 600],
        ['b', 100, 200],
      ],
      1000,
    );
    for (const t of [none, zero, unsorted]) {
      const legacy = computeSpeechMetrics(t, []);
      const next = computeSpeechMetrics(t, CONFIG);
      expect(legacy.ok).toBe(false);
      expect(next.ok).toBe(false);
      if (!legacy.ok && !next.ok) {
        expect(next.error.kind).toBe('validation');
        expect(next.error).toEqual(legacy.error);
      }
    }
  });

  it('(AC-T38-4) (TC-6) the two overloads are told apart by the second argument and never mixed', () => {
    const legacy = computeSpeechMetrics(sample, ['um']);
    expect(legacy.ok && legacy.value.fillerCount).toBe(1);
    expect(legacy.ok && 'fillerSpans' in legacy.value).toBe(false);
    const next = computeSpeechMetrics(sample, CONFIG);
    expect(next.ok && 'fillerSpans' in next.value).toBe(true);
  });

  it('(AC-T38-4) (TC-7) the existing overload keeps its behaviour', () => {
    const r = computeSpeechMetrics(sample, ['uh', 'so']);
    expect(r.ok && r.value.fillerCount).toBe(2);
  });
});
