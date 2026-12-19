import {
  AnswerIdSchema,
  ApiErrorBodySchema,
  DiagnoseResponseSchema,
  EveningUpgradeResponseSchema,
  err,
  ok,
  PlanDateSchema,
  QuestionIdSchema,
  UserIdSchema,
  type AppError,
} from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../../_shared/db/auth.ts';
import type { CardDb } from '../../_shared/db/cards.ts';
import type { AnswerRow, EveningStore } from '../../_shared/db/evening-store.ts';
import { makeMemCardStore, makeTestCardDb, type MemCardStore } from '../../_shared/db/test/fakes.ts';
import { createRouter, ROUTES } from '../router.ts';
import { makeTestEveningStore, makeTestRouteDeps, makeTestRouterDeps } from '../test/route-deps.ts';
import { toDiagnoseResponse } from '../../_shared/evening/steps.ts';

const SUB = '00000000-0000-4000-8000-0000000000aa';
const GOOD: TokenClaims = { role: 'authenticated', sub: SUB, is_anonymous: false };
const ID = AnswerIdSchema.parse('55555555-5555-4555-8555-555555555555');
const QUESTION = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');
const USER = UserIdSchema.parse(SUB);
const bearer = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };

const UPGRADES = [
  { chunk: 'take ownership of', meaning_zh: '負責', example_en: 'She will take ownership of the launch plan.', senior_index: 0 },
  { chunk: 'follow up with', meaning_zh: '追蹤', example_en: 'I will follow up with the vendor on Monday.', senior_index: 0 },
  { chunk: 'on the back burner', meaning_zh: '擱置', example_en: 'We put that idea on the back burner for now.', senior_index: 1 },
];

const STORED_DIAGNOSIS = {
  marks: [],
  senior: [{ text: 'I will take ownership of it.', source: null }],
  stats: {
    pause_count: 1,
    filler_count: 0,
    wpm: 100,
    filler_candidates: { rules: 'filler-rules-v1', basis: 'none', count: 0, items: [] },
  },
};

function row(over: Partial<AnswerRow> = {}): AnswerRow {
  return {
    id: ID,
    questionId: QUESTION,
    kind: 'first',
    status: 'diagnosed',
    transcript: 'I will take it',
    wordTimings: [{ word: 'I', startMs: 0, endMs: 100, confidence: null }],
    speechDurationMs: 1000,
    sttProvider: 'groq',
    diagnosis: STORED_DIAGNOSIS,
    upgradeChunks: UPGRADES,
    llmModel: 'gemini-3.5-flash-lite',
    ...over,
  };
}

type Opts = {
  readonly row?: AnswerRow | null;
  readonly cardStore?: MemCardStore;
  readonly cardDb?: Partial<CardDb>;
  readonly writeError?: AppError;
};

function setup(opts: Opts = {}) {
  const state: { row: AnswerRow | null } = { row: opts.row === undefined ? row() : opts.row };
  const writes: (readonly number[])[] = [];
  const order: string[] = [];
  const cardStore = opts.cardStore ?? makeMemCardStore();
  const store: EveningStore = makeTestEveningStore({
    readAnswer: () => Promise.resolve(ok(state.row === null ? null : { ...state.row })),
    writeSelectedUpgradeIndexes: (_id, indexes) => {
      order.push('write');
      if (opts.writeError !== undefined) return Promise.resolve(err(opts.writeError));
      if (state.row === null || state.row.kind !== 'first' || state.row.status !== 'diagnosed') return Promise.resolve(ok(false));
      writes.push([...indexes]);
      const base = typeof state.row.diagnosis === 'object' && state.row.diagnosis !== null ? state.row.diagnosis : {};
      state.row = { ...state.row, diagnosis: { ...base, selected_upgrade_indexes: [...indexes] } };
      return Promise.resolve(ok(true));
    },
  });
  const base = makeTestCardDb(undefined, { userId: USER, store: cardStore });
  const createCard = vi.fn<CardDb['createCard']>((req, priorityNew) => {
    order.push('card');
    return base.createCard(req, priorityNew);
  });
  const cardDb: CardDb = { ...base, createCard, ...opts.cardDb };
  const verify = vi.fn(() => Promise.resolve(ok(GOOD)));
  const handle = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: verify }),
      routeDeps: ok(makeTestRouteDeps({ eveningStore: () => store, cardDb: () => cardDb })),
    }),
  );
  const post = (body: unknown, headers: Record<string, string> = bearer) =>
    handle(
      new Request('https://example.test/functions/v1/api/evening/upgrade', {
        method: 'POST',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );
  return { state, post, writes, order, createCard, cardStore };
}

const errorOf = async (res: Response) => ApiErrorBodySchema.parse(await res.json()).error;

describe('POST /evening/upgrade request validation (AC-T40-1)', () => {
  it('(AC-T40-1) (TC-1) is registered in ROUTES and no login is 401 without writing or creating cards', async () => {
    expect(Object.keys(ROUTES)).toContain('POST /evening/upgrade');
    const h = setup();
    const res = await h.post({ answerId: ID, chunkIndexes: [0] }, { 'Content-Type': 'application/json' });
    expect(res.status).toBe(401);
    expect(h.order).toEqual([]);
  });

  it('(AC-T40-1) (TC-1) non-JSON, missing, extra, non-uuid and non-integer bodies are 400 validation with no write', async () => {
    const h = setup();
    for (const body of [
      'not json',
      { answerId: ID },
      { answerId: ID, chunkIndexes: [0], extra: true },
      { answerId: 'nope', chunkIndexes: [0] },
      { answerId: ID, chunkIndexes: [1.5] },
      { answerId: ID, chunkIndexes: ['1'] },
    ]) {
      const res = await h.post(body);
      expect(res.status).toBe(400);
      expect((await errorOf(res)).kind).toBe('validation');
    }
    expect(h.order).toEqual([]);
  });
});

describe('POST /evening/upgrade row and index checks (AC-T40-2)', () => {
  it('(AC-T40-2) (TC-2) a missing row, someone else\'s row, a no_script row and a transcribed first answer are 404 answer not_found', async () => {
    for (const r of [null, row({ kind: 'no_script' }), row({ status: 'transcribed' }), row({ status: 'failed' })]) {
      const h = setup({ row: r });
      const res = await h.post({ answerId: ID, chunkIndexes: [0] });
      expect(res.status).toBe(404);
      const e = await errorOf(res);
      expect(e.kind).toBe('not_found');
      expect(h.order).toEqual([]);
    }
  });

  it('(AC-T40-2) (TC-2) repeated and out-of-range indexes are 400 validation with no write and no card', async () => {
    for (const chunkIndexes of [[0, 0], [3], [-1], [1, 5]]) {
      const h = setup();
      const res = await h.post({ answerId: ID, chunkIndexes });
      expect(res.status).toBe(400);
      expect((await errorOf(res)).kind).toBe('validation');
      expect(h.order).toEqual([]);
    }
  });
});

describe('POST /evening/upgrade writing the selection (AC-T40-3)', () => {
  it('(AC-T40-3) (TC-3) stores the sorted indexes before any card, items follow ascending index, and the response has no selection key', async () => {
    const h = setup();
    const res = await h.post({ answerId: ID, chunkIndexes: [2, 0] });
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = EveningUpgradeResponseSchema.parse(JSON.parse(text));
    expect(text).not.toContain('selected_upgrade_indexes');
    expect(body.items.map((i) => i.index)).toEqual([0, 2]);
    expect(body.items.map((i) => i.card.chunk)).toEqual(['take ownership of', 'on the back burner']);
    expect(h.writes).toEqual([[0, 2]]);
    expect(h.order).toEqual(['write', 'card', 'card']);
    expect(h.state.row?.diagnosis).toEqual({ ...STORED_DIAGNOSIS, selected_upgrade_indexes: [0, 2] });
  });

  it('(AC-T40-3) (TC-3) an empty array is written as [] with items []; a later request replaces the earlier value', async () => {
    const h = setup();
    const empty = await h.post({ answerId: ID, chunkIndexes: [] });
    expect(empty.status).toBe(200);
    expect(EveningUpgradeResponseSchema.parse(await empty.json()).items).toEqual([]);
    expect(h.writes).toEqual([[]]);
    expect(h.createCard).not.toHaveBeenCalled();

    await h.post({ answerId: ID, chunkIndexes: [0, 2] });
    await h.post({ answerId: ID, chunkIndexes: [1] });
    expect(h.writes).toEqual([[], [0, 2], [1]]);
    expect(h.state.row?.diagnosis).toEqual({ ...STORED_DIAGNOSIS, selected_upgrade_indexes: [1] });
  });
});

describe('POST /evening/upgrade card cases (AC-T40-4)', () => {
  it('(AC-T40-4) (TC-4) passes priorityNew = true and sourceType evening with only chunk, meaning and example', async () => {
    const h = setup();
    await h.post({ answerId: ID, chunkIndexes: [1] });
    expect(h.createCard).toHaveBeenCalledTimes(1);
    expect(h.createCard).toHaveBeenCalledWith(
      { chunk: 'follow up with', meaningZh: '追蹤', exampleEn: 'I will follow up with the vendor on Monday.', sourceType: 'evening' },
      true,
    );
  });

  it('(AC-T40-4) (TC-4) new, already-collected new card, and already-learning card follow the three cases', async () => {
    const cardStore = makeMemCardStore();
    const seed = makeTestCardDb(undefined, { userId: USER, store: cardStore });
    // 已收藏仍是新卡（priorityNew false）與已收藏且 Learning。
    await seed.createCard({ chunk: 'follow up with', sourceType: 'manual' }, false);
    await seed.createCard({ chunk: 'on the back burner', sourceType: 'manual' }, false);
    const learning = cardStore.rows.find((r) => r.card.chunk === 'on the back burner');
    if (learning === undefined) throw new Error('seed missing');
    learning.card = { ...learning.card, schedule: { state: 'learning', correctCount: 1, intervalStep: 0, dueDate: PlanDateSchema.parse('2026-12-20') } };
    const before = learning.card;

    const h = setup({ cardStore });
    const res = await h.post({ answerId: ID, chunkIndexes: [0, 1, 2] });
    expect(res.status).toBe(200);
    const items = EveningUpgradeResponseSchema.parse(await res.json()).items;
    expect(items.map((i) => i.alreadyCollected)).toEqual([false, true, true]);
    expect(items[0]?.card.priorityNew).toBe(true);
    expect(items[1]?.card.priorityNew).toBe(true);
    expect(items[1]?.card.meaningZh).toBeNull();
    expect(items[2]?.card).toEqual(before);
    expect(h.createCard.mock.calls.every(([, priorityNew]) => priorityNew)).toBe(true);
  });
});

describe('POST /evening/upgrade failure after writing (AC-T40-5)', () => {
  it('(AC-T40-5) (TC-5) a card failure on the second chunk returns db_failed, keeps the index written, and a resend writes it again', async () => {
    let calls = 0;
    const h = setup({
      cardDb: {
        createCard: (req, priorityNew) => {
          calls += 1;
          if (calls === 2) return Promise.resolve(err({ kind: 'db_failed', message: 'create_card failed' }));
          return makeTestCardDb(undefined, { userId: USER }).createCard(req, priorityNew);
        },
      },
    });
    const res = await h.post({ answerId: ID, chunkIndexes: [0, 1] });
    expect(res.status).toBe(500);
    expect((await errorOf(res)).kind).toBe('db_failed');
    expect(h.writes).toEqual([[0, 1]]);
    expect(h.state.row?.diagnosis).toEqual({ ...STORED_DIAGNOSIS, selected_upgrade_indexes: [0, 1] });
    await h.post({ answerId: ID, chunkIndexes: [0, 1] });
    expect(h.writes).toEqual([[0, 1], [0, 1]]);
  });

  it('(AC-T40-5) (TC-5) a write error returns that error and creates no card', async () => {
    const h = setup({ writeError: { kind: 'db_failed', message: 'update evening_answer failed' } });
    const res = await h.post({ answerId: ID, chunkIndexes: [0] });
    expect(res.status).toBe(500);
    expect(h.createCard).not.toHaveBeenCalled();
  });
});

describe('POST /evening/upgrade does not disturb diagnose (AC-T40-6)', () => {
  it('(AC-T40-6) (TC-6) after the selection is stored the diagnose response still passes its schema and has no selection key', async () => {
    const h = setup();
    await h.post({ answerId: ID, chunkIndexes: [0, 2] });
    const stored = h.state.row;
    if (stored === null) throw new Error('row missing');
    expect(stored.diagnosis).toMatchObject({ selected_upgrade_indexes: [0, 2] });
    const response = toDiagnoseResponse(stored);
    if (!response.ok) throw new Error('diagnose response failed');
    expect(DiagnoseResponseSchema.safeParse(response.value).success).toBe(true);
    expect(JSON.stringify(response.value)).not.toContain('selected_upgrade_indexes');
  });
});
