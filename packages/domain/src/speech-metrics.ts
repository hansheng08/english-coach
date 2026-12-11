import { err, ok } from '@english-coach/contracts';
import type { FillerBasis, Result, Transcript, ValidationError, WordTiming } from '@english-coach/contracts';
import { analyzeFillers } from './filler-rules.ts';
import type { FILLER_RULES_VERSION, FillerAnalysis, FillerGapMode } from './filler-rules.ts';

/** PRD AC-15：相鄰兩字間隔超過 2 秒算一次停頓。 */
export const PAUSE_THRESHOLD_MS = 2000;

export type SpeechMetrics = {
  readonly pauseCount: number;
  readonly fillerCount: number;
  readonly wordCount: number;
  readonly wpm: number;
};

/** 晚上診斷用的設定（§4.23.2）；由 supabase/functions/api/evening/filler-config.ts 提供。 */
export type FillerRulesConfig = { readonly rules: typeof FILLER_RULES_VERSION; readonly gapMode: FillerGapMode };

export type EveningSpeechMetrics = SpeechMetrics & {
  readonly fillerSpans: FillerAnalysis['fillerSpans'];
  readonly fillerCandidates: FillerAnalysis['candidates'];
  readonly fillerBasis: FillerBasis;
};

function invalid(path: string, message: string): Result<never, ValidationError> {
  return err({ kind: 'validation', issues: [{ path, message }], message });
}

// Lowercase, then strip leading/trailing characters that are not a-z or an apostrophe.
function normalize(word: string): string {
  return word.toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, '');
}

// Filler phrases are chosen by the caller; domain ships no default list.
function toPhrases(fillerPhrases: readonly string[]): string[][] {
  return fillerPhrases
    .map((p) => p.split(/\s+/).map(normalize).filter((w) => w !== ''))
    .filter((p) => p.length > 0)
    .sort((a, b) => b.length - a.length);
}

function countFillers(words: readonly string[], phrases: readonly string[][]): number {
  let count = 0;
  let i = 0;
  while (i < words.length) {
    const hit = phrases.find((p) => p.every((w, k) => words[i + k] === w));
    if (hit === undefined) {
      i += 1;
    } else {
      count += 1;
      i += hit.length;
    }
  }
  return count;
}

/**
 * 說話時長（`evening_answer.speech_duration_ms`，§4.8.2）：最後一個字的 `endMs` 減第一個字的 `startMs`（照陣列順序）；
 * 沒有字或結果為負時 0。和 §4.6 語速比的分母同一定義。
 */
export function speechDurationMs(words: readonly WordTiming[]): number {
  const first = words[0];
  const last = words[words.length - 1];
  if (first === undefined || last === undefined) return 0;
  return Math.max(0, last.endMs - first.startMs);
}

type BaseMetrics = { readonly pauseCount: number; readonly wordCount: number; readonly wpm: number };

// 兩個多載共用：驗證、停頓、字數、語速。
function baseMetrics(transcript: Transcript): Result<BaseMetrics, ValidationError> {
  if (transcript.timing === 'none') {
    return invalid('timing', 'transcript has no word timings');
  }
  if (transcript.durationMs <= 0) {
    return invalid('durationMs', 'durationMs must be greater than 0');
  }
  const { words } = transcript;
  for (let i = 0; i + 1 < words.length; i += 1) {
    const cur = words[i];
    const next = words[i + 1];
    if (cur !== undefined && next !== undefined && next.startMs < cur.startMs) {
      return invalid('words', 'words must be sorted by startMs');
    }
  }

  let pauseCount = 0;
  for (let i = 0; i + 1 < words.length; i += 1) {
    const cur = words[i];
    const next = words[i + 1];
    if (cur !== undefined && next !== undefined && next.startMs - cur.endMs > PAUSE_THRESHOLD_MS) {
      pauseCount += 1;
    }
  }

  const wordCount = words.length;
  const wpm = Math.round((wordCount / (transcript.durationMs / 60000)) * 10) / 10;
  return ok({ pauseCount, wordCount, wpm });
}

export function computeSpeechMetrics(
  transcript: Transcript,
  fillerPhrases: readonly string[],
): Result<SpeechMetrics, ValidationError>;
export function computeSpeechMetrics(
  transcript: Transcript,
  config: FillerRulesConfig,
): Result<EveningSpeechMetrics, ValidationError>;
export function computeSpeechMetrics(
  transcript: Transcript,
  second: readonly string[] | FillerRulesConfig,
): Result<SpeechMetrics | EveningSpeechMetrics, ValidationError> {
  const base = baseMetrics(transcript);
  if (!base.ok) return base;
  if ('rules' in second) {
    const analysis = analyzeFillers(transcript, second.gapMode);
    return ok({
      ...base.value,
      fillerCount: analysis.fillerSpans.length,
      fillerSpans: analysis.fillerSpans,
      fillerCandidates: analysis.candidates,
      fillerBasis: analysis.basis,
    });
  }
  const words = transcript.timing === 'words' ? transcript.words : [];
  const fillerCount = countFillers(
    words.map((w) => normalize(w.word)),
    toPhrases(second),
  );
  return ok({ ...base.value, fillerCount });
}
