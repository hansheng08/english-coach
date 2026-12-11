import { describe, expect, it } from 'vitest';
import {
  DiagnoseResponseSchema,
  DiagnosisSchema,
  DiagnosisStatsSchema,
  FILLER_BASES,
  FILLER_CANDIDATE_PHRASES,
  FillerCandidatesSchema,
  StoredDiagnosisSchema,
} from './evening.ts';

const chunk = (word: string): Record<string, unknown> => ({
  chunk: `drive ${word}`,
  meaning_zh: '推動',
  example_en: 'Rising costs drive adoption of chiplets.',
  senior_index: 0,
});

const diagnosis = {
  marks: [{ type: 'filler', span: { start: 0, end: 1 }, suggestion: null }],
  senior: [{ text: 'A sentence.', source: null }],
  upgrade_chunks: [chunk('adoption'), chunk('growth'), chunk('change')],
  stats: { pause_count: 1, filler_count: 2, wpm: 100 },
};

const candidates = {
  rules: 'filler-rules-v1',
  basis: 'punctuation_and_gaps',
  count: 1,
  items: [{ phrase: 'like', span: { start: 1, end: 2 } }],
};

describe('evening filler contracts (ARCHITECTURE §4.23.5, §4.16.1)', () => {
  it('(AC-T38-1) (TC-1) constants list the 11 candidates and 4 bases', () => {
    expect(FILLER_CANDIDATE_PHRASES).toHaveLength(11);
    expect([...FILLER_BASES]).toEqual(['punctuation_and_gaps', 'punctuation_only', 'gaps_only', 'none']);
  });

  it('(AC-T38-1) (TC-1) FillerCandidatesSchema requires count to equal items length', () => {
    expect(FillerCandidatesSchema.safeParse(candidates).success).toBe(true);
    expect(FillerCandidatesSchema.safeParse({ ...candidates, count: 2 }).success).toBe(false);
    expect(FillerCandidatesSchema.safeParse({ ...candidates, count: 0, items: [] }).success).toBe(true);
    expect(FillerCandidatesSchema.safeParse({ ...candidates, rules: 'filler-rules-v2' }).success).toBe(false);
    expect(
      FillerCandidatesSchema.safeParse({ ...candidates, items: [{ phrase: 'ok', span: { start: 0, end: 1 } }] }).success,
    ).toBe(false);
  });

  it('(AC-T38-1) (TC-1) StoredDiagnosisSchema needs stats.filler_candidates', () => {
    const rest = { marks: diagnosis.marks, senior: diagnosis.senior };
    const stored = { ...rest, stats: { ...diagnosis.stats, filler_candidates: candidates } };
    expect(StoredDiagnosisSchema.safeParse(stored).success).toBe(true);
    expect(StoredDiagnosisSchema.safeParse({ ...rest, stats: diagnosis.stats }).success).toBe(false);
  });

  it('(AC-T38-1) (TC-1) existing DiagnosisSchema shape is unchanged and strips filler_candidates', () => {
    expect(DiagnosisSchema.safeParse(diagnosis).success).toBe(true);
    expect(DiagnosisStatsSchema.safeParse(diagnosis.stats).success).toBe(true);
    const parsed = DiagnosisSchema.parse({ ...diagnosis, stats: { ...diagnosis.stats, filler_candidates: candidates } });
    expect(Object.keys(parsed.stats).sort()).toEqual(['filler_count', 'pause_count', 'wpm']);
  });

  it('(AC-T38-1) (TC-1) DiagnoseResponseSchema has the §4.16.1 shape', () => {
    const response = {
      answerId: '00000000-0000-4000-8000-000000000001',
      transcript: 'um hello',
      words: ['um', 'hello'],
      diagnosis,
      meta: { llmModel: 'gemini-3.8-flash' },
    };
    expect(DiagnoseResponseSchema.safeParse(response).success).toBe(true);
    expect(DiagnoseResponseSchema.safeParse({ ...response, meta: { llmModel: 'nope' } }).success).toBe(false);
  });
});
