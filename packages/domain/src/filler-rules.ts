import type { FillerBasis, FillerCandidatePhrase, Transcript, WordSpan } from '@english-coach/contracts';

/** PRD AC-15 (b) 3：「≥ 0.5 秒」，等於也算。和 PAUSE_THRESHOLD_MS（> 2 秒）不同，不要共用（ARCHITECTURE §4.23.2）。 */
export const SHORT_PAUSE_THRESHOLD_MS = 500;
/** 規則版本；改規則要遞增（ARCHITECTURE §4.23.4）。 */
export const FILLER_RULES_VERSION = 'filler-rules-v1';

export type FillerGapMode = 'timestamps' | 'punctuation-only';

export type FillerAnalysis = {
  readonly fillerSpans: readonly WordSpan[];
  readonly candidates: readonly { readonly phrase: FillerCandidatePhrase; readonly span: WordSpan }[];
  readonly basis: FillerBasis;
};

type Token = {
  readonly idx: number; // transcript.words 的原索引
  readonly norm: string;
  readonly startMs: number;
  readonly endMs: number;
  trail: string;
};

type Occurrence = { readonly phrase: FillerCandidatePhrase; readonly a: number; readonly b: number };

// Same rule as speech-metrics' normalize (§4.23.3 第 1 點).
function normalize(word: string): string {
  return word.toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, '');
}

// 最後一個 A-Za-z' 字元之後的所有字元；沒有字母時整個字串都是 trail。
function trailOf(word: string): string {
  return word.replace(/^[\s\S]*[A-Za-z']/, '');
}

const FILLER_REGEXES: readonly RegExp[] = [/^u(m+|h+m*)$/, /^er+m*$/, /^ah+$/, /^hm+$/];
const isFiller = (norm: string): boolean => FILLER_REGEXES.some((re) => re.test(norm));

const TWO_WORD_PHRASES: ReadonlySet<string> = new Set(['you know', 'i mean', 'kind of', 'sort of']);
const SINGLE_PHRASES: ReadonlySet<string> = new Set(['like', 'so', 'well', 'actually', 'basically', 'right', 'okay']);

// 回傳 (token 的 trail 清單) 或 null（對齊失敗）。segments 是 text 切出的段落。
function trailsFromText(text: string, tokenNorms: readonly string[]): string[] | null {
  const segs: { norm: string; trail: string }[] = [];
  for (const raw of text.split(/\s+/)) {
    if (raw === '') continue;
    const norm = normalize(raw);
    if (norm === '') {
      const last = segs[segs.length - 1];
      if (last !== undefined) last.trail += raw;
    } else {
      segs.push({ norm, trail: trailOf(raw) });
    }
  }
  if (segs.length !== tokenNorms.length) return null;
  if (segs.some((s, i) => s.norm !== tokenNorms[i])) return null;
  return segs.map((s) => s.trail);
}

function buildTokens(transcript: Transcript): Token[] {
  const tokens: Token[] = [];
  if (transcript.timing !== 'words') return tokens;
  transcript.words.forEach((w, idx) => {
    const norm = normalize(w.word);
    if (norm === '') {
      const last = tokens[tokens.length - 1];
      if (last !== undefined) last.trail += w.word;
    } else {
      tokens.push({ idx, norm, startMs: w.startMs, endMs: w.endMs, trail: trailOf(w.word) });
    }
  });
  return tokens;
}

const hasClausePunct = (trail: string): boolean => /[,.?!]/.test(trail);

/**
 * 贅詞（一定算）與候選（ARCHITECTURE §4.23.3、§4.23.4）。純函式：不丟例外、不讀時間、不用亂數。
 */
export function analyzeFillers(transcript: Transcript, gapMode: FillerGapMode): FillerAnalysis {
  const tokens = buildTokens(transcript);
  const n = tokens.length;
  const fillerSpans: WordSpan[] = tokens.filter((t) => isFiller(t.norm)).map((t) => ({ start: t.idx, end: t.idx + 1 }));
  if (n === 0) return { fillerSpans, candidates: [], basis: 'none' };

  // 標點來源（§4.23.3 第 3、5 點）
  let punctAvailable = tokens.some((t) => hasClausePunct(t.trail));
  if (!punctAvailable) {
    const trails = trailsFromText(
      transcript.text,
      tokens.map((t) => t.norm),
    );
    if (trails === null) {
      for (const t of tokens) t.trail = '';
    } else {
      punctAvailable = true;
      tokens.forEach((t, i) => {
        t.trail = trails[i] ?? '';
      });
    }
  }
  const useGaps = gapMode === 'timestamps';
  const basis: FillerBasis = punctAvailable
    ? useGaps
      ? 'punctuation_and_gaps'
      : 'punctuation_only'
    : useGaps
      ? 'gaps_only'
      : 'none';

  const at = (k: number): Token | undefined => tokens[k];
  const sentenceEnd = (k: number): boolean => {
    const t = at(k);
    if (t === undefined) return false;
    return /[.?!]$/.test(t.trail.replace(/["”’)\]]+$/, ''));
  };
  const hasComma = (k: number): boolean => at(k)?.trail.includes(',') ?? false;
  // token k 與 k+1 的間隔是否 ≥ 0.5 秒；任一端不存在回 false
  const shortGapAfter = (k: number): boolean => {
    const cur = at(k);
    const next = at(k + 1);
    if (cur === undefined || next === undefined) return false;
    return Math.max(0, next.startMs - cur.endMs) >= SHORT_PAUSE_THRESHOLD_MS;
  };
  const fillerAt = (k: number): boolean => {
    const t = at(k);
    return t !== undefined && isFiller(t.norm);
  };

  // K-1：從左到右找出現
  const occurrences: Occurrence[] = [];
  for (let p = 0; p < n; ) {
    const cur = at(p);
    const next = at(p + 1);
    if (cur === undefined) break;
    const two = next === undefined ? '' : `${cur.norm} ${next.norm}`;
    if (next !== undefined && TWO_WORD_PHRASES.has(two) && !sentenceEnd(p)) {
      occurrences.push({ phrase: two as FillerCandidatePhrase, a: p, b: p + 2 });
      p += 2;
    } else if (SINGLE_PHRASES.has(cur.norm)) {
      occurrences.push({ phrase: cur.norm as FillerCandidatePhrase, a: p, b: p + 1 });
      p += 1;
    } else {
      p += 1;
    }
  }

  const candidates: { phrase: FillerCandidatePhrase; span: WordSpan }[] = [];
  occurrences.forEach((o, j) => {
    const prev = occurrences[j - 1];
    const following = occurrences[j + 1];
    const c1 = (fillerAt(o.a - 1) && !sentenceEnd(o.a - 1)) || (fillerAt(o.b) && !sentenceEnd(o.b - 1));
    const c2 =
      (prev !== undefined && prev.b === o.a && prev.phrase === o.phrase && !sentenceEnd(o.a - 1)) ||
      (following !== undefined && following.a === o.b && following.phrase === o.phrase && !sentenceEnd(o.b - 1));
    const rightSep = hasComma(o.b - 1) || (useGaps && shortGapAfter(o.b - 1));
    const leftStart = o.a === 0 || sentenceEnd(o.a - 1);
    const leftSep = hasComma(o.a - 1) || (useGaps && shortGapAfter(o.a - 1));
    const c3 = rightSep && (leftStart || leftSep);
    if (c1 || c2 || c3) {
      const first = at(o.a);
      const last = at(o.b - 1);
      if (first !== undefined && last !== undefined) {
        candidates.push({ phrase: o.phrase, span: { start: first.idx, end: last.idx + 1 } });
      }
    }
  });

  return { fillerSpans, candidates, basis };
}
