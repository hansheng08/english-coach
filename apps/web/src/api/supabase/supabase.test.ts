import { AnswerIdSchema, ArticleIdSchema, CardIdSchema, PlanDateSchema, SettingsResponseSchema, StoragePathSchema } from '@english-coach/contracts';
import { addDays } from '@english-coach/domain';
import { describe, expect, it, vi } from 'vitest';
import { makeTestApiClient } from '../test/fakes';
import { createSupabaseApiClient } from './index';
import supabaseSource from './index.ts?raw';
import type { AuthLike, ResumeBucketTarget } from './index';

const USER_ID = '8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31';

function fakeAuth(overrides: Partial<AuthLike> = {}) {
  const base: AuthLike = {
    getSession: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID, email: 'a@example.com' } } }, error: null })),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  };
  return { ...base, ...overrides };
}

describe('supabase api client', () => {
  it('(AC-T18-5) (TC-8) wrong credentials → unauthenticated', async () => {
    const auth = fakeAuth({
      signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: { message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' } })),
    });
    const r = await createSupabaseApiClient(auth).signInWithPassword('a@example.com', 'bad');
    expect(!r.ok && r.error.kind).toBe('unauthenticated');
  });

  it('(AC-T18-5) (TC-8) network failure (thrown or error object) → internal', async () => {
    const thrown = fakeAuth({ signInWithPassword: vi.fn(() => Promise.reject(new Error('Failed to fetch'))) });
    const errored = fakeAuth({
      signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: { message: 'fetch failed', status: 0 } })),
    });
    const a = await createSupabaseApiClient(thrown).signInWithPassword('a@example.com', 'x');
    const b = await createSupabaseApiClient(errored).signInWithPassword('a@example.com', 'x');
    expect(!a.ok && a.error.kind).toBe('internal');
    expect(!b.ok && b.error.kind).toBe('internal');
  });

  it('(AC-T18-5) (TC-8) success → ok with userId and email, only signInWithPassword is called', async () => {
    const auth = fakeAuth();
    const r = await createSupabaseApiClient(auth).signInWithPassword('a@example.com', 'x');
    expect(r.ok && { id: r.value.userId, email: r.value.email }).toEqual({ id: USER_ID, email: 'a@example.com' });
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'a@example.com', password: 'x' });
    expect(Object.keys(auth).sort()).toEqual(['getSession', 'signInWithPassword', 'signOut']);
  });

  it('(AC-T18-5) (TC-8) getSession: no session → ok(null); a session → ok(identity); a non-UUID user id → internal', async () => {
    const none = await createSupabaseApiClient(fakeAuth()).getSession();
    expect(none).toEqual({ ok: true, value: null });
    const some = await createSupabaseApiClient(
      fakeAuth({ getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID } } }, error: null })) }),
    ).getSession();
    expect(some.ok && some.value?.email).toBe('');
    const bad = await createSupabaseApiClient(
      fakeAuth({ getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: 'not-a-uuid' } } }, error: null })) }),
    ).getSession();
    expect(!bad.ok && bad.error.kind).toBe('internal');
  });

  it('(AC-T18-5) (TC-8) signOut maps failures to internal', async () => {
    const ok = await createSupabaseApiClient(fakeAuth()).signOut();
    const failed = await createSupabaseApiClient(fakeAuth({ signOut: vi.fn(() => Promise.resolve({ error: { message: 'x' } })) })).signOut();
    expect(ok.ok).toBe(true);
    expect(!failed.ok && failed.error.kind).toBe('internal');
  });

  it('(AC-T20-15) (TC-22) getSettings and saveSettings use only the injected fetch and token, and parse the response', async () => {
    const body = SettingsResponseSchema.parse({ settings: {}, slotStart: {}, paidUsageThisMonthNtd: 7 });
    const seen: { url: string; method: string | undefined; auth: string | null; body: unknown }[] = [];
    const fetchSpy = vi.fn((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seen.push({ url, method: init?.method, auth: new Headers(init?.headers).get('Authorization'), body: init?.body });
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const client = createSupabaseApiClient(fakeAuth(), { fetch: fetchSpy, getAccessToken: () => Promise.resolve('fake-token') }, { functionsUrl: 'https://x.test/api' });
    const got = await client.getSettings();
    const saved = await client.saveSettings({ cards: { prefetch: false } });
    expect(got.ok && got.value.paidUsageThisMonthNtd).toBe(7);
    expect(saved.ok).toBe(true);
    expect(seen.map((s) => `${s.method ?? ''} ${s.url} ${s.auth ?? ''}`)).toEqual([
      'GET https://x.test/api/settings Bearer fake-token',
      'POST https://x.test/api/settings Bearer fake-token',
    ]);
    expect(seen[1]?.body).toBe(JSON.stringify({ cards: { prefetch: false } }));
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('(AC-T20-15) a signed-out user and a server validation error map to AppError', async () => {
    const noToken = createSupabaseApiClient(fakeAuth(), { fetch: vi.fn(), getAccessToken: () => Promise.resolve(null) });
    const a = await noToken.getSettings();
    expect(!a.ok && a.error.kind).toBe('unauthenticated');
    const bad = new Response(JSON.stringify({ error: { kind: 'validation', message: 'bad', retryable: false, issues: [{ path: 'srs.step_days.1', message: 'x' }] } }), { status: 400 });
    const withError = createSupabaseApiClient(fakeAuth(), { fetch: () => Promise.resolve(bad), getAccessToken: () => Promise.resolve('t') });
    const b = await withError.saveSettings({});
    expect(!b.ok && b.error.kind === 'validation' && b.error.issues[0]?.path).toBe('srs.step_days.1');
  });

  it('(AC-T20-22) (TC-31) storage_failed without op is restored as op download, keeping message and retryable', async () => {
    const res = new Response(JSON.stringify({ error: { kind: 'storage_failed', message: 'storage down', retryable: true } }), { status: 502 });
    const client = createSupabaseApiClient(fakeAuth(), { fetch: () => Promise.resolve(res), getAccessToken: () => Promise.resolve('t') });
    const r = await client.getSettings();
    expect(!r.ok && r.error.kind === 'storage_failed' && { op: r.error.op, message: r.error.message }).toEqual({ op: 'download', message: 'storage down' });
    expect(supabaseSource).toContain('op 不跨網路，不得依 op 分支');
  });
});

const CARD_ID = '00000000-0000-4000-8000-000000000001';
const TODAY = '2026-11-29';
const FUNCTIONS = 'https://f.example/functions/v1/api';
const REST = 'https://f.example/rest/v1';

const cardRow = {
  id: CARD_ID,
  user_id: USER_ID,
  chunk: 'wrap up',
  meaning_zh: '收尾',
  example_en: 'We wrap up at noon.',
  synonyms: [],
  source_sentence: null,
  source_type: 'seed',
  state: 'learning',
  correct_count: 1,
  interval_step: 0,
  due_date: TODAY,
  priority_new: false,
  seed_chunk_id: null,
  tts_path: null,
  generated_by: null,
  created_at: '2026-11-01T00:00:00.123456+00:00',
  mastered_at: null,
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function noonClient(respond: (url: string) => Response, token: string | null = 'fake-token') {
  const fetchFake = vi.fn<typeof globalThis.fetch>((input) =>
    Promise.resolve(respond(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)),
  );
  const getAccessToken = vi.fn(() => Promise.resolve(token));
  const client = createSupabaseApiClient(fakeAuth(), { fetch: fetchFake, getAccessToken }, { functionsUrl: FUNCTIONS, restUrl: REST, publishableKey: 'pk-fake' });
  return { client, fetchFake, getAccessToken };
}

describe('supabase api client: noon methods', () => {
  it('(AC-T33-13) (TC-16) review uses only the injected fetch and token, never the global fetch', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const card = {
      id: CARD_ID,
      chunk: 'wrap up',
      meaningZh: null,
      exampleEn: null,
      synonyms: [],
      sourceSentence: null,
      sourceType: 'seed',
      schedule: { state: 'reviewing', correctCount: 2, intervalStep: 1, dueDate: TODAY },
      priorityNew: false,
      ttsPath: null,
      generatedBy: null,
      createdAt: '2026-11-01T00:00:00+08:00',
      masteredAt: null,
    };
    const { client, fetchFake } = noonClient(() => json(200, card));
    const r = await client.review({ cardId: CardIdSchema.parse(CARD_ID), mode: 'A', rating: 'fast' });
    expect(r.ok && r.value.schedule.state).toBe('reviewing');
    expect(fetchFake).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFake.mock.calls[0] ?? [];
    expect(url).toBe(`${FUNCTIONS}/reviews`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer fake-token', apikey: 'pk-fake' });
    expect(JSON.parse(typeof init?.body === 'string' ? init.body : '')).toEqual({ cardId: CARD_ID, mode: 'A', rating: 'fast' });
    expect(globalFetch).not.toHaveBeenCalled();
    globalFetch.mockRestore();
  });

  it('(AC-T33-13) (TC-16) no token → unauthenticated without any request; the unstubbed factory method returns internal "not stubbed:"', async () => {
    const { client, fetchFake } = noonClient(() => json(200, {}), null);
    const r = await client.planToday();
    expect(!r.ok && r.error.kind).toBe('unauthenticated');
    expect(fetchFake).not.toHaveBeenCalled();
    const stub = await makeTestApiClient().review({ cardId: CardIdSchema.parse(CARD_ID), mode: 'A', rating: 'fast' });
    expect(!stub.ok && stub.error.kind).toBe('internal');
    expect(!stub.ok && stub.error.message).toContain('not stubbed:');
  });

  it('(AC-T33-6) a 409 from /reviews becomes a conflict error; other error bodies keep their kind', async () => {
    const conflict = noonClient(() => json(409, { error: { kind: 'conflict', message: 'x', retryable: false } }));
    const a = await conflict.client.review({ cardId: CardIdSchema.parse(CARD_ID), mode: 'B', rating: 'forgot' });
    expect(!a.ok && a.error).toMatchObject({ kind: 'conflict', entity: 'card' });
    const down = noonClient(() => json(500, { error: { kind: 'db_failed', message: 'x', retryable: true } }));
    const b = await down.client.checkin({ planDate: PlanDateSchema.parse(TODAY), slot: 'noon', step: 'slot', status: 'opened' });
    expect(!b.ok && b.error.kind).toBe('db_failed');
  });

  it('(AC-T33-7) checkin treats 204 as success and posts the event', async () => {
    const { client, fetchFake } = noonClient(() => new Response(null, { status: 204 }));
    const r = await client.checkin({ planDate: PlanDateSchema.parse(TODAY), slot: 'noon', step: 'cards', status: 'completed' });
    expect(r).toEqual({ ok: true, value: null });
    expect(fetchFake.mock.calls[0]?.[0]).toBe(`${FUNCTIONS}/checkins`);
  });

  it('(AC-T33-1) planToday parses a DailyPlan; an unexpected shape is internal', async () => {
    const pending = noonClient(() => json(200, { status: 'pending', planDate: TODAY }));
    expect(await pending.client.planToday()).toEqual({ ok: true, value: { status: 'pending', planDate: TODAY } });
    const bad = noonClient(() => json(200, { status: 'nope' }));
    const r = await bad.client.planToday();
    expect(!r.ok && r.error.kind).toBe('internal');
  });

  it('(AC-T62-1) (TC-1) noonToday posts { retry } with the injected fetch, token and signal; the global fetch is never used', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const { client, fetchFake } = noonClient(() => json(200, { status: 'pending', planDate: TODAY }));
    const controller = new AbortController();
    expect(await client.noonToday(false)).toEqual({ ok: true, value: { status: 'pending', planDate: TODAY } });
    await client.noonToday(true, controller.signal);
    const [first, second] = fetchFake.mock.calls;
    expect(first?.[0]).toBe(`${FUNCTIONS}/noon/today`);
    expect(first?.[1]?.method).toBe('POST');
    expect(first?.[1]?.headers).toMatchObject({ Authorization: 'Bearer fake-token' });
    expect(JSON.parse(typeof first?.[1]?.body === 'string' ? first[1].body : '')).toEqual({ retry: false });
    expect(JSON.parse(typeof second?.[1]?.body === 'string' ? second[1].body : '')).toEqual({ retry: true });
    expect(second?.[1]?.signal).toBe(controller.signal);
    expect(globalFetch).not.toHaveBeenCalled();
    globalFetch.mockRestore();
  });

  it('(AC-T62-1) (TC-1) noonToday without a token is unauthenticated and sends nothing; a wrong shape is internal', async () => {
    const none = noonClient(() => json(200, {}), null);
    const r = await none.client.noonToday(false);
    expect(!r.ok && r.error.kind).toBe('unauthenticated');
    expect(none.fetchFake).not.toHaveBeenCalled();
    const bad = noonClient(() => json(200, { status: 'ready', planDate: TODAY }));
    const b = await bad.client.noonToday(false);
    expect(!b.ok && b.error.kind).toBe('internal');
  });

  it('(AC-T62-1) (TC-2) the test factory default for noonToday is internal "not stubbed: noonToday"', async () => {
    const r = await makeTestApiClient().noonToday(false);
    expect(!r.ok && r.error.kind).toBe('internal');
    expect(!r.ok && r.error.message).toContain('not stubbed: noonToday');
  });

  it('(AC-T33-1) listCards reads the card table with the ids and maps the row to a Card; no ids means no request', async () => {
    const { client, fetchFake } = noonClient(() => json(200, [cardRow]));
    const r = await client.listCards([CardIdSchema.parse(CARD_ID)]);
    expect(r.ok && r.value[0]).toMatchObject({ id: CARD_ID, chunk: 'wrap up', meaningZh: '收尾', schedule: { state: 'learning', correctCount: 1, intervalStep: 0, dueDate: TODAY } });
    expect(fetchFake.mock.calls[0]?.[0]).toBe(`${REST}/card?select=*&id=in.(${CARD_ID})`);
    expect(fetchFake.mock.calls[0]?.[1]?.method).toBe('GET');
    fetchFake.mockClear();
    expect(await client.listCards([])).toEqual({ ok: true, value: [] });
    expect(fetchFake).not.toHaveBeenCalled();
  });

  it('(AC-T33-6) listReviewedCardIds filters by review_date and returns the card ids', async () => {
    const { client, fetchFake } = noonClient(() => json(200, [{ card_id: CARD_ID }]));
    const r = await client.listReviewedCardIds(PlanDateSchema.parse(TODAY));
    expect(r).toEqual({ ok: true, value: [CARD_ID] });
    expect(fetchFake.mock.calls[0]?.[0]).toBe(`${REST}/card_review?select=card_id&review_date=eq.${TODAY}`);
  });

  it('(AC-T33-5) getSrsSettings uses profile.settings.srs, and the schema defaults when it is missing', async () => {
    const custom = noonClient(() => json(200, [{ settings: { srs: { step_days: [2, 5, 10], after_last_days: 10, forgot_days: 1 } } }]));
    const a = await custom.client.getSrsSettings();
    expect(a.ok && a.value.step_days).toEqual([2, 5, 10]);
    const missing = noonClient(() => json(200, []));
    const b = await missing.client.getSrsSettings();
    expect(b.ok && b.value).toEqual({ step_days: [3, 7, 14], after_last_days: 14, forgot_days: 1 });
  });
});

const ARTICLE_ID = ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001');

const urlOf = (input: RequestInfo | URL | undefined): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : (input?.url ?? '');

function morningClient(respond: (url: string, init: RequestInit | undefined) => Response) {
  const fetchFake = vi.fn<typeof globalThis.fetch>((input, init) =>
    Promise.resolve(respond(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init)),
  );
  const auth = fakeAuth({ getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID, email: 'a@example.com' } } }, error: null })) });
  const client = createSupabaseApiClient(auth, { fetch: fetchFake, getAccessToken: () => Promise.resolve('fake-token') }, { functionsUrl: FUNCTIONS, restUrl: REST, publishableKey: 'pk-fake' });
  return { client, fetchFake };
}

describe('supabase api client: morning methods', () => {
  it('(AC-T26-11) (TC-19) markArticleRead updates only the row with that id whose read_at is still null', async () => {
    const { client, fetchFake } = morningClient(() => new Response(null, { status: 204 }));
    const r = await client.markArticleRead(ARTICLE_ID);
    expect(r).toEqual({ ok: true, value: null });
    const [url, init] = fetchFake.mock.calls[0] ?? [];
    expect(url).toBe(`${REST}/news_article?id=eq.${ARTICLE_ID}&read_at=is.null`);
    expect(init?.method).toBe('PATCH');
    expect(Object.keys(JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>)).toEqual(['read_at']);
  });

  it('(AC-T26-11) (TC-19) listCheckins asks for the signed-in user and the plan date, and parses each row', async () => {
    const row = { plan_date: TODAY, slot: 'morning', step: 'slot', status: 'opened', recorded_at: '2026-11-29T00:30:00+00:00' };
    const { client, fetchFake } = morningClient(() => json(200, [row]));
    const r = await client.listCheckins(PlanDateSchema.parse(TODAY));
    expect(r).toEqual({ ok: true, value: [{ planDate: TODAY, slot: 'morning', step: 'slot', status: 'opened', recordedAt: row.recorded_at }] });
    const url = urlOf(fetchFake.mock.calls[0]?.[0]);
    expect(url).toContain(`user_id=eq.${USER_ID}`);
    expect(url).toContain(`plan_date=eq.${TODAY}`);
  });

  it('(AC-T26-11) (TC-19) a malformed row comes back as an error, not an exception', async () => {
    const { client } = morningClient(() => json(200, [{ plan_date: TODAY, slot: 'dawn', step: 'slot', status: 'opened', recorded_at: 'x' }]));
    const r = await client.listCheckins(PlanDateSchema.parse(TODAY));
    expect(r.ok).toBe(false);
  });

  it('(AC-T26-11) (TC-19) getArticlePublishedAt reads published_at of that article', async () => {
    const { client, fetchFake } = morningClient(() => json(200, [{ published_at: '2026-11-24T04:00:00+00:00' }]));
    const r = await client.getArticlePublishedAt(ARTICLE_ID);
    expect(r).toEqual({ ok: true, value: '2026-11-24T04:00:00+00:00' });
    expect(urlOf(fetchFake.mock.calls[0]?.[0])).toBe(`${REST}/news_article?select=published_at&id=eq.${ARTICLE_ID}&limit=1`);
  });

  it('(AC-T26-14) (TC-23) the three new methods use only the injected fetch and token, never the global fetch', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const { client, fetchFake } = morningClient((url) => (url.includes('slot_checkin') ? json(200, []) : url.includes('select=published_at') ? json(200, [{ published_at: 'x' }]) : new Response(null, { status: 204 })));
    await client.listCheckins(PlanDateSchema.parse(TODAY));
    await client.markArticleRead(ARTICLE_ID);
    await client.getArticlePublishedAt(ARTICLE_ID);
    expect(fetchFake).toHaveBeenCalledTimes(3);
    expect(globalFetch).not.toHaveBeenCalled();
    globalFetch.mockRestore();
  });
});

describe('supabase api client: records methods (T-044a)', () => {
  const FROM = PlanDateSchema.parse('2026-10-01');
  const TO = PlanDateSchema.parse(TODAY);
  const checkinRow = { plan_date: '2026-11-28', slot: 'noon', step: 'slot', status: 'opened', recorded_at: '2026-11-28T04:30:00+00:00' };
  const CARD_A = '00000000-0000-4000-8000-0000000044a1';

  it('(AC-T44-5) (TC-9) listCheckinsBetween asks for the signed-in user and the inclusive date range, and parses each row', async () => {
    const { client, fetchFake } = morningClient(() => json(200, [checkinRow]));
    const r = await client.listCheckinsBetween(FROM, TO);
    expect(r).toEqual({ ok: true, value: [{ planDate: '2026-11-28', slot: 'noon', step: 'slot', status: 'opened', recordedAt: checkinRow.recorded_at }] });
    const url = urlOf(fetchFake.mock.calls[0]?.[0]);
    expect(url).toContain(`user_id=eq.${USER_ID}`);
    expect(url).toContain(`plan_date=gte.${FROM}`);
    expect(url).toContain(`plan_date=lte.${TO}`);
    expect(url).toContain('order=plan_date.asc');
  });

  it('(AC-T44-5) (TC-9) countCardsByState returns all four keys (zero when absent) and asks for the signed-in user', async () => {
    const { client, fetchFake } = morningClient(() => json(200, [{ state: 'mastered' }, { state: 'mastered' }, { state: 'learning' }]));
    const r = await client.countCardsByState();
    expect(r).toEqual({ ok: true, value: { collected: 0, learning: 1, reviewing: 0, mastered: 2 } });
    expect(urlOf(fetchFake.mock.calls[0]?.[0])).toContain(`user_id=eq.${USER_ID}`);
  });

  it('(AC-T44-5) (TC-9) firstCheckinDate reads the earliest plan_date; null when there is none', async () => {
    const some = morningClient(() => json(200, [{ plan_date: '2026-09-03' }]));
    expect(await some.client.firstCheckinDate()).toEqual({ ok: true, value: '2026-09-03' });
    const url = urlOf(some.fetchFake.mock.calls[0]?.[0]);
    expect(url).toContain(`user_id=eq.${USER_ID}`);
    expect(url).toContain('order=plan_date.asc');
    expect(url).toContain('limit=1');
    expect(await morningClient(() => json(200, [])).client.firstCheckinDate()).toEqual({ ok: true, value: null });
  });

  it('(AC-T44-5) (TC-9) noonCardCounts reads only frozen plans of the user in range and counts card_ids', async () => {
    const { client, fetchFake } = morningClient(() => json(200, [{ plan_date: '2026-11-28', card_ids: [CARD_A, CardIdSchema.parse('00000000-0000-4000-8000-0000000044a2')] }]));
    const r = await client.noonCardCounts(FROM, TO);
    expect(r.ok && [...r.value.entries()]).toEqual([['2026-11-28', 2]]);
    const url = urlOf(fetchFake.mock.calls[0]?.[0]);
    expect(url).toContain(`user_id=eq.${USER_ID}`);
    expect(url).toContain(`plan_date=gte.${FROM}`);
    expect(url).toContain(`plan_date=lte.${TO}`);
    expect(url).toContain('noon_prepared_at=not.is.null');
  });

  it('(AC-T44-5) (TC-9) a read error comes back as an AppError and a malformed row as an error, never an exception', async () => {
    const failed = morningClient(() => json(500, { error: { kind: 'db_failed', message: 'boom', retryable: true } }));
    for (const r of [await failed.client.listCheckinsBetween(FROM, TO), await failed.client.countCardsByState(), await failed.client.firstCheckinDate(), await failed.client.noonCardCounts(FROM, TO)]) {
      expect(!r.ok && r.error.kind).toBe('db_failed');
    }
    const bad = morningClient(() => json(200, [{ plan_date: 'x', slot: 'dawn', step: 's', status: 'opened', recorded_at: 'x', state: 'nope', card_ids: 'x' }]));
    for (const r of [await bad.client.listCheckinsBetween(FROM, TO), await bad.client.countCardsByState(), await bad.client.firstCheckinDate(), await bad.client.noonCardCounts(FROM, TO)]) {
      expect(r.ok).toBe(false);
    }
  });

  it('(AC-T44-5) (TC-9) with no session every method answers unauthenticated and sends nothing', async () => {
    const fetchFake = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(json(200, [])));
    const client = createSupabaseApiClient(fakeAuth(), { fetch: fetchFake, getAccessToken: () => Promise.resolve('fake-token') }, { restUrl: REST });
    for (const r of [await client.listCheckinsBetween(FROM, TO), await client.countCardsByState(), await client.firstCheckinDate(), await client.noonCardCounts(FROM, TO)]) {
      expect(!r.ok && r.error.kind).toBe('unauthenticated');
    }
    expect(fetchFake).not.toHaveBeenCalled();
  });

  it('(AC-T44-5) (TC-9) the four methods use only the injected fetch, never the global fetch', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const { client, fetchFake } = morningClient(() => json(200, []));
    await client.listCheckinsBetween(FROM, TO);
    await client.countCardsByState();
    await client.firstCheckinDate();
    await client.noonCardCounts(FROM, TO);
    expect(fetchFake).toHaveBeenCalledTimes(4);
    expect(globalFetch).not.toHaveBeenCalled();
    globalFetch.mockRestore();
  });
});

describe('supabase api client: resume methods (T-036)', () => {
  const QID = '00000000-0000-4000-8000-0000000036a1';
  const created = {
    questions: [{ id: QID, category: 'intro', text: 'Tell me about yourself please now', citedExperience: 'x' }],
    meta: { llmModel: 'gemini-3.5-flash-lite', provider: 'gemini' },
  };
  const upload = {
    storagePath: StoragePathSchema.parse(`${USER_ID}/resume/abc.pdf`),
    redactedText: 'redacted text',
    originalFilename: 'resume.pdf',
    piiRemoved: { phone: 1, email: 0, address: 0 },
  };

  function resumeClient(respond: (url: string, init: RequestInit | undefined) => Response, bucket?: ResumeBucketTarget) {
    const fetchFake = vi.fn<typeof globalThis.fetch>((input, init) => Promise.resolve(respond(urlOf(input), init)));
    const auth = fakeAuth({ getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID, email: 'a@example.com' } } }, error: null })) });
    const client = createSupabaseApiClient(
      auth,
      { fetch: fetchFake, getAccessToken: () => Promise.resolve('fake-token') },
      { functionsUrl: FUNCTIONS, restUrl: REST, publishableKey: 'pk-fake', ...(bucket === undefined ? {} : { resumeBucket: bucket }) },
    );
    return { client, fetchFake };
  }

  it('(AC-T36-13) (TC-16) createResume and deleteResume use only the injected fetch and token, never the global fetch', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const { client, fetchFake } = resumeClient((_url, init) => (init?.method === 'DELETE' ? json(200, { deleted: true }) : json(200, created)));
    const made = await client.createResume(upload);
    const removed = await client.deleteResume();
    expect(made.ok && made.value.questions[0]?.id).toBe(QID);
    expect(removed).toEqual({ ok: true, value: null });
    expect(fetchFake).toHaveBeenCalledTimes(2);
    const [url, init] = fetchFake.mock.calls[0] ?? [];
    expect(url).toBe(`${FUNCTIONS}/resume`);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fake-token');
    expect(fetchFake.mock.calls[1]?.[1]?.method).toBe('DELETE');
    expect(globalFetch).not.toHaveBeenCalled();
    globalFetch.mockRestore();
  });

  it('(AC-T36-10) (TC-12) the POST body has only the four fields of ResumeUploadSchema', async () => {
    const { client, fetchFake } = resumeClient(() => json(200, created));
    await client.createResume(upload);
    const sent = fetchFake.mock.calls[0]?.[1]?.body;
    const body = JSON.parse(typeof sent === 'string' ? sent : '{}') as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['originalFilename', 'piiRemoved', 'redactedText', 'storagePath']);
  });

  it('(AC-T36-8) a failed generation keeps its error kind; a failed delete is db_failed', async () => {
    const timeout = { error: { kind: 'timeout', provider: 'gemini', capability: 'llm', message: 'slow', retryable: true } };
    const failed = await resumeClient(() => json(504, timeout)).client.createResume(upload);
    expect(!failed.ok && failed.error.kind).toBe('timeout');
    const del = await resumeClient(() => json(500, { error: { kind: 'db_failed', message: 'x', retryable: true } })).client.deleteResume();
    expect(!del.ok && del.error.kind).toBe('db_failed');
  });

  it('(AC-T36-8) uploadResumeFile puts the file under <user_id>/resume/<uuid>.<ext>; any storage failure is storage_failed', async () => {
    const uploaded: string[] = [];
    const okBucket: ResumeBucketTarget = {
      upload: (path) => {
        uploaded.push(path);
        return Promise.resolve({ data: {}, error: null });
      },
      remove: () => Promise.resolve({ data: [], error: null }),
    };
    const good = await resumeClient(() => json(200, {}), okBucket).client.uploadResumeFile(new Blob(['x']), 'docx');
    expect(good.ok && good.value).toMatch(new RegExp(`^${USER_ID}/resume/[0-9a-f-]{36}\\.docx$`));
    expect(uploaded).toHaveLength(1);

    const badBucket: ResumeBucketTarget = {
      upload: () => Promise.resolve({ data: null, error: { message: 'boom' } }),
      remove: () => Promise.reject(new Error('boom')),
    };
    const { client } = resumeClient(() => json(200, {}), badBucket);
    const up = await client.uploadResumeFile(new Blob(['x']), 'pdf');
    expect(!up.ok && up.error).toMatchObject({ kind: 'storage_failed', op: 'upload' });
    const rm = await client.removeResumeFile(StoragePathSchema.parse(`${USER_ID}/resume/abc.pdf`));
    expect(!rm.ok && rm.error).toMatchObject({ kind: 'storage_failed', op: 'delete' });
  });

  it('(AC-T36-9) getResume reads resume and the non-retired resume questions with the user token; no resume → null', async () => {
    const { client, fetchFake } = resumeClient((url) =>
      url.includes('/resume?')
        ? json(200, [{ file_name: 'resume.pdf', pii_removed: { phone: 2, email: 1, address: 0 }, uploaded_at: '2026-12-03T04:00:00.123456+00:00' }])
        : json(200, [{ id: QID, category: 'intro', text: 'Tell me about yourself please now', cited_experience: 'x' }]),
    );
    const view = await client.getResume();
    expect(view.ok && view.value?.fileName).toBe('resume.pdf');
    expect(view.ok && view.value?.questions[0]?.citedExperience).toBe('x');
    expect(urlOf(fetchFake.mock.calls[1]?.[0])).toContain('retired=eq.false');
    const none = await resumeClient(() => json(200, [])).client.getResume();
    expect(none).toEqual({ ok: true, value: null });
  });

  it('(AC-T36-13) (TC-16) the test factory has defaults for the new methods: internal and "not stubbed:"', async () => {
    const results = await Promise.all([
      makeTestApiClient().getResume(),
      makeTestApiClient().deleteResume(),
      makeTestApiClient().createResume(upload),
      makeTestApiClient().uploadResumeFile(new Blob(['x']), 'pdf'),
      makeTestApiClient().removeResumeFile(StoragePathSchema.parse(`${USER_ID}/resume/abc.pdf`)),
    ]);
    for (const r of results) {
      expect(!r.ok && r.error.kind).toBe('internal');
      expect(!r.ok && r.error.message).toMatch(/^not stubbed:/);
    }
  });
});

describe('supabase api client: card methods (T-027a)', () => {
  const CID = CardIdSchema.parse(CARD_ID);
  const card = {
    id: CARD_ID,
    chunk: 'take ownership',
    meaningZh: null,
    exampleEn: null,
    synonyms: [],
    sourceSentence: null,
    sourceType: 'manual',
    schedule: { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null },
    priorityNew: false,
    ttsPath: null,
    generatedBy: null,
    createdAt: '2026-11-29T00:00:00.000Z',
    masteredAt: null,
  };
  const errorBody = (kind: string, extra: Record<string, unknown> = {}) => ({ error: { kind, message: kind, retryable: false, ...extra } });

  it('(AC-T27-15) (TC-12) createCard posts to /cards and parses { card, alreadyCollected }', async () => {
    const { client, fetchFake } = noonClient(() => json(200, { card, alreadyCollected: true }));
    const r = await client.createCard({ chunk: 'take ownership', sourceType: 'manual' });
    expect(r.ok && r.value.alreadyCollected).toBe(true);
    expect(r.ok && r.value.card.id).toBe(CARD_ID);
    const [url, init] = fetchFake.mock.calls[0] ?? [];
    expect(url).toBe(`${FUNCTIONS}/cards`);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ chunk: 'take ownership', sourceType: 'manual' }));
  });

  it('(AC-T27-15) (TC-12) lookupSelection posts to /cards/lookup and parses the meaning and meta', async () => {
    const { client, fetchFake } = noonClient(() => json(200, { meaningZh: '負責', meta: { llmModel: 'gemini-3.5-flash-lite', provider: 'gemini' } }));
    const r = await client.lookupSelection({ selection: 'ownership', sentence: 'We take ownership.' });
    expect(r.ok && r.value.meaningZh).toBe('負責');
    expect(fetchFake.mock.calls[0]?.[0]).toBe(`${FUNCTIONS}/cards/lookup`);
  });

  it('(AC-T27-15) (TC-12) enrichCard posts to /cards/<id>/enrich and parses the card', async () => {
    const { client, fetchFake } = noonClient(() => json(200, card));
    const r = await client.enrichCard(CID);
    expect(r.ok && r.value.id).toBe(CARD_ID);
    expect(fetchFake.mock.calls[0]?.[0]).toBe(`${FUNCTIONS}/cards/${CARD_ID}/enrich`);
    expect(fetchFake.mock.calls[0]?.[1]?.method).toBe('POST');
  });

  it('(AC-T27-15) (TC-12) 400, 404 and an unexpected body map to AppError results', async () => {
    const bad = noonClient(() => json(400, errorBody('validation', { issues: [{ path: 'chunk', message: 'bad' }] })));
    const r1 = await bad.client.createCard({ chunk: 'take ownership', sourceType: 'manual' });
    expect(!r1.ok && r1.error.kind).toBe('validation');
    const missing = noonClient(() => json(404, errorBody('not_found')));
    const r2 = await missing.client.enrichCard(CID);
    expect(!r2.ok && r2.error).toMatchObject({ kind: 'not_found', entity: 'card' });
    const odd = noonClient(() => json(200, { nope: 1 }));
    expect((await odd.client.createCard({ chunk: 'take ownership', sourceType: 'manual' })).ok).toBe(false);
    expect((await odd.client.lookupSelection({ selection: 'a', sentence: 'b' })).ok).toBe(false);
    expect((await odd.client.enrichCard(CID)).ok).toBe(false);
  });

  it('(AC-T27-15) (TC-12) makeTestApiClient: the three new methods are not stubbed by default', async () => {
    const results = await Promise.all([
      makeTestApiClient().createCard({ chunk: 'take ownership', sourceType: 'manual' }),
      makeTestApiClient().lookupSelection({ selection: 'a', sentence: 'b' }),
      makeTestApiClient().enrichCard(CID),
    ]);
    const names = ['createCard', 'lookupSelection', 'enrichCard'];
    results.forEach((r, i) => {
      expect(!r.ok && r.error).toEqual({ kind: 'internal', message: `not stubbed: ${names[i] ?? ''}` });
    });
  });
});

describe('supabase api client: add-card methods (T-034)', () => {
  const MANUAL_ROW = {
    id: CARD_ID,
    chunk: 'ramp up',
    meaning_zh: '加速',
    example_en: null,
    synonyms: [],
    source_sentence: null,
    source_type: 'manual',
    state: 'collected',
    correct_count: 0,
    interval_step: 0,
    due_date: null,
    priority_new: false,
    tts_path: null,
    generated_by: null,
    created_at: '2026-11-01T00:00:00+00:00',
    mastered_at: null,
  };
  const ndjson = (lines: readonly string[], split: readonly number[] = []): Response => {
    const text = lines.map((l) => `${l}\n`).join('');
    const parts: string[] = [];
    let from = 0;
    for (const at of split) {
      parts.push(text.slice(from, at));
      from = at;
    }
    parts.push(text.slice(from));
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const p of parts) controller.enqueue(encoder.encode(p));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
  };
  const L1 = '{"type":"chunk","chunk":"ramp up","meaningZh":"加速"}';
  const L2 = '{"type":"example","en":"We need to ramp up quickly.","zh":"我們要快速上手。"}';
  const L3 = '{"type":"synonyms","items":["get up to speed","onboard"]}';
  const LD = '{"type":"done","meta":{"llmModel":"gemini-3.5-flash-lite"}}';
  const collect = async (client: ReturnType<typeof noonClient>['client'], signal = new AbortController().signal) => {
    const out: { type: string; kind?: string }[] = [];
    for await (const e of client.generateCard('ramp up', signal)) out.push(e.type === 'error' ? { type: e.type, kind: e.error.kind } : { type: e.type });
    return out;
  };

  it('(AC-T34-13) (TC-15) listRecentManualCards uses only the injected fetch and token (global fetch 0 calls) and asks for manual cards, newest first', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const seen: string[] = [];
    const { client, fetchFake } = noonClient((url) => {
      seen.push(url);
      return json(200, [MANUAL_ROW]);
    });
    const r = await client.listRecentManualCards(5);
    expect(r.ok && r.value.map((c) => c.chunk)).toEqual(['ramp up']);
    expect(fetchFake).toHaveBeenCalledTimes(1);
    const init = fetchFake.mock.calls[0]?.[1];
    expect(seen[0]).toContain('source_type=eq.manual');
    expect(seen[0]).toContain('order=created_at.desc');
    expect(seen[0]).toContain('limit=5');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer fake-token', apikey: 'pk-fake' });
    expect(globalFetch).not.toHaveBeenCalled();
    globalFetch.mockRestore();
  });

  it('(AC-T34-13) (TC-15) makeTestApiClient: listRecentManualCards is not stubbed by default (internal, "not stubbed:")', async () => {
    const r = await makeTestApiClient().listRecentManualCards(5);
    expect(!r.ok && r.error.kind).toBe('internal');
    expect(!r.ok && r.error.message).toContain('not stubbed:');
    const events = [];
    for await (const e of makeTestApiClient().generateCard('x', new AbortController().signal)) events.push(e);
    expect(events).toHaveLength(1);
    expect(events[0]?.type === 'error' && events[0].error.message).toContain('not stubbed:');
  });

  it('(AC-T34-13) (TC-15) generateCard posts {input} with the injected fetch and token, and yields each NDJSON line even when a line is split across reads', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const { client, fetchFake } = noonClient(() => ndjson([L1, L2, L3, LD], [10, 70, 71]));
    const events = await collect(client);
    expect(events.map((e) => e.type)).toEqual(['chunk', 'example', 'synonyms', 'done']);
    const [url, init] = fetchFake.mock.calls[0] ?? [];
    expect(url).toBe(`${FUNCTIONS}/cards/generate`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer fake-token', apikey: 'pk-fake' });
    expect(JSON.parse(typeof init?.body === 'string' ? init.body : '')).toEqual({ input: 'ramp up' });
    expect(globalFetch).not.toHaveBeenCalled();
    globalFetch.mockRestore();
  });

  it('(AC-T34-13) (TC-15) generateCard turns no token, an HTTP error body, a dropped network and an early end into one error event', async () => {
    const none = noonClient(() => json(200, {}), null);
    expect(await collect(none.client)).toEqual([{ type: 'error', kind: 'unauthenticated' }]);
    expect(none.fetchFake).not.toHaveBeenCalled();
    const quota = noonClient(() => json(429, { error: { kind: 'quota_exhausted', message: 'q', retryable: true, provider: 'gemini', capability: 'llm' } }));
    expect(await collect(quota.client)).toEqual([{ type: 'error', kind: 'quota_exhausted' }]);
    const down = createSupabaseApiClient(fakeAuth(), { fetch: () => Promise.reject(new Error('offline')), getAccessToken: () => Promise.resolve('t') }, { functionsUrl: FUNCTIONS });
    expect(await collect(down)).toEqual([{ type: 'error', kind: 'internal' }]);
    const early = noonClient(() => ndjson([L1]));
    expect(await collect(early.client)).toEqual([{ type: 'chunk' }, { type: 'error', kind: 'internal' }]);
  });

  it('(AC-T34-13) (TC-15) generateCard stops without an event once the signal is aborted', async () => {
    const controller = new AbortController();
    const { client } = noonClient(() => ndjson([L1, L2, L3, LD]));
    controller.abort();
    expect(await collect(client, controller.signal)).toEqual([]);
  });
});

describe('supabase api client: growth and practice-log methods (T-045)', () => {
  const DAY = PlanDateSchema.parse('2026-11-26');
  const ANSWER_FIRST = AnswerIdSchema.parse('00000000-0000-4000-8000-0000000045a1');
  const ANSWER_RETELL = AnswerIdSchema.parse('00000000-0000-4000-8000-0000000045a2');
  const QUESTION = '00000000-0000-4000-a000-0000000045b1';
  const AUDIO_PATH = `${USER_ID}/evening/00000000-0000-4000-8000-0000000045c1.webm`;

  const weekRow = (monday: string, over: Record<string, unknown> = {}) => ({
    week_start: monday,
    mastered_new: 2,
    mastered_cumulative: 10,
    first_answer_count: 3,
    pause_filler_per_minute: 4.5,
    pause_filler_count_avg: 8.2,
    wpm_avg: 120,
    no_script_chunk_targets: 8,
    no_script_chunk_spoken: 5,
    no_script_chunk_spoken_rate: 0.625,
    ...over,
  });
  /** 週一日期：2026-11-23 往前每週一個，共 `n` 個。 */
  const mondays = (n: number): string[] =>
    Array.from({ length: n }, (_, i) => {
      const r = addDays(PlanDateSchema.parse('2026-11-23'), -7 * i);
      return r.ok ? r.value : '';
    });

  it('(AC-T45-1) (TC-1) listWeeklyMetrics returns the last 12 rows by weekStart ascending and asks for the signed-in user', async () => {
    const shuffled = [...mondays(15)].sort((a, b) => (a.slice(-2) < b.slice(-2) ? 1 : -1)).map((m) => weekRow(m));
    const { client, fetchFake } = morningClient(() => json(200, shuffled));
    const r = await client.listWeeklyMetrics();
    expect(r.ok).toBe(true);
    const weeks = r.ok ? r.value.map((w) => w.weekStart) : [];
    expect(weeks).toHaveLength(12);
    expect(weeks).toEqual([...mondays(12)].reverse());
    expect(r.ok && r.value[11]?.pauseFillerCountAvg).toBe(8.2);
    const url = urlOf(fetchFake.mock.calls[0]?.[0]);
    expect(url).toContain('/weekly_metric?');
    expect(url).toContain(`user_id=eq.${USER_ID}`);
    expect(url).toContain('limit=12');
  });

  it('(AC-T45-1) (TC-1) a bad row (masteredNew -1) is an internal error, never silently skipped; fewer than 12 rows keep their count', async () => {
    const rows = mondays(15).map((m, i) => weekRow(m, i === 4 ? { mastered_new: -1 } : {}));
    const bad = await morningClient(() => json(200, rows)).client.listWeeklyMetrics();
    expect(!bad.ok && bad.error.kind).toBe('internal');
    const few = await morningClient(() => json(200, mondays(5).map((m) => weekRow(m)))).client.listWeeklyMetrics();
    expect(few.ok && few.value).toHaveLength(5);
    const nulls = await morningClient(() => json(200, [weekRow('2026-11-23', { pause_filler_count_avg: null, no_script_chunk_spoken_rate: null })])).client.listWeeklyMetrics();
    expect(nulls.ok && nulls.value[0]?.noScriptChunkSpokenRate).toBeNull();
  });

  const respondLog = (url: string): Response => {
    if (url.includes('/slot_checkin?')) {
      return json(200, [
        { plan_date: DAY, slot: 'morning', step: 'reading', status: 'completed', recorded_at: `${DAY}T00:00:00+00:00` },
        { plan_date: DAY, slot: 'morning', step: 'shadowing', status: 'skipped', recorded_at: `${DAY}T00:10:00+00:00` },
        { plan_date: DAY, slot: 'noon', step: 'slot', status: 'opened', recorded_at: `${DAY}T04:30:00+00:00` },
        { plan_date: DAY, slot: 'noon', step: 'cards', status: 'completed', recorded_at: `${DAY}T04:42:00+00:00` },
        { plan_date: DAY, slot: 'evening', step: 'first_answer', status: 'completed', recorded_at: `${DAY}T12:40:00+00:00` },
      ]);
    }
    if (url.includes('/evening_answer?')) {
      return json(200, [
        { id: ANSWER_FIRST, question_id: QUESTION, kind: 'first', created_at: `${DAY}T12:30:00+00:00`, pause_count: 3, filler_count: 6, chunk_target_count: null, chunk_full_hit_count: null, audio_path: AUDIO_PATH },
        { id: ANSWER_RETELL, question_id: QUESTION, kind: 'no_script', created_at: `${DAY}T12:50:00+00:00`, pause_count: null, filler_count: null, chunk_target_count: 3, chunk_full_hit_count: 2, audio_path: null },
      ]);
    }
    if (url.includes('/shadow_attempt?')) {
      return json(200, [
        { plan_date: DAY, item_index: 0, accuracy: 0.6, speed_ratio: 1.2, created_at: `${DAY}T00:20:00+00:00` },
        { plan_date: DAY, item_index: 0, accuracy: 0.8, speed_ratio: 1, created_at: `${DAY}T00:21:00+00:00` },
        { plan_date: DAY, item_index: 1, accuracy: 0.9, speed_ratio: 0.8, created_at: `${DAY}T00:22:00+00:00` },
      ]);
    }
    if (url.includes('/daily_plan?')) return json(200, [{ plan_date: DAY, actual_category: 'ai' }]);
    if (url.includes('/card_review?')) return json(200, Array.from({ length: 25 }, () => ({ review_date: DAY })));
    if (url.includes('/question?')) return json(200, [{ id: QUESTION, text: 'Describe a disagreement.' }]);
    return json(404, {});
  };

  it('(AC-T45-5) (TC-5) listPracticeLog builds the five rows of a day from the five tables, using each step’s last data and its check-in status', async () => {
    const { client, fetchFake } = morningClient(respondLog);
    const r = await client.listPracticeLog(PlanDateSchema.parse('2026-11-20'), DAY);
    expect(r.ok && r.value.map((d) => d.planDate)).toEqual([DAY]);
    const rows = r.ok ? (r.value[0]?.rows ?? []) : [];
    expect(rows.map((row) => [row.step, row.status])).toEqual([
      ['reading', 'completed'],
      ['shadowing', 'skipped'],
      ['cards', 'completed'],
      ['first_answer', 'completed'],
      ['no_script', null],
    ]);
    expect(rows[0]?.summary).toEqual({ category: 'ai' });
    const shadow = rows[1];
    const shadowSummary = shadow?.step === 'shadowing' ? shadow.summary : null;
    expect(shadowSummary?.accuracy).toBeCloseTo(0.85, 5);
    expect(shadowSummary?.speedRatio).toBeCloseTo(0.9, 5);
    expect(rows[2]?.summary).toEqual({ cardCount: 25, minutes: 12 });
    expect(rows[3]?.summary).toEqual({ answerId: ANSWER_FIRST, question: 'Describe a disagreement.', pauseFillerCount: 9, textOnly: false });
    expect(rows[4]?.summary).toEqual({ answerId: ANSWER_RETELL, spoken: 2, targets: 3, textOnly: true });
    const urls = fetchFake.mock.calls.map((c) => urlOf(c[0]));
    expect(urls.every((u) => !u.includes('user_id=eq.') || u.includes(`user_id=eq.${USER_ID}`))).toBe(true);
    expect(urls.some((u) => u.includes('/slot_checkin?') && u.includes('plan_date=gte.2026-11-20') && u.includes(`plan_date=lte.${DAY}`))).toBe(true);
    expect(urls.some((u) => u.includes('/evening_answer?') && u.includes('created_at=gte.2026-11-20T00:00:00%2B08:00') && u.includes('created_at=lt.2026-11-27T00:00:00%2B08:00'))).toBe(true);
  });

  it('(AC-T45-5) (TC-5) a skipped step shows with no data, and a day with nothing is not returned', async () => {
    const skippedOnly = (url: string): Response =>
      url.includes('/slot_checkin?')
        ? json(200, [{ plan_date: DAY, slot: 'evening', step: 'no_script', status: 'skipped', recorded_at: `${DAY}T13:00:00+00:00` }])
        : json(200, []);
    const r = await morningClient(skippedOnly).client.listPracticeLog(DAY, DAY);
    expect(r.ok && r.value[0]?.rows).toEqual([{ slot: 'evening', step: 'no_script', status: 'skipped', summary: { answerId: null, spoken: null, targets: null, textOnly: false } }]);
    const empty = await morningClient(() => json(200, [])).client.listPracticeLog(DAY, DAY);
    expect(empty).toEqual({ ok: true, value: [] });
  });

  it('(AC-T45-8) (TC-8) getEveningAnswer parses the diagnosis, marks and the pauses from word_timings (> 2 s)', async () => {
    const row = {
      id: ANSWER_FIRST,
      question_id: QUESTION,
      kind: 'first',
      transcript: 'um I pushed back',
      word_timings: [
        { word: 'um', startMs: 0, endMs: 300, confidence: null },
        { word: 'I', startMs: 3000, endMs: 3200, confidence: null },
        { word: 'pushed', startMs: 3300, endMs: 3600, confidence: null },
        { word: 'back', startMs: 3700, endMs: 4000, confidence: null },
      ],
      pause_count: 1,
      filler_count: 1,
      wpm: 128,
      diagnosis: {
        marks: [{ type: 'filler', span: { start: 0, end: 1 }, suggestion: null }],
        senior: [{ text: 'I pushed back on it.', source: null }],
        stats: { pause_count: 1, filler_count: 1, wpm: 128 },
      },
      upgrade_chunks: [{ chunk: 'pushed back on', meaning_zh: '反對', example_en: 'x', senior_index: 0 }, { chunk: 'a b', meaning_zh: 'x', example_en: 'x', senior_index: 0 }, { chunk: 'c d', meaning_zh: 'x', example_en: 'x', senior_index: 0 }],
      chunk_hits: null,
      llm_model: 'gemini-3.5-flash-lite',
      stt_provider: 'groq',
      audio_path: AUDIO_PATH,
      audio_expires_at: '2027-02-24T12:30:00+00:00',
      created_at: '2026-11-26T12:30:00+00:00',
    };
    const { client, fetchFake } = morningClient((url) => (url.includes('/question?') ? json(200, [{ text: 'Describe a disagreement.' }]) : json(200, [row])));
    const r = await client.getEveningAnswer(ANSWER_FIRST);
    expect(r.ok && r.value).toMatchObject({
      id: ANSWER_FIRST,
      kind: 'first',
      planDate: '2026-11-26',
      question: 'Describe a disagreement.',
      words: ['um', 'I', 'pushed', 'back'],
      pauseAfter: [0],
      pauseCount: 1,
      fillerCount: 1,
      sttProvider: 'groq',
      llmModel: 'gemini-3.5-flash-lite',
      audioPath: AUDIO_PATH,
      hits: null,
    });
    expect(urlOf(fetchFake.mock.calls[0]?.[0])).toContain(`id=eq.${ANSWER_FIRST}`);
    expect(urlOf(fetchFake.mock.calls[0]?.[0])).toContain(`user_id=eq.${USER_ID}`);
    const missing = await morningClient(() => json(200, [])).client.getEveningAnswer(ANSWER_FIRST);
    expect(!missing.ok && missing.error.kind).toBe('not_found');
    const malformed = await morningClient((url) => (url.includes('/question?') ? json(200, [{ text: 'q' }]) : json(200, [{ ...row, diagnosis: { marks: 'x' } }]))).client.getEveningAnswer(ANSWER_FIRST);
    expect(!malformed.ok && malformed.error.kind).toBe('internal');
  });

  const SIGNED = '/object/sign/audio/path?token=abc';

  it('(AC-T45-11) (TC-11) audioSignedUrl signs through the injected fetch with the injected token and never touches the global fetch', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const { client, fetchFake } = morningClient(() => json(200, { signedURL: SIGNED }));
    const r = await client.audioSignedUrl(StoragePathSchema.parse(AUDIO_PATH));
    expect(r).toEqual({ ok: true, value: `http://127.0.0.1:54321/storage/v1${SIGNED}` });
    const [input, init] = fetchFake.mock.calls[0] ?? [];
    expect(urlOf(input)).toBe(`http://127.0.0.1:54321/storage/v1/object/sign/audio/${AUDIO_PATH}`);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ expiresIn: 3600 }));
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fake-token');
    expect(globalFetch).not.toHaveBeenCalled();
    globalFetch.mockRestore();
  });

  it('(AC-T45-11) (TC-11) every audioSignedUrl failure (HTTP error, bad body, no token, network) is storage_failed with op sign', async () => {
    const path = StoragePathSchema.parse(AUDIO_PATH);
    const failing = [
      await morningClient(() => json(404, { error: 'Object not found' })).client.audioSignedUrl(path),
      await morningClient(() => json(200, { nope: true })).client.audioSignedUrl(path),
      await createSupabaseApiClient(fakeAuth(), { fetch: vi.fn(), getAccessToken: () => Promise.resolve(null) }).audioSignedUrl(path),
      await createSupabaseApiClient(fakeAuth(), { fetch: () => Promise.reject(new Error('offline')), getAccessToken: () => Promise.resolve('t') }).audioSignedUrl(path),
    ];
    for (const r of failing) expect(!r.ok && r.error).toMatchObject({ kind: 'storage_failed', op: 'sign' });
  });

  it('(AC-T45-11) (TC-11) the test factory leaves the four new methods unstubbed: internal with not stubbed:', async () => {
    const client = makeTestApiClient();
    const results = [await client.listWeeklyMetrics(), await client.listPracticeLog(DAY, DAY), await client.getEveningAnswer(ANSWER_FIRST), await client.audioSignedUrl(StoragePathSchema.parse(AUDIO_PATH))];
    for (const r of results) {
      expect(!r.ok && r.error.kind).toBe('internal');
      expect(!r.ok && r.error.message.startsWith('not stubbed:')).toBe(true);
    }
  });
});
