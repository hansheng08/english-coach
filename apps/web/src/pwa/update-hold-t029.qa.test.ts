// QA probes for T-029 holdUpdatePrompt / watchForUpdate (AC-T29-14, AC-T29-15): overlapping holds, several watchers,
// a notice before the hold, and a second hold cycle after the first flush.
import { describe, expect, it, vi } from 'vitest';
import { holdUpdatePrompt, shouldShowUpdatePrompt, watchForUpdate } from './update';
import type { RegisterSW } from './update';

function watcher(): { notify: () => void; updateSW: ReturnType<typeof vi.fn>; onNeedUpdate: ReturnType<typeof vi.fn> } {
  const updateSW = vi.fn<(reload?: boolean) => Promise<void>>(() => Promise.resolve());
  const onNeedUpdate = vi.fn<(apply: () => Promise<void>) => void>();
  let refresh: (() => void) | undefined;
  const register: RegisterSW = (options) => {
    refresh = options.onNeedRefresh;
    return updateSW;
  };
  watchForUpdate(onNeedUpdate, register);
  return { notify: () => refresh?.(), updateSW, onNeedUpdate };
}

describe('T-029 QA update hold', () => {
  it('(QA-82) (AC-T29-15) with two overlapping holds the deferred notice shows only after the last release, once per watcher', () => {
    const a = watcher();
    const b = watcher();
    const r1 = holdUpdatePrompt();
    a.notify();
    const r2 = holdUpdatePrompt();
    b.notify();
    r1();
    expect(a.onNeedUpdate).toHaveBeenCalledTimes(0);
    expect(b.onNeedUpdate).toHaveBeenCalledTimes(0);
    r2();
    expect(a.onNeedUpdate).toHaveBeenCalledTimes(1);
    expect(b.onNeedUpdate).toHaveBeenCalledTimes(1);
    r2();
    r1();
    expect(a.onNeedUpdate).toHaveBeenCalledTimes(1);
    expect(shouldShowUpdatePrompt()).toBe(true);
  });

  it('(QA-83) (AC-T29-15) a notice shown before the hold is not repeated on release; a second hold cycle defers again and flushes once', () => {
    const w = watcher();
    w.notify();
    expect(w.onNeedUpdate).toHaveBeenCalledTimes(1);
    holdUpdatePrompt()();
    expect(w.onNeedUpdate).toHaveBeenCalledTimes(1);
    const r = holdUpdatePrompt();
    w.notify();
    expect(w.onNeedUpdate).toHaveBeenCalledTimes(1);
    r();
    expect(w.onNeedUpdate).toHaveBeenCalledTimes(2);
    holdUpdatePrompt()();
    expect(w.onNeedUpdate).toHaveBeenCalledTimes(2);
  });

  it('(QA-84) (AC-T29-15) the flushed apply belongs to the latest notice and reloads with updateSW(true)', async () => {
    const w = watcher();
    const r = holdUpdatePrompt();
    w.notify();
    w.notify();
    w.notify();
    r();
    const apply = w.onNeedUpdate.mock.calls[0]?.[0] as (() => Promise<void>) | undefined;
    await apply?.();
    expect(w.updateSW).toHaveBeenCalledTimes(1);
    expect(w.updateSW).toHaveBeenCalledWith(true);
  });
});
