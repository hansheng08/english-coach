// @vitest-environment jsdom
import { err, ok } from '@english-coach/contracts';
import type { AppError, DailyPlan, NoonToday } from '@english-coach/contracts';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { useNoonList } from './useNoonList';
import { noonFailed, noonPending, noonReady, okResult, planReady, TODAY } from './test/helpers';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

type Plan = NonNullable<ApiClient['planToday']>;
const unavailable: AppError = { kind: 'unavailable', provider: 'gemini', capability: 'llm', message: 'x' };

function setup(planToday: Plan, noonToday: ApiClient['noonToday'], enabled = true) {
  const plan = vi.fn<Plan>(planToday);
  const noon = vi.fn<ApiClient['noonToday']>(noonToday);
  const runtime = makeTestApiRuntime({ client: { planToday: plan, noonToday: noon } });
  const wrapper = ({ children }: { readonly children: ReactNode }) => <ApiProvider runtime={runtime}>{children}</ApiProvider>;
  const view = renderHook(() => useNoonList(enabled), { wrapper });
  return { view, plan, noon };
}

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const failedPlan: DailyPlan = { status: 'failed', planDate: TODAY, failure: noonFailed().failure };
const later = (value: NoonToday) => () => okResult(value);

describe('useNoonList: entering', () => {
  it('(AC-T62-2) (TC-3) a ready plan freezes the list from the plan fields and never asks /noon/today', async () => {
    for (const reason of [null, 'llm_batch_failed'] as const) {
      const { view, noon } = setup(() => okResult(planReady(reason, 3)), later(noonPending));
      await flush();
      const state = view.result.current.state;
      expect(state.kind).toBe('frozen');
      if (state.kind === 'frozen') {
        expect(state.list.cardIds).toHaveLength(3);
        expect(state.list.seedRemaining).toBe(7);
        expect(state.list.noonFallbackReason).toBe(reason);
      }
      expect(noon).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it('(AC-T62-2) (TC-4) a failed plan goes straight to noonToday(false), never retry: true', async () => {
    const { view, noon } = setup(() => okResult(failedPlan), later(noonReady()));
    await flush();
    expect(noon.mock.calls).toEqual([[false]]);
    expect(view.result.current.state.kind).toBe('frozen');
  });

  it('(AC-T62-2) (TC-4) a pending plan is asked again every 5 seconds and freezes when it is ready', async () => {
    let calls = 0;
    const { view, noon, plan } = setup(
      () => okResult(++calls < 3 ? ({ status: 'pending', planDate: TODAY } as const) : planReady()),
      later(noonPending),
    );
    await flush();
    expect(plan).toHaveBeenCalledTimes(1);
    await flush(5000);
    expect(plan).toHaveBeenCalledTimes(2);
    await flush(5000);
    expect(view.result.current.state.kind).toBe('frozen');
    expect(noon).not.toHaveBeenCalled();
  });

  it('(AC-T62-2) (TC-4) a plan that stays pending for 180 seconds takes the failed path', async () => {
    const { noon, plan } = setup(() => okResult({ status: 'pending', planDate: TODAY } as const), later(noonReady()));
    await flush(179_000);
    expect(noon).not.toHaveBeenCalled();
    await flush(1000);
    expect(plan).toHaveBeenCalledTimes(37);
    expect(noon.mock.calls).toEqual([[false]]);
  });

  it('(AC-T62-2) (TC-5) request errors become the error state with the original error', async () => {
    const a = setup(() => Promise.resolve(err(unavailable)), later(noonPending));
    await flush();
    expect(a.view.result.current.state).toEqual({ kind: 'error', error: unavailable });
    const unauthenticated: AppError = { kind: 'unauthenticated', message: 'x' };
    const b = setup(() => okResult(failedPlan), () => Promise.resolve(err(unauthenticated)));
    await flush();
    expect(b.view.result.current.state).toEqual({ kind: 'error', error: unauthenticated });
  });

  it('(AC-T62-2) enabled = false sends nothing and stays checking', async () => {
    const { view, plan, noon } = setup(() => okResult(planReady()), later(noonReady()), false);
    await flush(10_000);
    expect(view.result.current.state.kind).toBe('checking');
    expect(plan).not.toHaveBeenCalled();
    expect(noon).not.toHaveBeenCalled();
  });

  it('(AC-T62-2) retry() in the error state re-enters the flow without sending retry: true', async () => {
    let first = true;
    const { view, plan, noon } = setup(() => {
      const answer = first ? Promise.resolve(err(unavailable)) : okResult(planReady());
      first = false;
      return answer;
    }, later(noonPending));
    await flush();
    expect(view.result.current.state.kind).toBe('error');
    act(() => {
      view.result.current.retry();
    });
    await flush();
    expect(plan).toHaveBeenCalledTimes(2);
    expect(view.result.current.state.kind).toBe('frozen');
    expect(noon).not.toHaveBeenCalled();
  });
});

describe('useNoonList: checking', () => {
  it('(AC-T62-3) (TC-6) ready freezes, failed carries that failure, pending waits', async () => {
    const ready = setup(() => okResult(failedPlan), later(noonReady('no_consent')));
    await flush();
    const state = ready.view.result.current.state;
    expect(state.kind === 'frozen' && state.list.noonFallbackReason).toBe('no_consent');

    for (const kind of ['plan_not_ready', 'db_failed'] as const) {
      const failed = setup(() => okResult(failedPlan), later(noonFailed({ error: { kind, message: 'x', retryable: true } })));
      await flush();
      const s = failed.view.result.current.state;
      expect(s.kind === 'failed' && s.failure.error.kind).toBe(kind);
    }

    const pending = setup(() => okResult(failedPlan), later(noonPending));
    await flush();
    expect(pending.view.result.current.state.kind).toBe('waiting');
  });

  it('(AC-T62-3) (TC-7) polls every 3 seconds with retry: false and switches as soon as the list is ready', async () => {
    let n = 0;
    const { view, noon } = setup(
      () => okResult(failedPlan),
      () => okResult(++n < 4 ? noonPending : noonReady()),
    );
    await flush();
    expect(noon).toHaveBeenCalledTimes(1);
    expect(view.result.current.state.kind).toBe('waiting');
    await flush(3000);
    expect(noon).toHaveBeenCalledTimes(2);
    await flush(3000);
    expect(noon).toHaveBeenCalledTimes(3);
    await flush(3000);
    expect(view.result.current.state.kind).toBe('frozen');
    expect(noon.mock.calls.every(([retry]) => !retry)).toBe(true);
    act(() => {
      view.result.current.retry();
    });
    expect(noon).toHaveBeenCalledTimes(4);
  });

  it('(AC-T62-3) (TC-7) a failed answer while polling shows that failure', async () => {
    let n = 0;
    const { view } = setup(
      () => okResult(failedPlan),
      () => okResult(++n < 3 ? noonPending : noonFailed({ error: { kind: 'db_failed', message: 'x', retryable: true }, step: 'save' })),
    );
    await flush(6000);
    const state = view.result.current.state;
    expect(state.kind === 'failed' && state.failure.error.kind).toBe('db_failed');
  });

  it('(AC-T62-3) (TC-7) 180 seconds of pending becomes a synthetic noon plan_not_ready failure; no retry while waiting', async () => {
    const { view, noon } = setup(() => okResult(failedPlan), later(noonPending));
    await flush(1000);
    expect(view.result.current.state.kind).toBe('waiting');
    act(() => {
      view.result.current.retry();
    });
    expect(noon).toHaveBeenCalledTimes(1);
    await flush(180_000);
    const state = view.result.current.state;
    expect(state.kind).toBe('failed');
    if (state.kind === 'failed') {
      expect(state.failure.step).toBe('noon');
      expect(state.failure.error.kind).toBe('plan_not_ready');
      expect(state.failure.error.retryable).toBe(true);
      expect(state.failure.timeout_sec).toBeNull();
    }
    expect(noon.mock.calls.every(([retry]) => !retry)).toBe(true);
  });
});

describe('useNoonList: retry', () => {
  const failedFirst = (then: ApiClient['noonToday']) => {
    let first = true;
    return (retry: boolean, signal?: AbortSignal) => {
      if (first && !retry) {
        first = false;
        return okResult(noonFailed());
      }
      return then(retry, signal);
    };
  };

  it('(AC-T62-4) (TC-8) retry() sends one noonToday(true), shows retrying while waiting, and a second press adds no request', async () => {
    let release: (value: NoonToday) => void = () => undefined;
    const slow = new Promise<NoonToday>((resolve) => {
      release = resolve;
    });
    const { view, noon } = setup(() => okResult(failedPlan), failedFirst(() => slow.then((v) => ok(v))));
    await flush();
    expect(view.result.current.state.kind).toBe('failed');
    act(() => {
      view.result.current.retry();
      view.result.current.retry();
    });
    expect(view.result.current.state.kind).toBe('retrying');
    act(() => {
      view.result.current.retry();
    });
    expect(noon.mock.calls.filter(([retry]) => retry)).toHaveLength(1);
    release(noonReady());
    await flush();
    expect(view.result.current.state.kind).toBe('frozen');
  });

  it('(AC-T62-4) (TC-8) a failed retry carries the new failure', async () => {
    const { view } = setup(
      () => okResult(failedPlan),
      failedFirst(() => okResult(noonFailed({ step: 'save', error: { kind: 'db_failed', message: 'x', retryable: true } }))),
    );
    await flush();
    act(() => {
      view.result.current.retry();
    });
    await flush();
    const state = view.result.current.state;
    expect(state.kind === 'failed' && state.failure.error.kind).toBe('db_failed');
  });

  it('(AC-T62-4) (TC-8) a pending retry polls like the check, with retry: false', async () => {
    let n = 0;
    const { view, noon } = setup(
      () => okResult(failedPlan),
      failedFirst((retry) => okResult(retry ? noonPending : ++n < 2 ? noonPending : noonReady())),
    );
    await flush();
    act(() => {
      view.result.current.retry();
    });
    await flush();
    expect(view.result.current.state.kind).toBe('waiting');
    await flush(6000);
    expect(view.result.current.state.kind).toBe('frozen');
    expect(noon.mock.calls.filter(([retry]) => retry)).toHaveLength(1);
  });

  it('(AC-T62-4) (TC-9) a request with no answer for 170 seconds is aborted and becomes a synthetic failure; retry can be pressed again and again', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const { view, noon } = setup(
      () => okResult(failedPlan),
      failedFirst((_retry, signal) => {
        signals.push(signal);
        return new Promise(() => undefined);
      }),
    );
    await flush();
    for (let i = 1; i <= 5; i += 1) {
      act(() => {
        view.result.current.retry();
      });
      expect(view.result.current.state.kind).toBe('retrying');
      await flush(169_000);
      expect(view.result.current.state.kind).toBe('retrying');
      await flush(1000);
      const state = view.result.current.state;
      expect(state.kind === 'failed' && state.failure.error.kind).toBe('plan_not_ready');
      expect(signals[i - 1]?.aborted).toBe(true);
    }
    expect(noon.mock.calls.filter(([retry]) => retry)).toHaveLength(5);
  });

  it('(AC-T62-4) (TC-9) five failed retries in a row can all be pressed', async () => {
    const { view, noon } = setup(() => okResult(failedPlan), () => okResult(noonFailed()));
    await flush();
    for (let i = 0; i < 5; i += 1) {
      act(() => {
        view.result.current.retry();
      });
      await flush();
      expect(view.result.current.state.kind).toBe('failed');
    }
    expect(noon.mock.calls.filter(([retry]) => retry)).toHaveLength(5);
  });
});
