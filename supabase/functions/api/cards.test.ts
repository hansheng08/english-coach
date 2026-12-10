import {
  ApiErrorBodySchema,
  CardLookupResponseSchema,
  CardSchema,
  CreateCardResponseSchema,
  err,
  NtdSchema,
  ok,
  UserIdSchema,
  type LlmProvider,
  type LlmRequest,
  type ProviderError,
  type Result,
  type TtsProvider,
} from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { CardDb } from '../_shared/db/cards.ts';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import { makeMemCardStore, makeTestCardDb, makeTestSettingsStore, makeTestUserDb, type MemCardStore } from '../_shared/db/test/fakes.ts';
import { createRegistry } from '../_shared/providers/registry.ts';
import { createRouter } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const USER = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: USER, is_anonymous: false };
const headers = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };
const UNKNOWN_ID = '9f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';

const ENRICH_OK = { example_en: 'I will take ownership of this task today.', meaning_zh: '負起責任', synonyms: ['be accountable for', 'own it'] };
const providerErr = (kind: 'unavailable' | 'timeout'): ProviderError => ({ kind, provider: 'gemini', capability: 'llm', message: kind });

type Opts = {
  readonly reply?: unknown;
  readonly error?: ProviderError;
  readonly cardDb?: Partial<CardDb>;
  readonly store?: MemCardStore;
  readonly settings?: unknown;
  readonly usage?: number;
  readonly insertProviderCall?: (r: ProviderCallRecord) => Promise<Result<null, never>>;
};

function setup(opts: Opts = {}) {
  const requests: LlmRequest<unknown>[] = [];
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate: <T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> => {
      requests.push(req);
      if (opts.error !== undefined) return Promise.resolve(err(opts.error));
      const parsed = req.schema.safeParse(opts.reply ?? ENRICH_OK);
      return Promise.resolve(
        parsed.success ? ok(parsed.data) : err({ kind: 'invalid_response', provider: 'gemini', capability: 'llm', message: 'bad' }),
      );
    },
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
  const synthesize = vi.fn<TtsProvider['synthesize']>(() => Promise.reject(new Error('tts must not be called')));
  const tts: TtsProvider = { id: 'azure-speech', capability: 'tts', tier: 'free', displayName: 'Fake TTS', synthesize };
  const paid: LlmProvider = { ...llm, id: 'gemini-paid', tier: 'paid' };
  const paidGenerate = vi.fn<(req: LlmRequest<unknown>) => void>();
  const registry = createRegistry({
    providers: [
      llm,
      {
        ...paid,
        generate: <T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> => {
          paidGenerate(req);
          return llm.generate(req);
        },
      },
      tts,
    ],
    env: (name) => (name === 'GEMINI_PAID_API_KEY' ? 'k-123' : undefined),
  });
  const calls: ProviderCallRecord[] = [];
  const store = opts.store ?? makeMemCardStore();
  const cardDb = makeTestCardDb(opts.cardDb, { store, userId: UserIdSchema.parse(USER) });
  const router = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(
        makeTestRouteDeps({
          providers: registry,
          cardDb: () => cardDb,
          userDb: () =>
            makeTestUserDb({
              insertProviderCall: (r) => {
                calls.push(r);
                return Promise.resolve(ok(null));
              },
            }),
          settingsStore: () =>
            makeTestSettingsStore({
              read: () => Promise.resolve(ok({ settings: opts.settings ?? {}, slotStart: {} })),
              paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(opts.usage ?? 0))),
            }),
        }),
      ),
    }),
  );
  const send = (method: string, path: string, body?: unknown, h: Record<string, string> = headers) =>
    router(new Request(`http://x/functions/v1/api${path}`, { method, headers: h, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { send, post: (path: string, body?: unknown) => send('POST', path, body), requests, calls, store, synthesize, paidGenerate };
}

const errorOf = async (res: Response) => ApiErrorBodySchema.parse(await res.json()).error;
const NEWS = { chunk: 'take ownership', sourceType: 'news', sourceSentence: '  We take ownership.  ' };

describe('POST /cards (AC-T27-3)', () => {
  it('(AC-T27-3) (TC-3) first collect: 200, alreadyCollected false, a new collected card, the sentence unchanged, no LLM and no TTS', async () => {
    const t = setup();
    const res = await t.post('/cards', NEWS);
    expect(res.status).toBe(200);
    const out = CreateCardResponseSchema.parse(await res.json());
    expect(out.alreadyCollected).toBe(false);
    expect(out.card.schedule).toEqual({ state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null });
    expect(out.card.priorityNew).toBe(false);
    expect(out.card.sourceSentence).toBe('  We take ownership.  ');
    expect(t.requests).toHaveLength(0);
    expect(t.synthesize).not.toHaveBeenCalled();
  });

  it('(AC-T27-3) (TC-3) a sentence of three spaces is written as it is; priorityNew false is what the handler asks for', async () => {
    const createCard = vi.fn<CardDb['createCard']>((req, priorityNew) => makeTestCardDb().createCard(req, priorityNew));
    const t = setup({ cardDb: { createCard } });
    const res = await t.post('/cards', { chunk: 'a b', sourceType: 'news', sourceSentence: '   ' });
    expect(res.status).toBe(200);
    expect(CreateCardResponseSchema.parse(await res.json()).card.sourceSentence).toBe('   ');
    expect(createCard.mock.calls[0]?.[1]).toBe(false);
  });

  it('(AC-T27-3) (TC-3) the same user again: 200 with the same card and alreadyCollected true, no new row; another user gets their own', async () => {
    const store = makeMemCardStore();
    const t = setup({ store });
    const first = CreateCardResponseSchema.parse(await (await t.post('/cards', NEWS)).json());
    const second = CreateCardResponseSchema.parse(await (await t.post('/cards', { ...NEWS, chunk: 'Take Ownership', meaningZh: '新的' })).json());
    expect(second.alreadyCollected).toBe(true);
    expect(second.card.id).toBe(first.card.id);
    expect(second.card.meaningZh).toBeNull();
    expect(store.rows).toHaveLength(1);
    const other = makeTestCardDb(undefined, { store, userId: UserIdSchema.parse('4f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9d') });
    const r = await other.createCard({ chunk: 'take ownership', sourceType: 'manual' }, false);
    expect(r.ok ? r.value.alreadyCollected : null).toBe(false);
    expect(store.rows).toHaveLength(2);
  });

  it('(AC-T27-3) (TC-3) a body with userId or chunk_key is 400 validation; the user id comes from the token, never the body', async () => {
    const t = setup();
    for (const extra of [{ userId: 'x' }, { chunk_key: 'x' }]) {
      const res = await t.post('/cards', { chunk: 'a b', sourceType: 'manual', ...extra });
      expect(res.status).toBe(400);
      expect((await errorOf(res)).kind).toBe('validation');
    }
    const res = await t.post('/cards', { chunk: 'a b', sourceType: 'news' });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).issues).toEqual([{ path: 'sourceSentence', message: 'sourceSentence is required when sourceType is news' }]);
    expect(t.store.rows).toHaveLength(0);
  });

  it('(AC-T27-3) (TC-3) a database failure is 500 db_failed and the response carries no user text', async () => {
    for (const code of ['22023', '22004', '23514']) {
      const t = setup({
        cardDb: { createCard: () => Promise.resolve(err({ kind: 'db_failed', message: `create_card failed (${code})` })) },
      });
      const res = await t.post('/cards', { chunk: 'secret chunk', sourceType: 'manual' });
      expect(res.status).toBe(500);
      const text = JSON.stringify(await errorOf(res));
      expect(text).toContain('db_failed');
      expect(text).not.toContain('secret');
    }
  });
});

describe('POST /cards field checks (AC-T27-17)', () => {
  const GOOD_FIELDS = { exampleEn: '  I will take ownership of this task.  ', synonyms: [' be accountable for ', 'own it'], meaningZh: ' 負起責任 ' };
  const rejects = async (chunk: string, extra: Record<string, unknown>, path: string) => {
    const t = setup();
    const res = await t.post('/cards', { chunk, sourceType: 'manual', ...extra });
    expect(res.status).toBe(400);
    const e = await errorOf(res);
    expect(e.kind).toBe('validation');
    expect(e.issues?.map((i) => i.path)).toEqual([path]);
    expect(t.store.rows).toHaveLength(0);
  };

  it('(AC-T27-17) (TC-14) an example without the chunk is 400 validation on exampleEn and no card is written', async () => {
    await rejects('take ownership', { exampleEn: 'We should really finish the work today.' }, 'exampleEn');
  });

  it('(AC-T27-17) (TC-15) synonyms that contain the chunk are 400 validation on synonyms and no card is written', async () => {
    await rejects('push back', { synonyms: ['push back', 'resist'] }, 'synonyms');
  });

  it('(AC-T27-17) (TC-16) a meaning without a Han character is 400 validation on meaningZh and no card is written', async () => {
    await rejects('take ownership', { meaningZh: 'OK' }, 'meaningZh');
  });

  it('(AC-T27-17) (TC-14) passing values are written trimmed; omitted fields call no check', async () => {
    const createCard = vi.fn<CardDb['createCard']>((req, priorityNew) => makeTestCardDb().createCard(req, priorityNew));
    const t = setup({ cardDb: { createCard } });
    const res = await t.post('/cards', { chunk: 'take ownership', sourceType: 'manual', ...GOOD_FIELDS });
    expect(res.status).toBe(200);
    expect(createCard.mock.calls[0]?.[0]).toEqual({
      chunk: 'take ownership',
      sourceType: 'manual',
      exampleEn: 'I will take ownership of this task.',
      synonyms: ['be accountable for', 'own it'],
      meaningZh: '負起責任',
    });
    const bare = await t.post('/cards', { chunk: 'push back', sourceType: 'manual' });
    expect(bare.status).toBe(200);
    expect(createCard.mock.calls[1]?.[0]).toEqual({ chunk: 'push back', sourceType: 'manual' });
  });
});

describe('POST /cards/lookup (AC-T27-4)', () => {
  const body = { selection: 'take ownership', sentence: 'We take ownership of it.' };

  it('(AC-T27-4) (TC-4) success: 200 with the meaning and meta, one LLM call, one provider_call without text', async () => {
    const t = setup({ reply: { meaning_zh: '負起責任' } });
    const res = await t.post('/cards/lookup', body);
    expect(res.status).toBe(200);
    const out = CardLookupResponseSchema.parse(await res.json());
    expect(out.meaningZh).toBe('負起責任');
    expect(out.meta.provider).toBe('gemini');
    expect(t.requests).toHaveLength(1);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ capability: 'llm', provider: 'gemini', errorKind: null });
    expect(JSON.stringify(t.calls)).not.toContain('ownership');
    expect(t.store.rows).toHaveLength(0);
  });

  it('(AC-T27-4) (TC-4) an output that fails C3 and a provider error return their errors, write no card, and record the call', async () => {
    const bad = setup({ reply: { meaning_zh: 'english only' } });
    const badRes = await bad.post('/cards/lookup', body);
    expect(badRes.status).toBe(502);
    expect((await errorOf(badRes)).kind).toBe('invalid_response');
    expect(bad.calls).toHaveLength(1);
    const down = setup({ error: providerErr('timeout') });
    const downRes = await down.post('/cards/lookup', body);
    expect((await errorOf(downRes)).kind).toBe('timeout');
    expect(down.calls[0]?.errorKind).toBe('timeout');
    expect(down.store.rows).toHaveLength(0);
  });

  it('(AC-T27-4) (TC-4) no consent or a reached cap is paid_not_allowed: no provider call and no provider_call row', async () => {
    const paid = { llm: { provider: 'gemini-paid', model: 'gemini-3.5-flash-lite' } };
    const noConsent = setup({ settings: paid });
    const r1 = await noConsent.post('/cards/lookup', body);
    expect(r1.status).toBe(403);
    expect((await errorOf(r1)).kind).toBe('paid_not_allowed');
    const capped = setup({ settings: { ...paid, paid_consent_at: '2026-11-01T00:00:00Z', monthly_paid_cap_ntd: 300 }, usage: 300 });
    const r2 = await capped.post('/cards/lookup', body);
    expect((await errorOf(r2)).kind).toBe('paid_not_allowed');
    for (const t of [noConsent, capped]) {
      expect(t.paidGenerate).not.toHaveBeenCalled();
      expect(t.requests).toHaveLength(0);
      expect(t.calls).toHaveLength(0);
    }
  });
});

describe('POST /cards/:id/enrich (AC-T27-5, AC-T27-6)', () => {
  async function withCard(opts: Opts, fields: { meaningZh?: string; exampleEn?: string; synonyms?: string[] } = {}) {
    const store = makeMemCardStore();
    const t = setup({ ...opts, store });
    const db = makeTestCardDb(undefined, { store, userId: UserIdSchema.parse(USER) });
    const created = await db.createCard({ chunk: 'take ownership', sourceType: 'manual', ...fields }, false);
    if (!created.ok) throw new Error('setup failed');
    return { t, id: created.value.card.id, card: () => store.rows[0]?.card };
  }

  it('(AC-T27-5) (TC-5) only the empty field is written; the other two are not overwritten; no TTS', async () => {
    const { t, id, card } = await withCard({}, { meaningZh: '我的意思', exampleEn: 'My own example: take ownership now please.' });
    const res = await t.post(`/cards/${id}/enrich`);
    expect(res.status).toBe(200);
    const out = CardSchema.parse(await res.json());
    expect(out.synonyms).toEqual(['be accountable for', 'own it']);
    expect(out.meaningZh).toBe('我的意思');
    expect(out.exampleEn).toBe('My own example: take ownership now please.');
    expect(card()?.generatedBy).toBe('gemini-3.5-flash-lite');
    expect(t.synthesize).not.toHaveBeenCalled();
    expect(t.requests).toHaveLength(1);
    expect(t.calls).toHaveLength(1);
  });

  it('(AC-T27-5) (TC-6) all three fields filled: the card comes back and the LLM is not called', async () => {
    const { t, id } = await withCard({}, { meaningZh: '意思', exampleEn: 'We should take ownership of it today.', synonyms: ['own it', 'step up'] });
    const res = await t.post(`/cards/${id}/enrich`);
    expect(res.status).toBe(200);
    expect(CardSchema.parse(await res.json()).id).toBe(id);
    expect(t.requests).toHaveLength(0);
    expect(t.calls).toHaveLength(0);
  });

  it('(AC-T27-5) (TC-7) a card that does not exist or is not yours is the same 404 not_found', async () => {
    const t = setup();
    const missing = await t.post(`/cards/${UNKNOWN_ID}/enrich`);
    expect(missing.status).toBe(404);
    const store = makeMemCardStore();
    const theirs = makeTestCardDb(undefined, { store, userId: UserIdSchema.parse('4f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9d') });
    const made = await theirs.createCard({ chunk: 'x y', sourceType: 'manual' }, false);
    const t2 = setup({ store });
    const foreign = await t2.post(`/cards/${made.ok ? made.value.card.id : ''}/enrich`);
    expect(foreign.status).toBe(404);
    expect(await errorOf(missing)).toEqual(await errorOf(foreign));
    expect(t.requests).toHaveLength(0);
    expect(t2.requests).toHaveLength(0);
  });

  it('(AC-T27-6) (TC-8) a provider error, a bad output and a write failure each return an error and leave the card as it was', async () => {
    const down = await withCard({ error: providerErr('unavailable') });
    const r1 = await down.t.post(`/cards/${down.id}/enrich`);
    expect(r1.status).toBeGreaterThanOrEqual(500);
    expect(down.card()?.exampleEn).toBeNull();

    const bad = await withCard({ reply: { ...ENRICH_OK, synonyms: ['one'] } });
    const r2 = await bad.t.post(`/cards/${bad.id}/enrich`);
    expect((await errorOf(r2)).kind).toBe('invalid_response');
    expect(bad.card()?.exampleEn).toBeNull();

    const failing = await withCard({
      cardDb: { applyCardEnrichment: () => Promise.resolve(err({ kind: 'db_failed', message: 'apply_card_enrichment failed' })) },
    });
    const r3 = await failing.t.post(`/cards/${failing.id}/enrich`);
    expect((await errorOf(r3)).kind).toBe('db_failed');
    expect(failing.card()?.exampleEn).toBeNull();
    expect(failing.card()?.synonyms).toEqual([]);
  });
});

describe('routing (AC-T27-7)', () => {
  it('(AC-T27-7) (TC-9) the three new routes reach their handlers', async () => {
    const t = setup();
    expect((await t.post('/cards', { chunk: 'a b', sourceType: 'manual' })).status).toBe(200);
    expect((await t.post('/cards/lookup', { selection: 'a', sentence: 'b' })).status).toBe(200);
    expect((await t.post(`/cards/${UNKNOWN_ID}/enrich`)).status).toBe(404);
  });

  it('(AC-T27-7) (TC-9) a path that is not a UUID, has an extra segment or a trailing slash is 400 unknown route; so is a wrong method', async () => {
    const t = setup();
    const paths = ['/cards/abc/enrich', `/cards/${UNKNOWN_ID}/enrich/x`, `/cards/${UNKNOWN_ID}/enrich/`, `/cards/${UNKNOWN_ID}`, '/cards/'];
    for (const p of paths) {
      const res = await t.post(p);
      expect(res.status).toBe(400);
      const e = await errorOf(res);
      expect(e.kind).toBe('validation');
      expect(e.message).toBe('unknown route');
    }
    expect((await t.send('GET', `/cards/${UNKNOWN_ID}/enrich`)).status).toBe(400);
  });

  it('(AC-T27-7) (TC-9) no login is 401 before the shape check; existing routes still answer', async () => {
    const t = setup();
    const noAuth = { 'Content-Type': 'application/json' };
    expect((await t.send('POST', '/cards/abc/enrich', undefined, noAuth)).status).toBe(401);
    expect((await t.send('POST', `/cards/${UNKNOWN_ID}/enrich`, undefined, noAuth)).status).toBe(401);
    expect((await t.send('POST', '/cards', { chunk: 'a b', sourceType: 'manual' }, noAuth)).status).toBe(401);
    expect((await t.send('GET', '/health')).status).toBe(200);
    expect((await t.post('/tts', {})).status).toBe(400);
  });
});
