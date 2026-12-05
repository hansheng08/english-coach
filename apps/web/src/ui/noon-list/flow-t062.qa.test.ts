// QA 探針（T-062）：中午名單流程的邊界與錯誤路徑。只用 fake timers，不寫固定等待。
import { err, ok } from '@english-coach/contracts';
import type { AppError, DailyPlan, NoonToday, Result } from '@english-coach/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestApiClient } from '../../api/test/fakes';
import type { ApiClient } from '../../api/client';
import { startNoonFlow } from './flow';
import type { NoonListState } from './flow';
import { TODAY, noonFailed, noonPending, noonReady, planReady } from './test/helpers';

type NoonFn = (retry: boolean, signal?: AbortSignal) => Promise<Result<NoonToday, AppError>>;

const planFailed: DailyPlan = { ...noonFailed(), planDate: TODAY };
const planPending: DailyPlan = { status: 'pending', planDate: TODAY };
const NOW = new Date('2026-12-03T04:30:00.000Z');

function setup(planToday: () => Promise<Result<DailyPlan, AppError>>, noonToday: NoonFn) {
  const plan = vi.fn(planToday);
  const noon = vi.fn<NoonFn>(noonToday);
  const client: ApiClient = makeTestApiClient({ planToday: plan, noonToday: noon });
  const states: NoonListState[] = [];
  const flow = startNoonFlow(client, (s) => states.push(s));
  const last = (): NoonListState | undefined => states[states.length - 1];
  return { plan, noon, states, flow, last };
}

const okR = <T>(v: T): Promise<Result<T, AppError>> => Promise.resolve(ok(v));
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('T-062 QA: plan polling (AC-T62-2)', () => {
  it('(QA-T62-1) (AC-T62-2) a plan stuck in pending is asked every 5 s and only after 180 s falls back to noonToday(false)', async () => {
    const s = setup(() => okR(planPending), () => okR(noonReady()));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.plan).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(s.plan).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.plan).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(170_000);
    expect(s.noon).not.toHaveBeenCalled();
    expect(s.states).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(s.plan).toHaveBeenCalledTimes(37);
    expect(s.noon).toHaveBeenCalledTimes(1);
    expect(s.noon.mock.calls[0]?.[0]).toBe(false);
    expect(s.last()?.kind).toBe('frozen');
    s.flow.cancel();
  });

  it('(QA-T62-2) (AC-T62-2) an error while the plan is still pending ends in error with that error and never asks noonToday', async () => {
    const unavailable: AppError = { kind: 'unavailable', provider: 'gemini', capability: 'llm', message: 'down' };
    let n = 0;
    const s = setup(() => {
      n += 1;
      return Promise.resolve(n === 1 ? ok(planPending) : err(unavailable));
    }, () => okR(noonReady()));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(s.last()).toEqual({ kind: 'error', error: unavailable });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.plan).toHaveBeenCalledTimes(2);
    expect(s.noon).not.toHaveBeenCalled();
  });

  it('(QA-T62-3) (AC-T62-2) a ready plan freezes exactly the list fields (no status, no article) and never calls noonToday', async () => {
    const s = setup(() => okR(planReady('no_consent', 3)), () => okR(noonReady()));
    await vi.advanceTimersByTimeAsync(0);
    const ready = noonReady('no_consent', 3);
    expect(s.last()).toEqual({
      kind: 'frozen',
      list: { planDate: TODAY, cardIds: ready.cardIds, noonItems: ready.noonItems, seedRemaining: 7, noonFallbackReason: 'no_consent' },
    });
    await vi.advanceTimersByTimeAsync(200_000);
    expect(s.noon).not.toHaveBeenCalled();
    expect(s.plan).toHaveBeenCalledTimes(1);
  });
});

describe('T-062 QA: list polling (AC-T62-3)', () => {
  it('(QA-T62-4) (AC-T62-3) pending polls every 3 s with retry false; still waiting at 179.999 s; synthetic failed exactly at 180 s', async () => {
    const s = setup(() => okR(planFailed), () => okR(noonPending));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.last()).toEqual({ kind: 'waiting' });
    expect(s.noon).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(s.noon).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.noon).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(176_999);
    expect(s.last()).toEqual({ kind: 'waiting' });
    await vi.advanceTimersByTimeAsync(1);
    const last = s.last();
    expect(last?.kind).toBe('failed');
    if (last?.kind !== 'failed') return;
    expect(last.failure.step).toBe('noon');
    expect(last.failure.error.kind).toBe('plan_not_ready');
    expect(last.failure.error.retryable).toBe(true);
    expect(last.failure.timeout_sec).toBeNull();
    expect(Date.parse(last.failure.failed_at)).toBe(NOW.getTime() + 180_000);
    expect(s.noon.mock.calls.every((c) => !c[0])).toBe(true);
    expect(s.states.some((st) => st.kind === 'retrying')).toBe(false);
    const calls = s.noon.mock.calls.length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(s.noon.mock.calls.length).toBe(calls);
  });

  it('(QA-T62-5) (AC-T62-3) an error during polling ends in error and stops polling; a failed answer switches immediately with that failure', async () => {
    const down: AppError = { kind: 'unavailable', provider: 'gemini', capability: 'llm', message: 'down' };
    let n = 0;
    const s = setup(() => okR(planFailed), () => {
      n += 1;
      return Promise.resolve(n < 3 ? ok(noonPending) : err(down));
    });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(s.last()).toEqual({ kind: 'error', error: down });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(s.noon).toHaveBeenCalledTimes(3);

    let m = 0;
    const f = noonFailed({ step: 'cards', error: { kind: 'db_failed', message: 'y', retryable: true } });
    const t = setup(() => okR(planFailed), () => {
      m += 1;
      return okR(m < 2 ? noonPending : f);
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(t.last()).toEqual({ kind: 'failed', failure: f.failure });
  });
});

describe('T-062 QA: retry (AC-T62-4)', () => {
  it('(QA-T62-6) (AC-T62-4) retry only works in failed: checking, waiting, frozen and error ignore it', async () => {
    const pend = setup(() => okR(planFailed), () => okR(noonPending));
    pend.flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    pend.flow.retry();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(pend.noon.mock.calls.some((c) => c[0])).toBe(false);
    pend.flow.cancel();

    const frozen = setup(() => okR(planReady()), () => okR(noonReady()));
    await vi.advanceTimersByTimeAsync(0);
    frozen.flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(frozen.noon).not.toHaveBeenCalled();

    const errored = setup(() => Promise.resolve(err<AppError>({ kind: 'unavailable', provider: 'gemini', capability: 'llm', message: 'x' })), () => okR(noonReady()));
    await vi.advanceTimersByTimeAsync(0);
    errored.flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(errored.noon).not.toHaveBeenCalled();
  });

  it('(QA-T62-7) (AC-T62-4) retrying waits 170 s: still retrying at 169.999 s, then the request is aborted and a synthetic failed lets the user retry again', async () => {
    let n = 0;
    const s = setup(() => okR(planFailed), () => {
      n += 1;
      return n === 1 ? okR(noonFailed()) : never();
    });
    await vi.advanceTimersByTimeAsync(0);
    s.flow.retry();
    s.flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.last()).toEqual({ kind: 'retrying' });
    expect(s.noon).toHaveBeenCalledTimes(2);
    const signal = s.noon.mock.calls[1]?.[1];
    expect(s.noon.mock.calls[1]?.[0]).toBe(true);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(169_999);
    expect(s.last()).toEqual({ kind: 'retrying' });
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    const last = s.last();
    expect(last?.kind === 'failed' && last.failure.step).toBe('noon');
    expect(last?.kind === 'failed' && last.failure.error.kind).toBe('plan_not_ready');
    expect(last?.kind === 'failed' && last.failure.timeout_sec).toBeNull();
    s.flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.noon).toHaveBeenCalledTimes(3);
    expect(s.noon.mock.calls[2]?.[0]).toBe(true);
    s.flow.cancel();
  });

  it('(QA-T62-8) (AC-T62-4) retry answering pending goes retrying → waiting and polls with retry false; ready then freezes', async () => {
    let n = 0;
    const s = setup(() => okR(planFailed), (retry) => {
      n += 1;
      if (n === 1) return okR(noonFailed());
      if (retry) return okR(noonPending);
      return okR(n < 4 ? noonPending : noonReady('llm_batch_failed'));
    });
    await vi.advanceTimersByTimeAsync(0);
    s.flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.states.map((x) => x.kind)).toEqual(['failed', 'retrying', 'waiting']);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(s.noon.mock.calls.map((c) => c[0])).toEqual([false, true, false, false]);
    const last = s.last();
    expect(last?.kind === 'frozen' && last.list.noonFallbackReason).toBe('llm_batch_failed');
  });

  it('(QA-T62-9) (AC-T62-4) retry answering failed replaces the reason; an error answer becomes error; no limit after 6 failures', async () => {
    let n = 0;
    const s = setup(() => okR(planFailed), () => {
      n += 1;
      return okR(noonFailed({ timeout_sec: n }));
    });
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 6; i += 1) {
      s.flow.retry();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(s.noon).toHaveBeenCalledTimes(7);
    const last = s.last();
    expect(last?.kind === 'failed' && last.failure.timeout_sec).toBe(7);

    const down: AppError = { kind: 'unauthenticated', message: 'gone' };
    let m = 0;
    const t = setup(() => okR(planFailed), () => {
      m += 1;
      return m === 1 ? okR(noonFailed()) : Promise.resolve(err(down));
    });
    await vi.advanceTimersByTimeAsync(0);
    t.flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.last()).toEqual({ kind: 'error', error: down });
  });

  it('(QA-T62-10) (AC-T62-4) cancel stops polling, aborts an in-flight retry and emits nothing afterwards', async () => {
    let n = 0;
    const s = setup(() => okR(planFailed), () => {
      n += 1;
      return n === 1 ? okR(noonFailed()) : never();
    });
    await vi.advanceTimersByTimeAsync(0);
    s.flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    const signal = s.noon.mock.calls[1]?.[1];
    const count = s.states.length;
    s.flow.cancel();
    expect(signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(s.states.length).toBe(count);

    const p = setup(() => okR(planFailed), () => okR(noonPending));
    await vi.advanceTimersByTimeAsync(3_000);
    p.flow.cancel();
    const calls = p.noon.mock.calls.length;
    const emitted = p.states.length;
    await vi.advanceTimersByTimeAsync(200_000);
    expect(p.noon.mock.calls.length).toBe(calls);
    expect(p.states.length).toBe(emitted);
  });
});
