import { describe, expect, it } from 'vitest';
import { CardIdSchema, PlanDateSchema, type CardState, type NoonItem, type NoonMaterialItem } from '@english-coach/contracts';
import { buildNoonItem, recallPrompt, selectNoonMode, shuffleBlocks, type NoonCardFields, type NoonCardInput } from './noon.ts';

const CARD_ID = CardIdSchema.parse('11111111-1111-4111-8111-111111111111');
const PLAN_DATE = PlanDateSchema.parse('2026-11-28');

const item = (over: Partial<NoonItem> = {}): NoonItem => ({
  card_id: CARD_ID,
  plain_en: null,
  cloze_en: null,
  distractors: null,
  context_zh: null,
  blocks: null,
  shuffled_order: null,
  ...over,
});
const full = item({
  plain_en: 'plain',
  cloze_en: 'a ____ b',
  distractors: ['x', 'y', 'z'],
  context_zh: '情境',
  blocks: ['a', 'b', 'c'],
  shuffled_order: [2, 0, 1],
});
const noB = item({ plain_en: 'plain', cloze_en: 'a ____ b', distractors: ['x', 'y', 'z'] });
const noChoice = item({ context_zh: '情境', blocks: ['a', 'b', 'c'], shuffled_order: [2, 0, 1] });

const card = (state: CardState, over: Partial<NoonCardFields> = {}): NoonCardFields => ({
  state,
  exampleEn: 'We drive adoption.',
  meaningZh: '推動採用',
  ...over,
});

describe('selectNoonMode (ARCHITECTURE §4.14.4)', () => {
  it('(AC-T25-2) (TC-2) Reviewing with complete mode-B material gives B', () => {
    expect(selectNoonMode(card('reviewing'), full)).toBe('B');
  });

  it('(AC-T25-2) (TC-2) Reviewing without mode-B material falls back to A_choice, then A_recall', () => {
    expect(selectNoonMode(card('reviewing'), noB)).toBe('A_choice');
    expect(selectNoonMode(card('reviewing'), item({ plain_en: 'plain' }))).toBe('A_recall');
    expect(selectNoonMode(card('reviewing'), undefined)).toBe('A_recall');
  });

  it('(AC-T25-2) (TC-2) Collected and Learning never get B', () => {
    expect(selectNoonMode(card('collected'), full)).toBe('A_choice');
    expect(selectNoonMode(card('learning'), noChoice)).toBe('A_recall');
    expect(selectNoonMode(card('reviewing'), noChoice)).toBe('B');
  });

  it('(AC-T25-2) (TC-2) no example and no meaning postpones; so does Mastered', () => {
    expect(selectNoonMode(card('collected', { exampleEn: null, meaningZh: null }), full)).toBe('postpone');
    expect(selectNoonMode(card('reviewing', { exampleEn: null, meaningZh: null }), undefined)).toBe('postpone');
    expect(selectNoonMode(card('mastered'), full)).toBe('postpone');
  });

  it('(AC-T25-2) (TC-2) one of example or meaning is enough', () => {
    expect(selectNoonMode(card('learning', { exampleEn: null }), undefined)).toBe('A_recall');
    expect(selectNoonMode(card('learning', { meaningZh: null }), undefined)).toBe('A_recall');
  });
});

describe('recallPrompt', () => {
  it('(AC-T25-2) (TC-3) follows plain → cloze → meaning', () => {
    expect(recallPrompt(card('learning'), item({ plain_en: 'p', cloze_en: 'c ____' }))).toEqual({ kind: 'plain', text: 'p' });
    expect(recallPrompt(card('learning'), item({ cloze_en: 'c ____' }))).toEqual({ kind: 'cloze', text: 'c ____' });
    expect(recallPrompt(card('learning'), item())).toEqual({ kind: 'meaning', text: '推動採用' });
    expect(recallPrompt(card('learning'), undefined)).toEqual({ kind: 'meaning', text: '推動採用' });
  });

  it('(AC-T25-2) (TC-3) returns null when nothing is available and never an empty string', () => {
    expect(recallPrompt(card('learning', { meaningZh: null }), undefined)).toBeNull();
    expect(recallPrompt(card('learning', { meaningZh: '' }), item({ plain_en: '', cloze_en: '  ' }))).toBeNull();
  });
});

describe('buildNoonItem (T-025a: no LLM material)', () => {
  const input = (exampleEn: string | null, chunk = 'drive adoption') => ({
    cardId: CARD_ID,
    chunk,
    state: 'learning' as const,
    exampleEn,
    meaningZh: null,
  });

  it('(AC-T25-2) (TC-4) replaces the first occurrence of an inflected chunk with ____', () => {
    const r = buildNoonItem(input('Rising costs drove adoption of chiplets.'), undefined, PLAN_DATE);
    expect(r.cloze_en).toBe('Rising costs ____ of chiplets.');
    expect(r.card_id).toBe(CARD_ID);
  });

  it('(AC-T25-2) (TC-4) keeps punctuation around the blank', () => {
    const r = buildNoonItem(input('We hope to get buy-in, soon.', 'get buy-in'), undefined, PLAN_DATE);
    expect(r.cloze_en).toBe('We hope to ____, soon.');
  });

  it('(AC-T25-2) (TC-4) is null when the example lacks the chunk or there is no example; other fields are null', () => {
    const none = buildNoonItem(input('Nothing relevant here.'), undefined, PLAN_DATE);
    expect(none.cloze_en).toBeNull();
    const missing = buildNoonItem(input(null), undefined, PLAN_DATE);
    expect(missing).toEqual({
      card_id: CARD_ID,
      plain_en: null,
      cloze_en: null,
      distractors: null,
      context_zh: null,
      blocks: null,
      shuffled_order: null,
    });
  });
});

describe('shuffleBlocks (ARCHITECTURE §4.14.4)', () => {
  const BLOCKS = ['We asked the vendor to', 'drive adoption', 'of chiplets', 'this quarter.'];

  it('(AC-T25-24) (TC-38) fixed input gives a fixed order (mulberry32(seedFromString(cardId + planDate)) Fisher–Yates, values computed from the §4.10/§4.14.4 algorithm)', () => {
    expect(shuffleBlocks(BLOCKS, CARD_ID, PLAN_DATE)).toEqual([3, 2, 1, 0]);
    expect(shuffleBlocks(BLOCKS, CARD_ID, PlanDateSchema.parse('2026-11-29'))).toEqual([1, 0, 3, 2]);
    expect(shuffleBlocks(BLOCKS, CARD_ID, PLAN_DATE)).toEqual(shuffleBlocks(BLOCKS, CARD_ID, PLAN_DATE));
  });

  it('(AC-T25-24) (TC-38) all blocks the same text gives null; the text sequence never equals the original even with repeated blocks', () => {
    expect(shuffleBlocks(['the', 'the', 'the'], CARD_ID, PLAN_DATE)).toBeNull();
    expect(shuffleBlocks(['the', 'the'], CARD_ID, PLAN_DATE)).toBeNull();
    const repeated = ['a', 'b', 'a'];
    const order = shuffleBlocks(repeated, CARD_ID, PLAN_DATE);
    expect(order).toEqual([1, 2, 0]);
    expect(order?.map((i) => repeated[i])).not.toEqual(repeated);
    expect([...(order ?? [])].sort()).toEqual([0, 1, 2]);
  });
});

describe('buildNoonItem with an LLM item (ARCHITECTURE §4.14.2)', () => {
  const EXAMPLE = 'We asked the vendor to drive adoption of chiplets this quarter.';
  const card = (over: Partial<NoonCardInput> = {}): NoonCardInput => ({
    cardId: CARD_ID,
    chunk: 'drive adoption',
    state: 'reviewing',
    exampleEn: EXAMPLE,
    meaningZh: '推動採用',
    synonyms: ['boost uptake'],
    ...over,
  });
  const good: NoonMaterialItem = {
    i: 0,
    plain_en: 'The team pushed the supplier to get more people using the new chips.',
    distractors: ['move acceptance', 'run adoption', 'ride uptake'],
    context_zh: '請供應商在本季讓更多人採用這款晶片',
    blocks: ['We asked the vendor to', 'drive adoption', 'of chiplets', 'this quarter.'],
  };

  it('(AC-T25-24) (TC-38) a good item fills every field and writes the shuffleBlocks order into shuffled_order', () => {
    const r = buildNoonItem(card(), good, PLAN_DATE);
    expect(r).toEqual({
      card_id: CARD_ID,
      plain_en: good.plain_en,
      cloze_en: 'We asked the vendor to ____ of chiplets this quarter.',
      distractors: good.distractors,
      context_zh: good.context_zh,
      blocks: good.blocks,
      shuffled_order: [3, 2, 1, 0],
    });
  });

  it('(AC-T25-23) (TC-37) a failing field is null and the other fields stay: distractors holding a synonym, context_zh with English letters', () => {
    const r = buildNoonItem(card(), { ...good, distractors: ['boost uptake', 'run adoption', 'ride uptake'], context_zh: '請 vendor 在本季採用' }, PLAN_DATE);
    expect(r.distractors).toBeNull();
    expect(r.context_zh).toBeNull();
    expect(r.plain_en).toBe(good.plain_en);
    expect(r.blocks).toEqual(good.blocks);
    expect(r.shuffled_order).toEqual([3, 2, 1, 0]);
  });

  it('(AC-T25-23) (TC-37) plain_en with a content word of the chunk, a slash, or a wrong word count is null', () => {
    for (const plain of ['We asked them to drive up the use of the chips this quarter.', 'The team pushed the supplier / to get more people using chips.', 'Too short here.']) {
      expect(buildNoonItem(card(), { ...good, plain_en: plain }, PLAN_DATE).plain_en).toBeNull();
    }
  });

  it('(AC-T25-24) (TC-38) blocks that do not rebuild the example, or give the chunk twice or not as one block, make blocks and shuffled_order null together', () => {
    const bad: readonly (readonly string[])[] = [
      ['We asked', 'the vendor to drive', 'adoption of chiplets', 'this quarter.'], // the chunk is split over two blocks
      ['We asked the vendor to', 'drive adoption', 'of chiplets'], // the sentence is not rebuilt
      ['We asked', 'the vendor to', 'drive adoption'], // not rebuilt (too short)
      ['a', 'b'], // fewer than 3 blocks
    ];
    for (const blocks of bad) {
      const r = buildNoonItem(card(), { ...good, blocks: [...blocks] }, PLAN_DATE);
      expect(r.blocks).toBeNull();
      expect(r.shuffled_order).toBeNull();
    }
  });

  it('(AC-T25-24) (TC-38) blocks that cannot be shuffled into a different text give null blocks and null shuffled_order', () => {
    const same = buildNoonItem(card({ chunk: 'the', exampleEn: 'the the the' }), { ...good, blocks: ['the', 'the', 'the'] }, PLAN_DATE);
    expect(same.blocks).toBeNull();
    expect(same.shuffled_order).toBeNull();
  });

  it('(AC-T25-23) (TC-37) a card without an example gets null in every LLM-dependent field; no llm item gives the T-025a shape', () => {
    const none = buildNoonItem(card({ exampleEn: null }), good, PLAN_DATE);
    expect(none).toEqual({ card_id: CARD_ID, plain_en: null, cloze_en: null, distractors: null, context_zh: null, blocks: null, shuffled_order: null });
    const plain = buildNoonItem(card(), undefined, PLAN_DATE);
    expect(plain).toMatchObject({ plain_en: null, distractors: null, context_zh: null, blocks: null, shuffled_order: null });
    expect(plain.cloze_en).toBe('We asked the vendor to ____ of chiplets this quarter.');
  });

  it('(AC-T25-45) (TC-68) plain_en: 4 and 26 words, a newline, and function-word-only chunk overlap (M34–M37)', () => {
    const plainOf = (plain: string, chunk = 'drive adoption'): string | null =>
      buildNoonItem(card({ chunk }), { ...good, plain_en: plain }, PLAN_DATE).plain_en;
    const words = (n: number): string => Array.from({ length: n }, (_, i) => `w${String.fromCharCode(97 + i)}`).join(' ');
    expect(plainOf(words(4))).toBeNull();
    expect(plainOf(words(5))).toBe(words(5));
    expect(plainOf(words(25))).toBe(words(25));
    expect(plainOf(words(26))).toBeNull();
    expect(plainOf('one two three\nfour five six')).toBeNull();
    // chunk holding a function word: only content words are forbidden in plain_en
    expect(plainOf('We went up the hill to see them there', 'drive up adoption')).toBe('We went up the hill to see them there');
    expect(plainOf('We went up the hill to see adoption there', 'drive up adoption')).toBeNull();
  });

  it('(AC-T25-45) (TC-69) context_zh: empty, 61 chars, no Han character (M38–M40)', () => {
    const ctx = (c: string): string | null => buildNoonItem(card(), { ...good, context_zh: c }, PLAN_DATE).context_zh;
    expect(ctx('')).toBeNull();
    expect(ctx('   ')).toBeNull();
    expect(ctx('採')).toBe('採');
    expect(ctx('採'.repeat(60))).toBe('採'.repeat(60));
    expect(ctx('採'.repeat(61))).toBeNull();
    expect(ctx('12345')).toBeNull();
    expect(ctx('！！！')).toBeNull();
  });

  it('(AC-T25-45) (TC-70) distractors: exactly 3, and an empty one fails (M41, M42)', () => {
    const d = (list: string[]): string[] | null => buildNoonItem(card(), { ...good, distractors: list }, PLAN_DATE).distractors;
    expect(d(['a b', 'c d', 'e f'])).toEqual(['a b', 'c d', 'e f']);
    expect(d(['a b', 'c d', 'e f', 'g h'])).toBeNull();
    expect(d(['', 'c d', 'e f'])).toBeNull();
  });

  it('(AC-T25-45) (TC-70) blocks: 2 or 7 fail, 3 and 6 pass, the chunk twice as a block fails (M44, M45, M47)', () => {
    const b = (example: string, blocks: string[], chunk = 'drive adoption'): readonly string[] | null =>
      buildNoonItem(card({ exampleEn: example, chunk }), { ...good, blocks }, PLAN_DATE).blocks;
    const six = ['We', 'asked', 'the', 'vendor', 'to', 'drive adoption'];
    expect(b('We asked the vendor to drive adoption', six)).toEqual(six);
    const seven = ['We', 'asked', 'the', 'vendor', 'to', 'drive adoption', 'now'];
    expect(b('We asked the vendor to drive adoption now', seven)).toBeNull();
    const three = ['We', 'drive adoption', 'now'];
    expect(b('We drive adoption now', three)).toEqual(three);
    expect(b('We drive adoption', ['We', 'drive adoption'])).toBeNull();
    expect(b('drive adoption and drive adoption now', ['drive adoption', 'and', 'drive adoption', 'now'])).toBeNull();
  });

  it('(AC-T25-23) (TC-37) distractors need a cloze sentence, exactly three, and no repeat or chunk', () => {
    expect(buildNoonItem(card({ exampleEn: 'We asked the vendor about chiplets this quarter please.' }), good, PLAN_DATE).distractors).toBeNull();
    expect(buildNoonItem(card(), { ...good, distractors: ['a b', 'c d'] }, PLAN_DATE).distractors).toBeNull();
    expect(buildNoonItem(card(), { ...good, distractors: ['a b', 'A  B', 'c d'] }, PLAN_DATE).distractors).toBeNull();
    expect(buildNoonItem(card(), { ...good, distractors: ['Drive adoption', 'c d', 'e f'] }, PLAN_DATE).distractors).toBeNull();
    expect(buildNoonItem(card(), { ...good, distractors: ['one two three four five six seven', 'c d', 'e f'] }, PLAN_DATE).distractors).toBeNull();
  });
});
