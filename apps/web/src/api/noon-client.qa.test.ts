// @vitest-environment jsdom
import { CardIdSchema, err, PlanDateSchema } from '@english-coach/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApi } from './mock';
import { createSupabaseApiClient } from './supabase';
import type { AuthLike } from './supabase';
import { makeTestApiClient } from './test/fakes';

// QA probes for T-033 ApiClient methods (AC-T33-12, AC-T33-13, AC-T33-6). Low-entropy fakes.

const TODAY = PlanDateSchema.parse('2026-11-29');
const CARD = CardIdSchema.parse('00000000-0000-4000-8000-000000000001');
const FUNCTIONS = 'https://qa-project.supabase.co/functions/v1/api';

function fakeAuth(): AuthLike {
  return {
    getSession: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe('T-033 QA ApiClient noon methods', () => {
  it('(QA-15) (AC-T33-12) (TC-15) un-overridden factory methods for the six new names return internal with not stubbed:', async () => {
    const client = makeTestApiClient();
    const planToday = await client.planToday?.();
    const listCards = await client.listCards?.([CARD]);
    const listReviewed = await client.listReviewedCardIds?.(TODAY);
    const srs = await client.getSrsSettings?.();
    const review = await client.review?.({ cardId: CARD, mode: 'A', rating: 'fast' });
    const checkin = await client.checkin?.({ planDate: TODAY, slot: 'noon', step: 'slot', status: 'opened' });
    for (const [name, result] of [
      ['planToday', planToday],
      ['listCards', listCards],
      ['listReviewedCardIds', listReviewed],
      ['getSrsSettings', srs],
      ['review', review],
      ['checkin', checkin],
    ] as const) {
      expect(result, name).toBeDefined();
      expect(result?.ok, name).toBe(false);
      if (result !== undefined && !result.ok) {
        expect(result.error.kind).toBe('internal');
        expect(result.error.message).toContain(`not stubbed: ${name}`);
      }
    }
  });

  it('(QA-16) (AC-T33-12) (TC-15) mock default is 25 cards, empty is 0, ?noon=short is 18 with 14 due and 4 new, and fetch is never called', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new Error('network')));
    vi.stubGlobal('fetch', fetchImpl);
    const def = createMockApi('');
    const empty = createMockApi('?scenario=empty');
    const short = createMockApi('?noon=short');
    const defPlan = await def.client.planToday?.();
    const emptyPlan = await empty.client.planToday?.();
    const shortPlan = await short.client.planToday?.();
    expect(defPlan?.ok && defPlan.value.status === 'ready' ? defPlan.value.cardIds : []).toHaveLength(25);
    expect(emptyPlan?.ok && emptyPlan.value.status === 'ready' ? emptyPlan.value.cardIds : []).toHaveLength(0);
    const shortIds = shortPlan?.ok && shortPlan.value.status === 'ready' ? shortPlan.value.cardIds : [];
    expect(shortIds).toHaveLength(18);
    const shortCards = await short.client.listCards?.(shortIds);
    expect(shortCards?.ok).toBe(true);
    if (shortCards?.ok) {
      expect(shortCards.value.filter((c) => c.schedule.dueDate !== null)).toHaveLength(14);
      expect(shortCards.value.filter((c) => c.schedule.dueDate === null)).toHaveLength(4);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('(QA-17) (AC-T33-13) (TC-16) supabase review posts to /reviews with the injected token and never calls global fetch', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: { kind: 'conflict', message: 'already', retryable: false } }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    const globalFetch = vi.fn(() => Promise.reject(new Error('network')));
    vi.stubGlobal('fetch', globalFetch);
    const client = createSupabaseApiClient(
      fakeAuth(),
      { fetch: fetchImpl, getAccessToken: vi.fn(() => Promise.resolve('k-qa-secret-qa-secret-qa-secret')) },
      { functionsUrl: FUNCTIONS },
    );
    const result = await client.review?.({ cardId: CARD, mode: 'A', rating: 'hesitant' });
    expect(result).toEqual(err({ kind: 'conflict', entity: 'card', message: 'already' }));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls).toHaveLength(1);
    const first = fetchImpl.mock.calls[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    expect(first[0]).toBe(`${FUNCTIONS}/reviews`);
    expect(first[1]?.method).toBe('POST');
    const rawHeaders = first[1]?.headers;
    const headerList: [string, string][] = [];
    if (rawHeaders instanceof Headers) {
      rawHeaders.forEach((value, key) => {
        headerList.push([key, value]);
      });
    } else if (Array.isArray(rawHeaders)) {
      headerList.push(...rawHeaders);
    } else if (rawHeaders !== undefined) {
      for (const [key, value] of Object.entries(rawHeaders)) {
        if (typeof value === 'string') headerList.push([key, value]);
      }
    }
    expect(new Headers(headerList).get('Authorization')).toBe('Bearer k-qa-secret-qa-secret-qa-secret');
    const body = first[1]?.body;
    expect(typeof body).toBe('string');
    expect(JSON.parse(typeof body === 'string' ? body : '{}')).toEqual({ cardId: CARD, mode: 'A', rating: 'hesitant' });
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('(QA-20) (AC-T33-6) (TC-9) mock review writes the card id into sessionStorage so a new client still lists it', async () => {
    window.sessionStorage.clear();
    const first = createMockApi('');
    const plan = await first.client.planToday?.();
    const ids = plan?.ok && plan.value.status === 'ready' ? plan.value.cardIds : [];
    const cardId = ids[0];
    expect(cardId).toBeDefined();
    if (cardId === undefined) return;
    const done = await first.client.review?.({ cardId, mode: 'A', rating: 'fast' });
    expect(done?.ok).toBe(true);
    const stored: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (key === null || !key.startsWith('ec-mock-reviewed:')) continue;
      const raw = window.sessionStorage.getItem(key);
      const parsed: unknown = raw === null ? [] : JSON.parse(raw);
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (typeof item === 'string') stored.push(item);
      }
    }
    expect(stored).toContain(cardId);
    const reloaded = createMockApi('');
    const reviewed = await reloaded.client.listReviewedCardIds?.(
      plan?.ok ? plan.value.planDate : PlanDateSchema.parse('2026-11-29'),
    );
    expect(reviewed).toEqual({ ok: true, value: [cardId] });
  });
});
