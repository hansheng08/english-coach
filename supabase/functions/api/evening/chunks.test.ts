import {
  AnswerFailureSchema,
  AnswerIdSchema,
  ApiErrorBodySchema,
  CardIdSchema,
  ChunkHitsSchema,
  err,
  ok,
  QuestionIdSchema,
  type AnswerFailure,
  type AppError,
  type CardId,
} from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../../_shared/db/auth.ts';
import type { AnswerRow, ChunkHitsWrite, EveningStore, PriorFirstAnswer, ReviewingCard } from '../../_shared/db/evening-store.ts';
import { createRouter, ROUTES } from '../router.ts';
import { makeTestEveningStore, makeTestRouteDeps, makeTestRouterDeps } from '../test/route-deps.ts';

const SUB = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: SUB, is_anonymous: false };
const ID = AnswerIdSchema.parse('55555555-5555-4555-8555-555555555555');
const QUESTION = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');
const card = (n: number): CardId => CardIdSchema.parse(`00000000-0000-4000-8000-00000000000${String(n)}`);
const bearer = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };

const TRANSCRIPT = 'I want to take ownership of the project and we will follow up with the team';

function row(over: Partial<AnswerRow> = {}): AnswerRow {
  return {
    id: ID,
    questionId: QUESTION,
    kind: 'first',
    status: 'transcribed',
    transcript: TRANSCRIPT,
    wordTimings: [],
    speechDurationMs: 1000,
    sttProvider: 'groq',
    diagnosis: null,
    upgradeChunks: null,
    llmModel: null,
    ...over,
  };
}

const UPGRADES = [
  { chunk: 'take ownership of', meaning_zh: '負責', example_en: 'She will take ownership of the launch plan.', senior_index: 0 },
  { chunk: 'follow up with', meaning_zh: '追蹤', example_en: 'I will follow up with the vendor on Monday.', senior_index: 0 },
  { chunk: 'on the back burner', meaning_zh: '擱置', example_en: 'We put that idea on the back burner for now.', senior_index: 1 },
];
const firstDiagnosed = (indexes?: unknown): PriorFirstAnswer => ({
  status: 'diagnosed',
  diagnosis: indexes === undefined ? { marks: [] } : { marks: [], selected_upgrade_indexes: indexes },
  upgradeChunks: UPGRADES,
});

type Opts = {
  readonly row?: AnswerRow | null;
  readonly cards?: readonly ReviewingCard[];
  readonly prior?: PriorFirstAnswer | null;
  readonly writeError?: AppError;
  readonly masterError?: AppError;
  readonly lostWrite?: boolean;
};

function setup(opts: Opts = {}) {
  const state: { row: AnswerRow | null; cards: ReviewingCard[]; mastered: CardId[] } = {
    row: opts.row === undefined ? row() : opts.row,
    cards: [...(opts.cards ?? [])],
    mastered: [],
  };
  const writes: ChunkHitsWrite[] = [];
  const failures: AnswerFailure[] = [];
  const order: string[] = [];
  const store: EveningStore = makeTestEveningStore({
    readAnswer: () => Promise.resolve(ok(state.row === null ? null : { ...state.row })),
    readReviewingCards: () => Promise.resolve(ok([...state.cards])),
    findPriorFirstAnswer: () => Promise.resolve(ok(opts.prior ?? null)),
    writeChunkHits: (_id, write) => {
      order.push('hits');
      if (opts.writeError !== undefined) return Promise.resolve(err(opts.writeError));
      if (opts.lostWrite === true) {
        state.row = state.row === null ? null : { ...state.row, status: 'failed' };
        return Promise.resolve(ok(false));
      }
      writes.push(write);
      return Promise.resolve(ok(true));
    },
    markCardMastered: (cardId) => {
      order.push('master');
      if (opts.masterError !== undefined) return Promise.resolve(err(opts.masterError));
      state.cards = state.cards.filter((c) => c.id !== cardId);
      state.mastered.push(cardId);
      return Promise.resolve(ok(true));
    },
    failChunks: (_id, failure) => {
      order.push('fail');
      failures.push(failure);
      if (state.row !== null) state.row = { ...state.row, status: 'failed' };
      return Promise.resolve(ok(true));
    },
  });
  const readAnswer = vi.spyOn(store, 'readAnswer');
  const verify = vi.fn(() => Promise.resolve(ok(GOOD)));
  const handle = createRouter(
    makeTestRouterDeps({ auth: ok({ verifyToken: verify }), routeDeps: ok(makeTestRouteDeps({ eveningStore: () => store })) }),
  );
  const post = (id: string = ID, headers: Record<string, string> = bearer) =>
    handle(new Request(`https://example.test/functions/v1/api/evening/answers/${id}/chunks`, { method: 'POST', headers }));
  return { state, post, writes, failures, order, readAnswer };
}

const errorOf = async (res: Response) => ApiErrorBodySchema.parse(await res.json()).error;
const READING: ReviewingCard[] = [
  { id: card(1), chunk: 'take ownership of' },
  { id: card(2), chunk: 'drive the roadmap' },
];

describe('POST /evening/answers/:id/chunks identity and lookup (AC-T41-1)', () => {
  it('(AC-T41-1) (TC-1) is registered in ROUTES; no login is 401 and nothing is read', async () => {
    expect(Object.keys(ROUTES)).toContain('POST /evening/answers/:id/chunks');
    const h = setup();
    expect((await h.post(ID, { 'Content-Type': 'application/json' })).status).toBe(401);
    expect(h.readAnswer).not.toHaveBeenCalled();
  });

  it('(AC-T41-1) (TC-1) an :id that is not a UUID is 400 validation and nothing is read', async () => {
    const h = setup();
    const res = await h.post('not-a-uuid');
    expect(res.status).toBe(400);
    expect((await errorOf(res)).kind).toBe('validation');
    expect(h.readAnswer).not.toHaveBeenCalled();
  });

  it('(AC-T41-1) (TC-1) someone else\'s row and a missing row give the same 404 not_found', async () => {
    const a = await setup({ row: null }).post();
    const b = await setup({ row: null }).post(AnswerIdSchema.parse('66666666-6666-4666-8666-666666666666'));
    expect(a.status).toBe(404);
    expect(b.status).toBe(404);
    const ea = await errorOf(a);
    const eb = await errorOf(b);
    expect(ea.kind).toBe('not_found');
    expect(eb).toEqual(ea);
  });
});

describe('POST /evening/answers/:id/chunks status (AC-T41-2)', () => {
  it('(AC-T41-2) (TC-2) first answers accept transcribed and diagnosed; no_script accepts transcribed and diagnosed', async () => {
    for (const r of [row(), row({ status: 'diagnosed' }), row({ kind: 'no_script' }), row({ kind: 'no_script', status: 'diagnosed' })]) {
      const res = await setup({ row: r }).post();
      expect(res.status).toBe(200);
      expect(ChunkHitsSchema.parse(await res.json()).kind).toBe(r.kind);
    }
  });

  it('(AC-T41-2) (TC-2) failed and uploaded are 409 conflict with answerId for both kinds and nothing is written', async () => {
    for (const kind of ['first', 'no_script'] as const) {
      for (const status of ['failed', 'uploaded'] as const) {
        const h = setup({ row: row({ kind, status }), cards: READING });
        const res = await h.post();
        expect(res.status).toBe(409);
        expect(await errorOf(res)).toMatchObject({ kind: 'conflict', answerId: ID });
        expect(h.order).toEqual([]);
      }
    }
  });

  it('(AC-T41-2) (TC-2) a null transcript is 500 db_failed and nothing is written', async () => {
    const h = setup({ row: row({ transcript: null }) });
    const res = await h.post();
    expect(res.status).toBe(500);
    expect((await errorOf(res)).kind).toBe('db_failed');
    expect(h.order).toEqual([]);
  });
});

describe('POST /evening/answers/:id/chunks targets (AC-T41-3)', () => {
  it('(AC-T41-3) (TC-3) a first answer targets only Reviewing cards, even when it carries upgrade selections', async () => {
    const h = setup({ cards: READING, prior: firstDiagnosed([0]) });
    const body = ChunkHitsSchema.parse(await (await h.post()).json());
    expect(body.hits.map((x) => x.target)).toEqual(['take ownership of', 'drive the roadmap']);
  });

  it('(AC-T41-3) (TC-3) a no_script answer lists the selected upgrade chunks (ascending) before the Reviewing cards', async () => {
    const h = setup({ row: row({ kind: 'no_script' }), cards: [{ id: card(2), chunk: 'drive the roadmap' }], prior: firstDiagnosed([2, 0]) });
    const body = ChunkHitsSchema.parse(await (await h.post()).json());
    expect(body.hits.map((x) => x.target)).toEqual(['take ownership of', 'on the back burner', 'drive the roadmap']);
  });

  it('(AC-T41-3) (TC-3) [] or a missing key leaves only the Reviewing cards', async () => {
    for (const prior of [firstDiagnosed([]), firstDiagnosed()]) {
      const h = setup({ row: row({ kind: 'no_script' }), cards: READING, prior });
      const body = ChunkHitsSchema.parse(await (await h.post()).json());
      expect(body.hits.map((x) => x.target)).toEqual(['take ownership of', 'drive the roadmap']);
    }
  });

  it('(AC-T41-3) (TC-3) an index out of range or a malformed selection is 500 db_failed and writes no row', async () => {
    for (const bad of [[9], ['a'], 'x', [-1], [0.5]]) {
      const h = setup({ row: row({ kind: 'no_script' }), cards: READING, prior: firstDiagnosed(bad) });
      const res = await h.post();
      expect(res.status).toBe(500);
      expect((await errorOf(res)).kind).toBe('db_failed');
      expect(h.order).toEqual([]);
    }
  });

  it('(AC-T41-3) (TC-3) a prior first answer that is not diagnosed contributes nothing', async () => {
    const prior: PriorFirstAnswer = { ...firstDiagnosed([0, 1]), status: 'transcribed' };
    const h = setup({ row: row({ kind: 'no_script' }), cards: READING, prior });
    const body = ChunkHitsSchema.parse(await (await h.post()).json());
    expect(body.hits.map((x) => x.target)).toEqual(['take ownership of', 'drive the roadmap']);
  });

  it('(AC-T41-3) (TC-4) with no prior first answer a no_script is 200 with only the Reviewing cards', async () => {
    const h = setup({ row: row({ kind: 'no_script' }), cards: READING, prior: null });
    const res = await h.post();
    expect(res.status).toBe(200);
    expect(ChunkHitsSchema.parse(await res.json()).targetCount).toBe(2);
  });

  it('(AC-T41-3) (TC-4) finding the first answer is delegated to the store with this answer id (no date filter in the handler)', async () => {
    const find = vi.fn(() => Promise.resolve(ok(firstDiagnosed([1]))));
    const store = makeTestEveningStore({
      readAnswer: () => Promise.resolve(ok(row({ kind: 'no_script' }))),
      readReviewingCards: () => Promise.resolve(ok([])),
      findPriorFirstAnswer: find,
      writeChunkHits: () => Promise.resolve(ok(true)),
    });
    const handle = createRouter(
      makeTestRouterDeps({ auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }), routeDeps: ok(makeTestRouteDeps({ eveningStore: () => store })) }),
    );
    const res = await handle(new Request(`https://example.test/functions/v1/api/evening/answers/${ID}/chunks`, { method: 'POST', headers: bearer }));
    expect(find).toHaveBeenCalledWith(ID);
    expect(ChunkHitsSchema.parse(await res.json()).hits.map((x) => x.target)).toEqual(['follow up with']);
  });
});

describe('POST /evening/answers/:id/chunks response (AC-T41-4)', () => {
  it('(AC-T41-4) (TC-5) a duplicate (after normalization) is scored once and the upgrade chunk position is kept', async () => {
    const h = setup({
      row: row({ kind: 'no_script' }),
      cards: [{ id: card(1), chunk: 'Take ownership of' }, { id: card(2), chunk: 'drive the roadmap' }],
      prior: firstDiagnosed([0]),
    });
    const body = ChunkHitsSchema.parse(await (await h.post()).json());
    expect(body.hits.map((x) => x.target)).toEqual(['take ownership of', 'drive the roadmap']);
    expect(body.hits.map((x) => x.level)).toEqual(['full', 'none']);
    expect(body).toMatchObject({ score: 1, targetCount: 2, fullHitCount: 1, answerId: ID, kind: 'no_script' });
    expect(h.writes[0]?.targetCount).toBe(2);
  });

  it('(AC-T41-4) (TC-5) zero targets is 200 with hits [] and three zeros, and the zeros are written', async () => {
    const h = setup();
    const res = await h.post();
    expect(res.status).toBe(200);
    expect(ChunkHitsSchema.parse(await res.json())).toMatchObject({ hits: [], score: 0, targetCount: 0, fullHitCount: 0 });
    expect(h.writes).toEqual([{ hits: [], targetCount: 0, fullHitCount: 0 }]);
  });

  it('(AC-T41-4) (TC-5) never calls an LLM or provider: the route deps carry no provider that could be reached', async () => {
    const h = setup({ cards: READING });
    const res = await h.post();
    expect(res.status).toBe(200);
    expect(h.order).toEqual(['hits', 'master']);
  });
});

describe('POST /evening/answers/:id/chunks writes (AC-T41-5, AC-T41-6)', () => {
  it('(AC-T41-5) (TC-6) writes the three fields; only a full Reviewing card becomes Mastered; status is untouched', async () => {
    const h = setup({
      row: row({ transcript: 'we will take ownership of it and drive the' }),
      cards: [
        { id: card(1), chunk: 'take ownership of' },
        { id: card(2), chunk: 'drive the roadmap forward' },
      ],
    });
    const res = await h.post();
    expect(res.status).toBe(200);
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]).toMatchObject({ targetCount: 2, fullHitCount: 1 });
    expect(h.writes[0]?.hits.map((x) => x.level)).toEqual(['full', 'partial']);
    expect(h.state.mastered).toEqual([card(1)]);
    expect(h.state.row?.status).toBe('transcribed');
  });

  it('(AC-T41-5) (TC-6) a full upgrade chunk that is not a Reviewing card is not mastered (only Reviewing cards are read)', async () => {
    const h = setup({ row: row({ kind: 'no_script' }), cards: [], prior: firstDiagnosed([0]) });
    await h.post();
    expect(h.writes[0]).toMatchObject({ targetCount: 1, fullHitCount: 1 });
    expect(h.state.mastered).toEqual([]);
    expect(h.order).toEqual(['hits']);
  });

  it('(AC-T41-5) (TC-6) a full upgrade chunk that is also a Reviewing card turns that card Mastered once', async () => {
    const h = setup({ row: row({ kind: 'no_script' }), cards: [{ id: card(1), chunk: 'take ownership of' }], prior: firstDiagnosed([0]) });
    await h.post();
    expect(h.state.mastered).toEqual([card(1)]);
    expect(h.order).toEqual(['hits', 'master']);
  });

  it('(AC-T41-6) (TC-7) a failed hit write records failed (step chunks, attempt 1) then answers 500 db_failed', async () => {
    const h = setup({ cards: READING, writeError: { kind: 'db_failed', message: 'update failed' } });
    const res = await h.post();
    expect(res.status).toBe(500);
    expect((await errorOf(res)).kind).toBe('db_failed');
    expect(h.order).toEqual(['hits', 'fail']);
    const failure = AnswerFailureSchema.parse(h.failures[0]);
    expect(failure).toMatchObject({ step: 'chunks', attempt: 1 });
    expect(failure.error.kind).toBe('db_failed');
  });

  it('(AC-T41-6) (TC-7) a failed Mastered update records failed (step chunks) then answers 500 db_failed', async () => {
    const h = setup({
      row: row({ transcript: 'we will take ownership of it' }),
      cards: READING,
      masterError: { kind: 'db_failed', message: 'update failed' },
    });
    const res = await h.post();
    expect(res.status).toBe(500);
    expect(h.order).toEqual(['hits', 'master', 'fail']);
    expect(h.failures[0]?.step).toBe('chunks');
  });

  it('(AC-T41-1) (TC-1) a write that lands on 0 rows re-reads: the row went failed → 409 and no failed record is written', async () => {
    const h = setup({ cards: READING, lostWrite: true });
    const res = await h.post();
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toMatchObject({ kind: 'conflict', answerId: ID });
    expect(h.order).toEqual(['hits']);
  });
});

describe('POST /evening/answers/:id/chunks resend and concurrency (AC-T41-7)', () => {
  it('(AC-T41-7) (TC-8) a second call re-reads the cards, recomputes and overwrites; a Mastered card is not undone', async () => {
    const h = setup({
      row: row({ transcript: 'we will take ownership of it and drive the roadmap forward' }),
      cards: [
        { id: card(1), chunk: 'take ownership of' },
        { id: card(2), chunk: 'drive the roadmap forward' },
      ],
    });
    expect((await h.post()).status).toBe(200);
    expect(h.state.mastered).toEqual([card(1), card(2)]);
    h.state.cards = [{ id: card(3), chunk: 'follow up with' }];
    const second = await h.post();
    expect(second.status).toBe(200);
    expect(h.writes).toHaveLength(2);
    expect(h.writes[1]?.hits.map((x) => x.target)).toEqual(['follow up with']);
    expect(h.state.mastered).toEqual([card(1), card(2)]);
    expect(h.state.row?.status).toBe('transcribed');
  });

  it('(AC-T41-7) (TC-8) two requests at the same time both answer 200', async () => {
    const h = setup({ row: row({ transcript: 'we will take ownership of it' }), cards: [{ id: card(1), chunk: 'take ownership of' }] });
    const [a, b] = await Promise.all([h.post(), h.post()]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(h.writes).toHaveLength(2);
    expect(h.state.mastered).toContain(card(1));
  });
});
