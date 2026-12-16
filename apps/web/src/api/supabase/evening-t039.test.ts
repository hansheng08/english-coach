import { AnswerIdSchema, CardIdSchema, PlanDateSchema } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createSupabaseApiClient } from './index';
import type { AuthLike } from './index';

const USER_ID = '8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31';
const FUNCTIONS = 'https://x.test/functions/v1/api';
const REST = 'https://x.test/rest/v1';
const TODAY = PlanDateSchema.parse('2026-11-29'); // 週日
const ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');
const CARD_A = CardIdSchema.parse('00000000-0000-4000-8000-00000000000a');
const CARD_B = CardIdSchema.parse('00000000-0000-4000-8000-00000000000b');

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function setup(respond: (url: string, init: RequestInit | undefined) => Response) {
  const fetchFake = vi.fn<typeof globalThis.fetch>((input, init) =>
    Promise.resolve(respond(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init)),
  );
  const auth: AuthLike = {
    getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID, email: 'a@example.com' } } }, error: null })),
    signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  };
  const client = createSupabaseApiClient(auth, { fetch: fetchFake, getAccessToken: () => Promise.resolve('fake-token') }, { functionsUrl: FUNCTIONS, restUrl: REST, publishableKey: 'pk-fake' });
  const urls = (): string[] => fetchFake.mock.calls.map(([input]) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url));
  return { client, fetchFake, urls };
}

const cardRow = (id: string, chunk: string, state: string, step: number) => ({
  id,
  chunk,
  meaning_zh: '意思',
  example_en: null,
  synonyms: [],
  source_sentence: null,
  source_type: 'manual',
  state,
  correct_count: state === 'collected' ? 0 : 2,
  interval_step: step,
  due_date: state === 'collected' || state === 'mastered' ? null : TODAY,
  priority_new: false,
  tts_path: null,
  generated_by: null,
  created_at: '2026-11-01T00:00:00+00:00',
  mastered_at: null,
});

describe('supabase api client: evening methods (T-039)', () => {
  it('(AC-T39-4) (TC-3) diagnoseEveningAnswer POSTs to /evening/answers/:id/diagnose with no body and parses the response', async () => {
    const body = {
      answerId: ANSWER_ID,
      transcript: 'hello there',
      words: ['hello', 'there'],
      diagnosis: {
        marks: [],
        senior: [{ text: 'Hello there.', source: { start: 0, end: 2 } }],
        upgrade_chunks: [
          { chunk: 'say hello', meaning_zh: '打招呼', example_en: 'I say hello.', senior_index: 0 },
          { chunk: 'greet people', meaning_zh: '問候', example_en: 'I greet people.', senior_index: 0 },
          { chunk: 'break the ice', meaning_zh: '破冰', example_en: 'It breaks the ice.', senior_index: 0 },
        ],
        stats: { pause_count: 1, filler_count: 0, wpm: 80 },
      },
      meta: { llmModel: 'gemini-3.5-flash-lite' },
    };
    const { client, fetchFake } = setup(() => json(200, body));
    const r = await client.diagnoseEveningAnswer(ANSWER_ID);
    expect(r.ok && r.value.answerId).toBe(ANSWER_ID);
    const [url, init] = fetchFake.mock.calls[0] ?? [];
    expect(url).toBe(`${FUNCTIONS}/evening/answers/${ANSWER_ID}/diagnose`);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBeUndefined();
  });

  it('(AC-T39-4) (TC-3) diagnoseEveningAnswer turns a bad shape into internal, and keeps the server error kinds', async () => {
    const bad = await setup(() => json(200, { answerId: 'x' })).client.diagnoseEveningAnswer(ANSWER_ID);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error.kind).toBe('internal');
    const quota = await setup(() => json(429, { error: { kind: 'quota_exhausted', provider: 'gemini', capability: 'llm', message: 'x', retryable: false } })).client.diagnoseEveningAnswer(ANSWER_ID);
    expect(!quota.ok && quota.error.kind).toBe('quota_exhausted');
  });

  it('(AC-T39-1) (TC-1) listEveningHintSources reads today\'s reviews, the cards, and skips the fallback query when 3 were reviewed today', async () => {
    const rows = [CARD_A, CARD_B, '00000000-0000-4000-8000-00000000000c'].map((card_id, i) => ({
      card_id,
      reviewed_at: `2026-11-29T0${String(i)}:00:00+00:00`,
      state_after: i === 0 ? 'reviewing' : 'learning',
    }));
    const { client, urls } = setup((url) =>
      url.includes('/card_review') ? json(200, rows) : json(200, rows.map((r, i) => cardRow(r.card_id, `chunk ${String(i)}`, i === 0 ? 'reviewing' : 'learning', i === 0 ? 1 : 0))),
    );
    const r = await client.listEveningHintSources(TODAY);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.reviewedToday.map((c) => [c.chunk, c.state, c.intervalStep])).toEqual([
      ['chunk 0', 'reviewing', 1],
      ['chunk 1', 'learning', 0],
      ['chunk 2', 'learning', 0],
    ]);
    expect(r.value.reviewedToday[0]?.reviewedAtMs).toBe(Date.parse('2026-11-29T00:00:00+00:00'));
    expect(r.value.reviewingFallback).toEqual([]);
    expect(r.value.states.get(CARD_A)).toBe('reviewing');
    const all = urls();
    expect(all).toHaveLength(2);
    expect(all[0]).toContain(`/card_review?select=card_id,reviewed_at,state_after&user_id=eq.${USER_ID}&review_date=eq.${TODAY}`);
    expect(all[1]).toContain('/card?select=*');
    expect(all[1]).toContain(`user_id=eq.${USER_ID}`);
  });

  it('(AC-T39-1) (TC-1) listEveningHintSources fills up from the most recent Reviewing cards when fewer than 3 were reviewed today', async () => {
    const { client, urls } = setup((url) => {
      if (url.includes('state_after=eq.reviewing')) {
        return json(200, [
          { card_id: CARD_B, review_date: '2026-11-28' },
          { card_id: CARD_B, review_date: '2026-11-20' },
          { card_id: CARD_A, review_date: '2026-11-27' },
        ]);
      }
      if (url.includes('/card_review')) return json(200, []);
      return json(200, [cardRow(CARD_A, 'chunk a', 'reviewing', 2), cardRow(CARD_B, 'chunk b', 'mastered', 3)]);
    });
    const r = await client.listEveningHintSources(TODAY);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.reviewedToday).toEqual([]);
    // CARD_B 現在是 Mastered，不算 Reviewing 補位；CARD_A 取最近一次評分日期。
    expect(r.value.reviewingFallback).toEqual([{ cardId: CARD_A, chunk: 'chunk a', intervalStep: 2, lastReviewedDate: '2026-11-27' }]);
    expect(urls()[1]).toContain(`user_id=eq.${USER_ID}&state_after=eq.reviewing&order=reviewed_at.desc&limit=`);
  });

  it('(AC-T39-1) (TC-1) listEveningHintSources with no review at all asks only the two review queries and no card', async () => {
    const { client, urls } = setup(() => json(200, []));
    const r = await client.listEveningHintSources(TODAY);
    expect(r).toEqual({ ok: true, value: { reviewedToday: [], reviewingFallback: [], states: new Map() } });
    expect(urls()).toHaveLength(2);
  });

  it('(AC-T39-1) (TC-1) listEveningHintSources rejects a malformed review row', async () => {
    const r = await setup(() => json(200, [{ card_id: 'x', reviewed_at: 'now', state_after: 'weird' }])).client.listEveningHintSources(TODAY);
    expect(!r.ok && r.error.kind).toBe('internal');
  });

  it('(AC-T39-6) (TC-5) findEveningFirstAnswer asks for the first-kind row inside the Taipei day, newest first, and parses it', async () => {
    const { client, urls } = setup(() => json(200, [{ id: ANSWER_ID, status: 'failed', failure: { step: 'stt' } }]));
    const r = await client.findEveningFirstAnswer(TODAY);
    expect(r).toEqual({ ok: true, value: { id: ANSWER_ID, status: 'failed', failure: { step: 'stt' } } });
    const url = urls()[0] ?? '';
    expect(url).toContain(`/evening_answer?select=id,status,failure&user_id=eq.${USER_ID}&kind=eq.first`);
    expect(url).toContain('created_at=gte.2026-11-29T00:00:00%2B08:00');
    expect(url).toContain('created_at=lt.2026-11-30T00:00:00%2B08:00');
    expect(url).toContain('order=created_at.desc&limit=1');
  });

  it('(AC-T39-6) (TC-5) findEveningFirstAnswer: no row → null, a null failure stays null, a bad status is an error', async () => {
    const none = await setup(() => json(200, [])).client.findEveningFirstAnswer(TODAY);
    expect(none).toEqual({ ok: true, value: null });
    const diagnosed = await setup(() => json(200, [{ id: ANSWER_ID, status: 'diagnosed', failure: null }])).client.findEveningFirstAnswer(TODAY);
    expect(diagnosed).toEqual({ ok: true, value: { id: ANSWER_ID, status: 'diagnosed', failure: null } });
    const bad = await setup(() => json(200, [{ id: ANSWER_ID, status: 'weird', failure: null }])).client.findEveningFirstAnswer(TODAY);
    expect(bad.ok).toBe(false);
  });

  it('(AC-T39-5) (TC-4) lastWeekEveningAverages reads the previous Monday–Sunday (Taipei), only first answers with all three stats', async () => {
    const { client, urls } = setup(() => json(200, []));
    // 2026-11-29 是週日：上一個台北週是 11/16（一）到 11/22（日）；本週是 11/23～11/29。
    await client.lastWeekEveningAverages(TODAY);
    const url = urls()[0] ?? '';
    expect(url).toContain(`user_id=eq.${USER_ID}&kind=eq.first`);
    expect(url).toContain('pause_count=not.is.null&filler_count=not.is.null&wpm=not.is.null');
    expect(url).toContain('created_at=gte.2026-11-16T00:00:00%2B08:00');
    expect(url).toContain('created_at=lt.2026-11-23T00:00:00%2B08:00');
    urls().length = 0;
    // 週一當天：本週一就是今天，上週是 11/16～11/22。
    await client.lastWeekEveningAverages(PlanDateSchema.parse('2026-11-30'));
    const monday = urls()[1] ?? '';
    expect(monday).toContain('created_at=gte.2026-11-23T00:00:00%2B08:00');
    expect(monday).toContain('created_at=lt.2026-11-30T00:00:00%2B08:00');
  });

  it('(AC-T39-5) (TC-4) lastWeekEveningAverages averages each stat separately; no rows → all null', async () => {
    const rows = [
      { pause_count: 4, filler_count: 10, wpm: 90 },
      { pause_count: 7, filler_count: 5, wpm: 100.5 },
    ];
    const avg = await setup(() => json(200, rows)).client.lastWeekEveningAverages(TODAY);
    expect(avg).toEqual({ ok: true, value: { pauseCount: 5.5, fillerCount: 7.5, wpm: 95.25 } });
    const empty = await setup(() => json(200, [])).client.lastWeekEveningAverages(TODAY);
    expect(empty).toEqual({ ok: true, value: { pauseCount: null, fillerCount: null, wpm: null } });
    const bad = await setup(() => json(200, [{ pause_count: 'x', filler_count: 1, wpm: 1 }])).client.lastWeekEveningAverages(TODAY);
    expect(bad.ok).toBe(false);
  });
});
