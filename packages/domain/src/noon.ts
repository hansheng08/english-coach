import {
  newsWords,
  type CardId,
  type CardState,
  type NoonItem,
  type NoonMaterialItem,
  type PlanDate,
} from '@english-coach/contracts';
import { detectChunkHits } from './chunk-hit.ts';
import { mulberry32, seedFromString } from './prng.ts';
import { normalizeWords } from './words.ts';

// ARCHITECTURE §4.14.4、§4.14.2 (T-025a, T-025b). Pure functions.

export type NoonCardFields = {
  readonly state: CardState;
  readonly exampleEn: string | null;
  readonly meaningZh: string | null;
};
export type NoonCardInput = NoonCardFields & {
  readonly cardId: CardId;
  readonly chunk: string;
  /** The card's synonyms: a distractor may not equal any of them (not checked when absent). */
  readonly synonyms?: readonly string[] | undefined;
};
export type NoonMode = 'B' | 'A_choice' | 'A_recall' | 'postpone';

const BLANK = '____';

const hasText = (s: string | null | undefined): s is string => s !== null && s !== undefined && s.trim().length > 0;

/**
 * Both example and meaning missing → postpone; Reviewing with complete mode-B material → B; complete choice material → A_choice;
 * otherwise A_recall. Mastered never appears at noon (§4.3), so it is postponed.
 */
export function selectNoonMode(card: NoonCardFields, item: NoonItem | undefined): NoonMode {
  if (card.state === 'mastered') return 'postpone';
  if (!hasText(card.exampleEn) && !hasText(card.meaningZh)) return 'postpone';
  if (
    card.state === 'reviewing' &&
    item !== undefined &&
    item.context_zh !== null &&
    item.blocks !== null &&
    item.shuffled_order !== null
  ) {
    return 'B';
  }
  if (item !== undefined && item.plain_en !== null && item.cloze_en !== null && item.distractors !== null) return 'A_choice';
  return 'A_recall';
}

/** Prompt of an A_recall question (AC-08 order): plain_en → cloze_en → meaning. Never an empty string; null when nothing is left. */
export function recallPrompt(
  card: NoonCardFields,
  item: NoonItem | undefined,
): { readonly kind: 'plain' | 'cloze' | 'meaning'; readonly text: string } | null {
  if (hasText(item?.plain_en)) return { kind: 'plain', text: item.plain_en };
  if (hasText(item?.cloze_en)) return { kind: 'cloze', text: item.cloze_en };
  if (hasText(card.meaningZh)) return { kind: 'meaning', text: card.meaningZh };
  return null;
}

type RawToken = { readonly rawIndex: number; readonly token: string };

/** Same tokenization as detectChunkHits (curly quotes → "'", hyphen → space), remembering which whitespace-separated word each token came from. */
function tokensWithOrigin(rawWords: readonly string[]): readonly RawToken[] {
  return rawWords.flatMap((raw, rawIndex) =>
    normalizeWords(raw.replace(/[‘’]/g, "'").replace(/-/g, ' ')).map((token): RawToken => ({ rawIndex, token })),
  );
}

/** Replaces the first occurrence of the full hit's matched words with "____" (surrounding punctuation of the span is kept). */
function clozeOf(example: string, chunk: string): string | null {
  const hit = detectChunkHits(example, [chunk])[0];
  if (hit === undefined || hit.level !== 'full' || hit.matchedText === null) return null;
  const rawWords = example.split(/\s+/).filter((w) => w.length > 0);
  const tokens = tokensWithOrigin(rawWords);
  const wanted = hit.matchedText.split(' ');
  for (let start = 0; start + wanted.length <= tokens.length; start += 1) {
    if (!wanted.every((w, i) => tokens[start + i]?.token === w)) continue;
    const first = tokens[start]?.rawIndex;
    const last = tokens[start + wanted.length - 1]?.rawIndex;
    if (first === undefined || last === undefined) return null;
    const head = /^[^A-Za-z0-9']*/.exec(rawWords[first] ?? '')?.[0] ?? '';
    const tail = /[^A-Za-z0-9']*$/.exec(rawWords[last] ?? '')?.[0] ?? '';
    return [...rawWords.slice(0, first), `${head}${BLANK}${tail}`, ...rawWords.slice(last + 1)].join(' ');
  }
  return null;
}

/** §4.14.2 plain_en: the non function words of the chunk may not appear in the plain sentence (inflections are not checked). */
export const FUNCTION_WORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the',
  'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'from', 'about', 'into', 'over', 'under', 'up', 'down', 'out', 'off', 'as', 'than', 'through', 'between', 'after', 'before', 'against',
  'i', 'me', 'my', 'mine', 'you', 'your', 'yours', 'he', 'him', 'his', 'she', 'her', 'hers', 'it', 'its', 'we', 'us', 'our', 'ours', 'they', 'them', 'their', 'theirs',
  'this', 'that', 'these', 'those', 'one', 'ones', 'someone', 'something', 'somebody', 'anyone', 'anything',
  'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'do', 'does', 'did', 'have', 'has', 'had', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must',
  'and', 'or', 'but', 'nor', 'so', 'if', 'then', 'because', 'while', 'when', 'not', 'no',
]);

const wordsOf = (s: string): readonly string[] => normalizeWords(s.replace(/[‘’]/g, "'").replace(/-/g, ' '));
const norm = (s: string): string => s.toLowerCase().trim().replace(/\s+/g, ' ');
const HAN = /\p{Script=Han}/u;
const ASCII_LETTER = /[A-Za-z]/;

/**
 * Block order shown to the user: mulberry32(seedFromString(cardId + planDate)) Fisher–Yates (i from n-1 down to 1, j = floor(r * (i + 1))).
 * When the text sequence of the shuffled blocks equals the original sentence the seed is raised by 1 and the shuffle is redone, at most 10 attempts in total;
 * when every attempt reproduces the original (for example all blocks are the same text) the result is null.
 */
export function shuffleBlocks(blocks: readonly string[], cardId: CardId, planDate: PlanDate): number[] | null {
  const base = seedFromString(`${cardId}${planDate}`);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const next = mulberry32(base + attempt);
    const order = blocks.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      const a = order[i];
      const b = order[j];
      if (a === undefined || b === undefined) return null;
      order[i] = b;
      order[j] = a;
    }
    if (order.some((idx, pos) => blocks[idx] !== blocks[pos])) return order;
  }
  return null;
}

function plainOf(raw: string, chunk: string): string | null {
  const t = raw.trim();
  const count = newsWords(t).length;
  if (count < 5 || count > 25) return null;
  if (t.includes('/') || /[\r\n]/.test(t)) return null;
  const present = new Set(wordsOf(t));
  const content = wordsOf(chunk).filter((w) => !FUNCTION_WORDS.has(w));
  return content.some((w) => present.has(w)) ? null : t;
}

function distractorsOf(raw: readonly string[], chunk: string, synonyms: readonly string[]): string[] | null {
  if (raw.length !== 3) return null;
  const banned = new Set([norm(chunk), ...synonyms.map(norm)]);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const d of raw) {
    const t = d.trim();
    const count = newsWords(t).length;
    if (count < 1 || count > 6) return null;
    const key = norm(t);
    if (banned.has(key) || seen.has(key)) return null;
    seen.add(key);
    out.push(t);
  }
  return out;
}

function contextOf(raw: string): string | null {
  const t = raw.trim();
  const length = Array.from(t).length;
  return length >= 1 && length <= 60 && HAN.test(t) && !ASCII_LETTER.test(t) ? t : null;
}

function blocksOf(raw: readonly string[], example: string, chunk: string): string[] | null {
  if (raw.length < 3 || raw.length > 6) return null;
  const blocks = raw.map((b) => b.trim());
  if (blocks.some((b) => b === '')) return null;
  if (blocks.join(' ') !== example.trim().replace(/\s+/g, ' ')) return null;
  const wanted = wordsOf(chunk).join(' ');
  return blocks.filter((b) => wordsOf(b).join(' ') === wanted).length === 1 ? blocks : null;
}

/**
 * §4.14.2: `cloze_en` is rule based; every other material field comes from the LLM item and is checked one by one, a failing field is null.
 * Without an example sentence all example dependent fields are null. `blocks` and `shuffled_order` are both null unless the blocks pass and can be shuffled.
 */
export function buildNoonItem(card: NoonCardInput, llmItem: NoonMaterialItem | undefined, planDate: PlanDate): NoonItem {
  const example = hasText(card.exampleEn) ? card.exampleEn : null;
  const cloze = example === null ? null : clozeOf(example, card.chunk);
  const base: NoonItem = {
    card_id: card.cardId,
    plain_en: null,
    cloze_en: cloze,
    distractors: null,
    context_zh: null,
    blocks: null,
    shuffled_order: null,
  };
  if (example === null || llmItem === undefined) return base;
  const blocks = blocksOf(llmItem.blocks, example, card.chunk);
  const order = blocks === null ? null : shuffleBlocks(blocks, card.cardId, planDate);
  return {
    ...base,
    plain_en: plainOf(llmItem.plain_en, card.chunk),
    distractors: cloze === null ? null : distractorsOf(llmItem.distractors, card.chunk, card.synonyms ?? []),
    context_zh: contextOf(llmItem.context_zh),
    blocks: order === null ? null : blocks,
    shuffled_order: order,
  };
}
