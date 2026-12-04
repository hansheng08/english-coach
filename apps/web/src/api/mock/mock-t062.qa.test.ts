// QA 探針（T-062）：mock 的 ?noon= 新情境（AC-T62-12）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOCK_SCENARIOS, createMockApi } from './index';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('T-062 QA: mock noon variants (AC-T62-12)', () => {
  it('(QA-T62-22) (AC-T62-12) list-failed: planToday and repeated checks stay failed until the first retry; after it plan and list are the same ready list', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { client } = createMockApi('?noon=list-failed');
    for (let i = 0; i < 3; i += 1) {
      const c = await client.noonToday(false);
      expect(c.ok && c.value.status).toBe('failed');
      if (c.ok && c.value.status === 'failed') {
        expect(c.value.failure.step).toBe('noon');
        expect(c.value.failure.error.kind).toBe('plan_not_ready');
      }
    }
    const before = await client.planToday?.();
    expect(before?.ok && before.value.status).toBe('failed');
    const r = await client.noonToday(true);
    expect(r.ok && r.value.status).toBe('ready');
    const plan = await client.planToday?.();
    expect(plan?.ok && plan.value.status).toBe('ready');
    if (r.ok && r.value.status === 'ready' && plan?.ok && plan.value.status === 'ready') {
      expect(r.value.cardIds).toEqual(plan.value.cardIds);
      expect(r.value.cardIds).toHaveLength(25);
      expect(r.value.noonFallbackReason).toBeNull();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('(QA-T62-23) (AC-T62-12) list-pending keeps the plan failed and the list pending; simplified variants come back the same through noonToday', async () => {
    const pending = createMockApi('?noon=list-pending').client;
    const p = await pending.planToday?.();
    expect(p?.ok && p.value.status).toBe('failed');
    for (let i = 0; i < 4; i += 1) {
      const r = await pending.noonToday(i % 2 === 0);
      expect(r.ok && r.value.status).toBe('pending');
    }
    for (const [q, n] of [['?noon=simplified', 25], ['?noon=simplified-short', 12]] as const) {
      const c = createMockApi(q).client;
      const r = await c.noonToday(false);
      expect(r.ok && r.value.status === 'ready' && r.value.cardIds.length).toBe(n);
      expect(r.ok && r.value.status === 'ready' && r.value.noonFallbackReason).toBe('llm_batch_failed');
      const cards = r.ok && r.value.status === 'ready' ? await c.listCards?.(r.value.cardIds) : undefined;
      expect(cards?.ok && cards.value.length).toBe(n);
    }
  });

  it('(QA-T62-24) (AC-T62-12) existing variants keep their behaviour; an unknown ?noon= value is the default 25 with no reason; MOCK_SCENARIOS is unchanged', async () => {
    const empty = await createMockApi('?scenario=empty').client.planToday?.();
    expect(empty?.ok && empty.value.status === 'ready' && empty.value.cardIds.length).toBe(0);
    const pend = await createMockApi('?scenario=prep-pending').client.planToday?.();
    expect(pend?.ok && pend.value.status).toBe('pending');
    const short = await createMockApi('?noon=short').client.planToday?.();
    expect(short?.ok && short.value.status === 'ready' && short.value.cardIds.length).toBe(18);
    const odd = await createMockApi('?noon=bogus').client.planToday?.();
    expect(odd?.ok && odd.value.status === 'ready' && odd.value.cardIds.length).toBe(25);
    expect(odd?.ok && odd.value.status === 'ready' && odd.value.noonFallbackReason).toBeNull();
    expect([...MOCK_SCENARIOS]).toEqual(['default', 'empty', 'error', 'fallback-article', 'prep-pending', 'offline']);
  });
});
