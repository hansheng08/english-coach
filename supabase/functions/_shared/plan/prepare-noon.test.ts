import {
  err,
  ok,
  type AppError,
  type LlmProvider,
  type LlmRequest,
  type NoonFallbackReason,
  type NoonMaterialItem,
  type ProviderError,
  type Result,
} from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import { ENRICH_BATCH_PROMPT } from '../ai/enrich.ts';
import { makeTestPlanStore } from '../db/test/fakes.ts';
import { leaseAndFreeze, prepareNoon, toPlanLlmFailure, type PlanLlm, type PlanLlmStage } from './prepare-noon.ts';
import { cardId, date, dbFailed, dueCard, memStore, newCard, type MemOptions } from './test/mem-store.ts';

const MODEL = 'gemini-3.5-flash-lite' as const;

const PLAN_DATE = date('2026-11-24');
const TODAY_MS = Date.parse('2026-11-24T10:00:00+08:00');
const YESTERDAY_MS = Date.parse('2026-11-23T23:00:00+08:00');
const LEASE = '2026-11-24T05:00:00.000000+00:00';

/** The T-025a card set: due old cards, new cards, one card with nothing to ask about. */
const baseCards = () => [
  dueCard(1, '2026-11-01', { exampleEn: null, meaningZh: null }),
  ...Array.from({ length: 14 }, (_, i) => dueCard(i + 2, `2026-11-${String(i + 2).padStart(2, '0')}`)),
  dueCard(16, '2026-11-20'),
  ...Array.from({ length: 12 }, (_, i) => newCard(i + 21)),
];

function setup(cards: ReturnType<typeof baseCards>) {
  const readNewsSettings = vi.fn(() => Promise.resolve(err(dbFailed())));
  const readProviderSettings = vi.fn(() => Promise.resolve(err(dbFailed())));
  // T-025b：卡不足 25 張時會呼叫補位 rpc；這組 T-061a 測試沒有種子，所以補位回空陣列。
  const store = makeTestPlanStore({
    listCardCandidates: () => Promise.resolve(ok(cards)),
    topUpSeedCards: () => Promise.resolve(ok([])),
    readNewsSettings,
    readProviderSettings,
  });
  return { store, readNewsSettings, readProviderSettings };
}

describe('prepareNoon (T-061a: existing cards only)', () => {
  it('(AC-T61-7) (TC-11) selects, postpones and fills in like T-025a; no seeds, no frozen extras, nothing but listCardCandidates is read', async () => {
    const s = setup(baseCards());
    const list = expectOk(await prepareNoon(s, PLAN_DATE, LEASE));
    expect(list.cardIds).not.toContain(cardId(1)); // nothing to ask about → postponed
    expect(list.cardIds).toContain(cardId(16)); // the 16th old card fills in
    expect(list.cardIds).toHaveLength(25);
    expect(list.noonItems.map((n) => n.card_id)).toEqual(list.cardIds);
    expect(list.seedRemaining).toBeNull();
    expect(s.readNewsSettings).not.toHaveBeenCalled();
    expect(s.readProviderSettings).not.toHaveBeenCalled();
  });

  it('(AC-T61-7) (TC-11) the question text is always buildNoonItem(card, undefined, planDate): only the rule-made cloze_en', async () => {
    const list = expectOk(await prepareNoon(setup([newCard(1)]), PLAN_DATE, LEASE));
    expect(list.noonItems[0]).toEqual({
      card_id: cardId(1),
      plain_en: null,
      cloze_en: 'Rising costs ____ of chiplets.',
      distractors: null,
      context_zh: null,
      blocks: null,
      shuffled_order: null,
    });
  });

  it("(AC-T61-7) (TC-11) today's news new cards stay out of the new pool; the result equals the one without them", async () => {
    const baseline = expectOk(await prepareNoon(setup(baseCards()), PLAN_DATE, LEASE));
    const extras = [
      newCard(101, { sourceType: 'news', createdAtMs: TODAY_MS, priorityNew: true }),
      newCard(102, { sourceType: 'news', createdAtMs: TODAY_MS, priorityNew: true }),
    ];
    const withExtras = expectOk(await prepareNoon(setup([...baseCards(), ...extras]), PLAN_DATE, LEASE));
    expect(withExtras.cardIds).toEqual(baseline.cardIds);
    expect(withExtras.cardIds).not.toContain(cardId(101));
    expect(withExtras.cardIds).not.toContain(cardId(102));
  });

  it("(AC-T61-7) (TC-11) a due old news card made today, yesterday's news card and manual cards are kept", async () => {
    const cards = [
      dueCard(201, '2026-11-20', { sourceType: 'news', createdAtMs: TODAY_MS }),
      newCard(202, { sourceType: 'news', createdAtMs: YESTERDAY_MS, priorityNew: true }),
      newCard(203, { sourceType: 'manual', createdAtMs: TODAY_MS, priorityNew: true }),
      newCard(204, { sourceType: 'news', createdAtMs: TODAY_MS, priorityNew: true }),
    ];
    const list = expectOk(await prepareNoon(setup(cards), PLAN_DATE, LEASE));
    expect(list.cardIds).toContain(cardId(201));
    expect(list.cardIds).toContain(cardId(202));
    expect(list.cardIds).toContain(cardId(203));
    expect(list.cardIds).not.toContain(cardId(204));
  });

  it('(AC-T61-7) reading the candidate cards fails → a cards failure carrying the original error', async () => {
    const store = makeTestPlanStore({ listCardCandidates: () => Promise.resolve(err(dbFailed())) });
    const failure = expectErr(await prepareNoon({ store }, PLAN_DATE, LEASE));
    expect(failure.step).toBe('cards');
    expect(failure.error.kind).toBe('db_failed');
  });
});

/** A fake `gemini` LlmProvider that answers the enrich batch prompt and the noon material prompt separately (validated by the request's own schema, like an adapter). */
function scripted(script: { readonly enrich?: Result<unknown, ProviderError>; readonly material?: Result<unknown, ProviderError> }) {
  const requests: { readonly kind: 'enrich' | 'material'; readonly req: LlmRequest<unknown> }[] = [];
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      const kind = req.system === ENRICH_BATCH_PROMPT ? 'enrich' : 'material';
      requests.push({ kind, req });
      const reply = (kind === 'enrich' ? script.enrich : script.material) ?? ok({ items: [] });
      if (!reply.ok) return Promise.resolve(err(reply.error));
      const parsed = req.schema.safeParse(reply.value);
      return Promise.resolve(parsed.success ? ok(parsed.data) : err(perr('invalid_response')));
    },
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
  const sent = (kind: 'enrich' | 'material') => requests.filter((r) => r.kind === kind).map((r) => r.req);
  return { llm: ok({ llm, model: MODEL }) satisfies PlanLlm, sent };
}

const perr = (kind: 'timeout' | 'rate_limited' | 'invalid_response'): ProviderError =>
  kind === 'rate_limited'
    ? { kind, provider: 'gemini', capability: 'llm', message: 'fake', retryAfterSec: 30 }
    : { kind, provider: 'gemini', capability: 'llm', message: 'fake' };

const noLlm = (stage: PlanLlmStage, error: AppError): PlanLlm => err(toPlanLlmFailure(stage, error));

const sentItems = (req: LlmRequest<unknown> | undefined): { i: number; chunk: string; example_en?: string }[] => {
  const body = req?.prompt ?? '';
  const open = body.indexOf('\n') + 1;
  const close = body.lastIndexOf('\n');
  const parsed: unknown = JSON.parse(body.slice(open, close));
  return Array.isArray(parsed) ? (parsed as { i: number; chunk: string; example_en?: string }[]) : [];
};

const EXAMPLE = 'We asked the vendor to drive adoption of chiplets this quarter.';
const BLOCKS = ['We asked the vendor to', 'drive adoption', 'of chiplets', 'this quarter.'];
const material = (i: number, over: Partial<NoonMaterialItem> = {}): NoonMaterialItem => ({
  i,
  plain_en: 'The team pushed the supplier to get more people using the new chips.',
  distractors: ['move acceptance', 'run adoption', 'ride uptake'],
  context_zh: '請供應商在本季讓更多人採用這款晶片',
  blocks: BLOCKS,
  ...over,
});
const withExample = (n: number, over: Parameters<typeof newCard>[1] = {}) =>
  newCard(n, { chunk: 'drive adoption', exampleEn: EXAMPLE, meaningZh: '推動採用', ...over });

const run = (opts: MemOptions, llm?: PlanLlm) => {
  const mem = memStore(opts);
  return { mem, result: prepareNoon({ store: mem.store, llm, now: () => new Date('2026-11-24T00:00:00Z') }, PLAN_DATE, LEASE) };
};

describe('prepareNoon (T-025b: seeds)', () => {
  const seeds = (n: number, batchSplit = 15) =>
    Array.from({ length: n }, (_, i) => ({ chunk: `Seed ${String(i + 1).padStart(2, '0')}`, batch: i < batchSplit ? 1 : 2 }));

  it('(AC-T25-20) (TC-30) 3 due old and 2 new cards: topUpSeedCards gets limit 20 once and the seed cards follow the new cards in the order the function returned them', async () => {
    const cards = [dueCard(1, '2026-11-01'), dueCard(2, '2026-11-02'), dueCard(3, '2026-11-03'), newCard(11), newCard(12)];
    const { mem, result } = run({ cards, seeds: seeds(30) });
    const list = expectOk(await result);
    expect(mem.state.topUps).toEqual([20]);
    expect(list.cardIds).toHaveLength(25);
    expect(list.cardIds.slice(0, 5)).toEqual([cardId(1), cardId(2), cardId(3), cardId(11), cardId(12)]);
    expect(list.cardIds.slice(5)).toEqual(mem.state.converted.map((c) => c.candidate.cardId));
    expect(mem.state.converted.map((c) => c.chunk)).toEqual(seeds(30).slice(0, 20).map((s) => s.chunk)); // batch 1 first, then batch 2
    expect(list.noonItems.map((n) => n.card_id)).toEqual(list.cardIds);
    expect(list.seedRemaining).toBe(10);
  });

  it('(AC-T25-20) (TC-31) a database error from topUpSeedCards (including a wrong rpc shape) is a cards failure carrying the error', async () => {
    for (const error of [dbFailed(), { kind: 'db_failed' as const, message: 'top_up_seed_cards returned an unexpected shape' }]) {
      const { result } = run({ cards: [newCard(1)], overrides: { topUpSeedCards: () => Promise.resolve(err(error)) } });
      const failure = expectErr(await result);
      expect(failure.step).toBe('cards');
      expect(failure.error).toEqual(error);
    }
  });

  it('(AC-T25-20) (TC-59) a seed whose key a manual card already holds is not converted; the other seeds are, in batch then id order', async () => {
    const cards = [newCard(1, { chunk: 'take ownership' })];
    const { mem, result } = run({
      cards,
      seeds: [
        { chunk: 'Other One', batch: 1 },
        { chunk: 'Take-ownership', batch: 1 },
        { chunk: 'Other Two', batch: 2 },
      ],
    });
    const list = expectOk(await result);
    expect(mem.state.converted.map((c) => c.chunk)).toEqual(['Other One', 'Other Two']);
    expect(list.cardIds).toHaveLength(3);
    expect(list.seedRemaining).toBe(0);
  });

  it('(AC-T25-20) (TC-60) fewer seed cards than the limit is not a failure, not retried and not a failure row; the old card slots follow the gap formula', async () => {
    const due = (n: number) => dueCard(n, `2026-11-${String(n).padStart(2, '0')}`);
    const cards = [...Array.from({ length: 18 }, (_, i) => due(i + 1)), ...Array.from({ length: 5 }, (_, i) => newCard(i + 30))];
    const cases: readonly [number, number][] = [
      [3, 2],
      [0, 3],
      [5, 0],
    ];
    for (const [k, extra] of cases) {
      const returned = Array.from({ length: k }, (_, i) => withExample(500 + i, { sourceType: 'seed' }));
      const topUp = vi.fn(() => Promise.resolve(ok(returned)));
      const { result } = run({ cards, overrides: { topUpSeedCards: topUp } });
      const list = expectOk(await result);
      expect(topUp).toHaveBeenCalledTimes(1);
      expect(topUp).toHaveBeenCalledWith(5);
      expect(list.cardIds.filter((id) => returned.some((c) => c.candidate.cardId === id))).toHaveLength(k);
      expect(list.cardIds).toHaveLength(15 + 5 + k + extra);
    }
  });

  it('(AC-T25-43) (TC-65) the gap is 25 − old − new; the old extras are cut to gap − k, so the list never goes above 25', async () => {
    const due = (n: number) => dueCard(n, `2026-11-${String(n).padStart(2, '0')}`);
    const cards = [...Array.from({ length: 21 }, (_, i) => due(i + 1)), ...Array.from({ length: 4 }, (_, i) => newCard(i + 30))];
    const extraIds = Array.from({ length: 6 }, (_, i) => cardId(16 + i));
    for (const [k, takenExtras] of [
      [6, 0],
      [2, 4],
      [0, 6],
    ] as const) {
      const returned = Array.from({ length: k }, (_, i) => withExample(600 + i, { sourceType: 'seed' }));
      const topUp = vi.fn(() => Promise.resolve(ok(returned)));
      const { result } = run({ cards, overrides: { topUpSeedCards: topUp } });
      const list = expectOk(await result);
      expect(topUp).toHaveBeenCalledWith(6);
      expect(list.cardIds.filter((id) => extraIds.includes(id))).toEqual(extraIds.slice(0, takenExtras));
      expect(list.cardIds).toHaveLength(25);
    }
    const full = vi.fn(() => Promise.resolve(ok([])));
    const fullCards = [...Array.from({ length: 15 }, (_, i) => due(i + 1)), ...Array.from({ length: 10 }, (_, i) => newCard(i + 30))];
    expect(expectOk(await run({ cards: fullCards, overrides: { topUpSeedCards: full } }).result).cardIds).toHaveLength(25);
    expect(full).not.toHaveBeenCalled(); // old + new = 25 → no rpc
  });

  it('(AC-T25-27) (TC-41) seedRemaining is the count after the top up: 3 when a manual card and a converted card hold two of five seeds; a failing count is null; the plan side stays ready', async () => {
    const cards = [
      ...Array.from({ length: 15 }, (_, i) => dueCard(i + 1, `2026-11-${String(i + 1).padStart(2, '0')}`)),
      ...Array.from({ length: 8 }, (_, i) => newCard(i + 30)),
      newCard(40, { chunk: 'S two' }), // a manual card with the key of seed two
      newCard(41, { chunk: 'S three', sourceType: 'seed' }), // a card already converted from seed three
    ];
    const five = ['S one', 'S two', 'S three', 'S four', 'S five'].map((chunk) => ({ chunk, batch: 1 }));
    expect(expectOk(await run({ cards, seeds: five }).result).seedRemaining).toBe(3);
    expect(expectOk(await run({ cards, overrides: { countUnusedSeeds: () => Promise.resolve(ok(10)) } }).result).seedRemaining).toBe(10);
    expect(expectOk(await run({ cards, overrides: { countUnusedSeeds: () => Promise.resolve(err(dbFailed())) } }).result).seedRemaining).toBeNull();
  });
});

describe('prepareNoon (T-025b: enrich and the material request)', () => {
  const enrichItem = (i: number, chunk: string, over: Record<string, unknown> = {}) => ({
    i,
    example_en: `We should ${chunk} quickly before the deadline arrives.`,
    synonyms: ['first option', 'second option'],
    ...over,
  });

  it('(AC-T25-21) (TC-32) one batch enrich for the non-seed cards that miss an example or a meaning; valid items are written back (empty fields only) and the material request sees the written example', async () => {
    const cards = [
      newCard(1, { chunk: 'alpha move', exampleEn: null }),
      newCard(2, { chunk: 'beta move', meaningZh: null }),
      newCard(3, { chunk: 'gamma move', exampleEn: null }),
      withExample(4),
    ];
    const llm = scripted({
      enrich: ok({
        items: [
          enrichItem(0, 'alpha move'),
          enrichItem(1, 'beta move', { example_en: 'We should beta move quickly before the deadline arrives.', meaning_zh: '貝塔動作' }),
          enrichItem(2, 'gamma move', { example_en: 'No chunk in this sentence at all, sorry about that.' }), // fails E1
        ],
      }),
    });
    const { mem, result } = run({ cards, seeds: [{ chunk: 'seed empty example', batch: 1, exampleEn: '' }] }, llm.llm);
    const list = expectOk(await result);
    expect(llm.sent('enrich')).toHaveLength(1);
    expect(sentItems(llm.sent('enrich')[0]).map((c) => c.chunk)).toEqual(['alpha move', 'beta move', 'gamma move']); // the seed card is not sent
    expect(mem.state.enrichWrites).toHaveLength(1);
    const written = mem.state.enrichWrites[0] ?? [];
    expect(written.map((w) => w.cardId)).toEqual([cardId(1), cardId(2)]);
    expect(written[0]?.enrichment).toMatchObject({ exampleEn: 'We should alpha move quickly before the deadline arrives.', meaningZh: null, generatedBy: MODEL });
    // Only empty fields are written: card 2 has an example already.
    expect(written[1]?.enrichment).toMatchObject({ exampleEn: null, meaningZh: '貝塔動作' });
    const materialRequest = sentItems(llm.sent('material')[0]);
    expect(materialRequest.map((c) => c.example_en)).toContain('We should alpha move quickly before the deadline arrives.');
    // Card 3 still has its meaning, so it is asked in recall mode and not postponed; its question has nothing but the cloze.
    expect(list.cardIds).toContain(cardId(3));
    expect(list.noonItems[list.cardIds.indexOf(cardId(3))]).toMatchObject({ plain_en: null, distractors: null, blocks: null });
  });

  it('(AC-T25-45) (TC-72) a card that already has meaning_zh or synonyms keeps them: only the empty fields are written (M7, M8)', async () => {
    const cards = [
      newCard(1, { chunk: 'alpha move', exampleEn: null, meaningZh: '原本的意思' }),
      { ...newCard(2, { chunk: 'beta move', exampleEn: null, meaningZh: null }), synonyms: ['keep me', 'and me'] },
      newCard(3, { chunk: 'gamma move', exampleEn: null, meaningZh: null }),
    ];
    const llm = scripted({
      enrich: ok({
        items: [
          enrichItem(0, 'alpha move', { meaning_zh: '新的意思' }),
          enrichItem(1, 'beta move', { meaning_zh: '貝塔動作' }),
          enrichItem(2, 'gamma move', { meaning_zh: '伽瑪動作' }),
        ],
      }),
    });
    const { mem, result } = run({ cards }, llm.llm);
    expectOk(await result);
    const written = mem.state.enrichWrites[0] ?? [];
    expect(written.map((w) => w.cardId)).toEqual([cardId(1), cardId(2), cardId(3)]);
    expect(written[0]?.enrichment.meaningZh).toBeNull(); // the card has a meaning already
    expect(written[0]?.enrichment.synonyms).toEqual(['first option', 'second option']); // no synonyms yet → filled
    expect(written[1]?.enrichment.meaningZh).toBe('貝塔動作');
    expect(written[1]?.enrichment.synonyms).toBeNull(); // the card has synonyms already
    expect(written[2]?.enrichment.meaningZh).toBe('伽瑪動作');
    expect(written[2]?.enrichment.synonyms).toEqual(['first option', 'second option']);
  });

  it('(AC-T25-21) (TC-33) (AC-T25-25) (TC-39) an enrich error writes nothing and the plan still goes on; a card with neither field is postponed (no write at all) and the 16th old card fills in with only cloze_en', async () => {
    const due = (n: number, over: Parameters<typeof dueCard>[2] = {}) => dueCard(n, `2026-11-${String(n).padStart(2, '0')}`, over);
    const cards = [due(1, { exampleEn: null, meaningZh: null }), ...Array.from({ length: 15 }, (_, i) => due(i + 2)), ...Array.from({ length: 10 }, (_, i) => newCard(i + 30))];
    const llm = scripted({ enrich: err(perr('rate_limited')) });
    const { mem, result } = run({ cards }, llm.llm);
    const list = expectOk(await result);
    expect(mem.state.enrichWrites).toEqual([]);
    expect(mem.state.converted).toEqual([]); // the postponed card's row is never touched: nothing was written for it
    expect(list.noonItems.map((n) => n.card_id)).toEqual(list.cardIds); // one item per id, same order
    expect(list.fallbackReason).toBeNull(); // only the enrich failed: not a downgrade
    expect(list.cardIds).not.toContain(cardId(1));
    expect(list.cardIds).toContain(cardId(16)); // the 16th old card was not in the first selection
    expect(list.cardIds).toHaveLength(25);
    const filler = list.noonItems[list.cardIds.indexOf(cardId(16))];
    expect(filler).toMatchObject({ plain_en: null, distractors: null, context_zh: null, blocks: null, shuffled_order: null });
    expect(filler?.cloze_en).toBe('Rising costs ____ of chiplets.');
    expect(sentItems(llm.sent('material')[0]).map((c) => c.chunk)).toHaveLength(24); // the postponed card was never sent
  });

  it('(AC-T25-22) (TC-34) one request for all sent cards with i = 0..24; the filler card is not in it', async () => {
    const cards = Array.from({ length: 25 }, (_, i) => withExample(i + 1));
    const llm = scripted({});
    expectOk(await run({ cards }, llm.llm).result);
    expect(llm.sent('material')).toHaveLength(1);
    expect(llm.sent('material')[0]).toMatchObject({ maxOutputTokens: 16_384, timeoutMs: 30_000 });
    expect(sentItems(llm.sent('material')[0]).map((c) => c.i)).toEqual(Array.from({ length: 25 }, (_, i) => i));

    const withGap = [...Array.from({ length: 24 }, (_, i) => withExample(i + 1)), newCard(99, { exampleEn: null, meaningZh: null }), withExample(100)];
    const second = scripted({});
    const list = expectOk(await run({ cards: [...withGap, ...Array.from({ length: 5 }, (_, i) => withExample(i + 200))] }, second.llm).result);
    expect(second.sent('material')).toHaveLength(1);
    expect(list.cardIds).toHaveLength(25);
    expect(sentItems(second.sent('material')[0]).length).toBeLessThanOrEqual(25);
    expect(sentItems(second.sent('material')[0]).map((c) => c.i)).toEqual(Array.from({ length: sentItems(second.sent('material')[0]).length }, (_, i) => i));
  });

  it('(AC-T25-22) (TC-35) a timed-out or invalid material request still freezes a list: cloze_en only, reason llm_batch_failed', async () => {
    for (const error of [perr('timeout'), perr('invalid_response')]) {
      const llm = scripted({ material: err(error) });
      const list = expectOk(await run({ cards: [withExample(1), withExample(2)] }, llm.llm).result);
      expect(list.fallbackReason).toBe('llm_batch_failed');
      expect(list.noonItems).toHaveLength(2);
      for (const item of list.noonItems) {
        expect(item).toMatchObject({ plain_en: null, distractors: null, context_zh: null, blocks: null, shuffled_order: null });
        expect(item.cloze_en).toBe('We asked the vendor to ____ of chiplets this quarter.');
      }
    }
  });

  it('(AC-T25-23) (TC-36) three cards sent, replies for i 0, 0 and 5: card 0 uses the first reply, the repeat and the unknown i are dropped, cards 1 and 2 have no material', async () => {
    const llm = scripted({
      material: ok({ items: [material(0, { plain_en: 'The first reply keeps the new chips in the story today.' }), material(0, { plain_en: 'A second reply must be dropped completely.' }), material(5)] }),
    });
    const list = expectOk(await run({ cards: [withExample(1), withExample(2), withExample(3)] }, llm.llm).result);
    expect(list.noonItems[0]).toMatchObject({ plain_en: 'The first reply keeps the new chips in the story today.', shuffled_order: [1, 3, 0, 2] });
    expect(list.noonItems[1]).toMatchObject({ plain_en: null, blocks: null });
    expect(list.noonItems[2]).toMatchObject({ plain_en: null, blocks: null });
    expect(list.fallbackReason).toBeNull(); // part of the questions fell back by themselves: not a downgrade
  });

  it('(AC-T25-23) (TC-37) a distractor list holding the chunk and a context_zh with English only null those two fields; other cards are untouched', async () => {
    const llm = scripted({
      material: ok({ items: [material(0, { distractors: ['drive adoption', 'run adoption', 'ride uptake'], context_zh: '請 vendor 採用' }), material(1)] }),
    });
    const list = expectOk(await run({ cards: [withExample(1), withExample(2)] }, llm.llm).result);
    expect(list.noonItems[0]).toMatchObject({ distractors: null, context_zh: null, blocks: BLOCKS });
    expect(list.noonItems[0]?.plain_en).not.toBeNull();
    expect(list.noonItems[1]).toMatchObject({ context_zh: '請供應商在本季讓更多人採用這款晶片', distractors: ['move acceptance', 'run adoption', 'ride uptake'] });
  });
});

describe('prepareNoon (T-025b: the reason; no LLM path)', () => {
  const noConsent: ProviderError = { kind: 'paid_not_allowed', provider: 'gemini-paid', capability: 'llm', message: 'x', reason: 'no_consent' };
  const capReached: ProviderError = { ...noConsent, reason: 'monthly_cap_reached' };
  const notConfigured: ProviderError = { kind: 'not_configured', provider: 'gemini', capability: 'llm', message: 'x' };

  it('(AC-T25-38) (TC-53) six causes give the six reasons, each frozen with the plain items and no LLM call for the first five', async () => {
    const cards = [withExample(1), newCard(2, { exampleEn: null })];
    const expected: readonly [PlanLlm, NoonFallbackReason][] = [
      [noLlm('settings', dbFailed()), 'settings_read_failed'],
      [noLlm('usage', dbFailed()), 'usage_read_failed'],
      [noLlm('resolve', noConsent), 'no_consent'],
      [noLlm('resolve', capReached), 'monthly_cap_reached'],
      [noLlm('resolve', notConfigured), 'resolve_failed'],
    ];
    for (const [llm, reason] of expected) {
      const list = expectOk(await run({ cards }, llm).result);
      expect(list.fallbackReason).toBe(reason);
      expect(list.noonItems[0]).toEqual({ card_id: cardId(1), plain_en: null, cloze_en: 'We asked the vendor to ____ of chiplets this quarter.', distractors: null, context_zh: null, blocks: null, shuffled_order: null });
      expect(list.cardIds).toContain(cardId(2)); // it has a meaning, so it is asked in recall mode
    }
    const timeout = scripted({ material: err(perr('timeout')) });
    expect(expectOk(await run({ cards }, timeout.llm).result).fallbackReason).toBe('llm_batch_failed');
  });

  it('(AC-T25-36) (TC-50) with no LLM nothing is sent: no enrich, no material; the list is still frozen as ready', async () => {
    const { mem, result } = run({ cards: [newCard(1, { exampleEn: null }), withExample(2)] }, noLlm('usage', dbFailed()));
    expectOk(await result);
    expect(mem.state.enrichWrites).toEqual([]);
  });

  it('(AC-T25-39) (TC-55) enrich-only failure, a failed request with nobody to send, all postponed, partial failure and full success are all not a downgrade', async () => {
    const meaningOnly = (n: number) => newCard(n, { exampleEn: null, meaningZh: '只有中文' });
    const nothing = (n: number) => newCard(n, { exampleEn: null, meaningZh: null });
    const cases: readonly [string, readonly ReturnType<typeof newCard>[], ReturnType<typeof scripted>][] = [
      ['enrich fails only', [nothing(1), withExample(2)], scripted({ enrich: err(perr('timeout')) })],
      ['material fails but only meanings', [meaningOnly(1), meaningOnly(2)], scripted({ material: err(perr('timeout')), enrich: err(perr('timeout')) })],
      ['material fails and every card is postponed', [nothing(1), nothing(2)], scripted({ material: err(perr('timeout')), enrich: err(perr('timeout')) })],
      ['partial failure', [withExample(1), withExample(2)], scripted({ material: ok({ items: [material(0)] }) })],
      ['all good', [withExample(1)], scripted({ material: ok({ items: [material(0)] }) })],
    ];
    for (const [, cards, llm] of cases) {
      expect(expectOk(await run({ cards }, llm.llm).result).fallbackReason).toBeNull();
    }
  });

  it('(AC-T25-38) (TC-54) no llm given (the T-061a callers) means no reason; leaseAndFreeze freezes the reason together with the list in one freeze call', async () => {
    const mem = memStore({ row: { plan: { status: 'failed', planDate: PLAN_DATE, failure: { step: 'news', error: { kind: 'news_unavailable', message: 'x', retryable: true }, timeout_sec: null, failed_at: '2026-11-24T00:00:00.000Z' } }, claimedAt: '2026-11-23T00:00:00.000Z' }, cards: [withExample(1)] });
    const attempt = await leaseAndFreeze({ store: mem.store, now: () => new Date('2026-11-24T00:00:00Z'), llm: noLlm('settings', dbFailed()) }, PLAN_DATE);
    expect(attempt.kind).toBe('frozen');
    expect(mem.state.noonFreezes).toHaveLength(1);
    expect(mem.state.noonFreezes[0]?.reason).toBe('settings_read_failed');
    expect(attempt.kind === 'frozen' ? attempt.fallbackReason : 'x').toBe('settings_read_failed');
  });
});
