import { err, ok } from '@english-coach/contracts';
import type { PronunciationResult, Result, ValidationError } from '@english-coach/contracts';
import { normalizeWords } from './words.ts';

export const SHADOW_MIN_ACCURACY = 0.8;
export const SHADOW_MIN_SPEED_RATIO = 0.7;

export type ShadowScore = { readonly accuracy: number; readonly speedRatio: number; readonly unlocked: boolean };

function validationError(path: string, message: string): ValidationError {
  return { kind: 'validation', issues: [{ path, message }], message };
}

type Step = 'diag' | 'up' | 'left' | 'start';
type Cell = { readonly cost: number; readonly matches: number; readonly step: Step };

function better(a: Cell, b: Cell): Cell {
  if (a.cost !== b.cost) return a.cost < b.cost ? a : b;
  return a.matches >= b.matches ? a : b;
}

type AlignOp = 'match' | 'missed' | 'extra' | 'substitute';

/**
 * Word-level Levenshtein alignment (ties: most matches, then diagonal, then reference-skip, then recognized-skip).
 * Returns the operations in order; the single source for both scoring and diffing.
 */
function align(reference: readonly string[], recognized: readonly string[]): readonly AlignOp[] {
  const table: Cell[][] = [];
  const first: Cell[] = [{ cost: 0, matches: 0, step: 'start' }];
  for (let j = 1; j <= recognized.length; j++) first.push({ cost: j, matches: 0, step: 'left' });
  table.push(first);
  for (let i = 1; i <= reference.length; i++) {
    const prev = table[i - 1] ?? [];
    const row: Cell[] = [{ cost: i, matches: 0, step: 'up' }];
    for (let j = 1; j <= recognized.length; j++) {
      const diag = prev[j - 1] ?? { cost: 0, matches: 0, step: 'start' };
      const up = prev[j] ?? { cost: 0, matches: 0, step: 'start' };
      const left = row[j - 1] ?? { cost: 0, matches: 0, step: 'start' };
      const same = reference[i - 1] === recognized[j - 1];
      const viaDiag: Cell = same
        ? { cost: diag.cost, matches: diag.matches + 1, step: 'diag' }
        : { cost: diag.cost + 1, matches: diag.matches, step: 'diag' };
      const viaUp: Cell = { cost: up.cost + 1, matches: up.matches, step: 'up' };
      const viaLeft: Cell = { cost: left.cost + 1, matches: left.matches, step: 'left' };
      row.push(better(viaDiag, better(viaUp, viaLeft)));
    }
    table.push(row);
  }
  const ops: AlignOp[] = [];
  let i = reference.length;
  let j = recognized.length;
  while (i > 0 || j > 0) {
    const step = table[i]?.[j]?.step ?? 'start';
    if (step === 'diag') {
      ops.push(reference[i - 1] === recognized[j - 1] ? 'match' : 'substitute');
      i -= 1;
      j -= 1;
    } else if (step === 'up') {
      ops.push('missed');
      i -= 1;
    } else if (step === 'left') {
      ops.push('extra');
      j -= 1;
    } else {
      break;
    }
  }
  return ops.reverse();
}

function alignedMatches(reference: readonly string[], recognized: readonly string[]): number {
  return align(reference, recognized).filter((op) => op === 'match').length;
}

export type WordDiffKind = 'match' | 'missed' | 'extra';
export type WordDiff = { readonly text: string; readonly kind: WordDiffKind };

type Token = { readonly text: string; readonly word: string };

function tokens(text: string): readonly Token[] {
  const out: Token[] = [];
  for (const raw of text.split(/\s+/)) {
    const word = normalizeWords(raw)[0];
    if (word !== undefined) out.push({ text: raw, word });
  }
  return out;
}

/** Word-by-word comparison on the same alignment as scoreShadowAttempt. A substituted pair becomes missed (original word) then extra (heard word). */
export function diffWords(original: string, recognized: string): readonly WordDiff[] {
  const ref = tokens(original);
  const heard = tokens(recognized);
  const ops = align(
    ref.map((t) => t.word),
    heard.map((t) => t.word),
  );
  const out: WordDiff[] = [];
  let i = 0;
  let j = 0;
  for (const op of ops) {
    if (op === 'match') {
      out.push({ text: ref[i]?.text ?? '', kind: 'match' });
      i += 1;
      j += 1;
    } else if (op === 'substitute') {
      out.push({ text: ref[i]?.text ?? '', kind: 'missed' });
      out.push({ text: heard[j]?.text ?? '', kind: 'extra' });
      i += 1;
      j += 1;
    } else if (op === 'missed') {
      out.push({ text: ref[i]?.text ?? '', kind: 'missed' });
      i += 1;
    } else {
      out.push({ text: heard[j]?.text ?? '', kind: 'extra' });
      j += 1;
    }
  }
  return out;
}

export function canUnlock(accuracy: number, speedRatio: number): boolean {
  return accuracy >= SHADOW_MIN_ACCURACY && speedRatio >= SHADOW_MIN_SPEED_RATIO;
}

export function scoreShadowAttempt(
  referenceText: string,
  referenceDurationMs: number,
  result: Pick<PronunciationResult, 'recognizedText' | 'words'>,
): Result<ShadowScore, ValidationError> {
  const reference = normalizeWords(referenceText);
  if (reference.length === 0) return err(validationError('referenceText', 'referenceText has no words'));
  if (!(referenceDurationMs > 0)) {
    return err(validationError('referenceDurationMs', 'referenceDurationMs must be greater than 0'));
  }
  const accuracy = alignedMatches(reference, normalizeWords(result.recognizedText)) / reference.length;
  const first = result.words[0];
  const last = result.words[result.words.length - 1];
  let speedRatio = 0;
  if (first !== undefined && last !== undefined) {
    const spokenMs = last.endMs - first.startMs;
    if (spokenMs > 0) speedRatio = referenceDurationMs / spokenMs;
  }
  return ok({ accuracy, speedRatio, unlocked: canUnlock(accuracy, speedRatio) });
}

export function maskWords(sentence: string): readonly { readonly text: string; readonly masked: boolean }[] {
  const tokens: { readonly text: string; readonly masked: boolean }[] = [];
  let wordIndex = 0;
  for (const token of sentence.split(/\s+/)) {
    if (token === '') continue;
    if (normalizeWords(token).length === 0) {
      tokens.push({ text: token, masked: false });
      continue;
    }
    tokens.push({ text: token, masked: wordIndex % 2 === 1 });
    wordIndex += 1;
  }
  return tokens;
}
