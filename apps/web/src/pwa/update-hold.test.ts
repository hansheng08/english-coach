import { describe, expect, it, vi } from 'vitest';
import { holdUpdatePrompt, shouldShowUpdatePrompt, watchForUpdate } from './update';
import type { RegisterSW } from './update';

function fakeRegister(): { register: RegisterSW; notify: () => void; updateSW: ReturnType<typeof vi.fn> } {
  const updateSW = vi.fn<(reload?: boolean) => Promise<void>>(() => Promise.resolve());
  let refresh: (() => void) | undefined;
  const register: RegisterSW = (options) => {
    refresh = options.onNeedRefresh;
    return updateSW;
  };
  return {
    register,
    updateSW,
    notify: () => {
      refresh?.();
    },
  };
}

describe('holdUpdatePrompt', () => {
  it('(AC-T29-14) (TC-28) counts holds and ignores repeated releases', () => {
    expect(shouldShowUpdatePrompt()).toBe(true);
    const a = holdUpdatePrompt();
    const b = holdUpdatePrompt();
    expect(shouldShowUpdatePrompt()).toBe(false);
    a();
    a();
    expect(shouldShowUpdatePrompt()).toBe(false);
    b();
    expect(shouldShowUpdatePrompt()).toBe(true);
    b();
    expect(shouldShowUpdatePrompt()).toBe(true);
  });

  it('(AC-T29-15) (TC-29) defers notices during a hold and shows once with the latest apply on release', async () => {
    const { register, notify, updateSW } = fakeRegister();
    const onNeedUpdate = vi.fn<(apply: () => Promise<void>) => void>();
    watchForUpdate(onNeedUpdate, register);
    const release = holdUpdatePrompt();
    notify();
    notify();
    expect(onNeedUpdate).toHaveBeenCalledTimes(0);
    release();
    expect(onNeedUpdate).toHaveBeenCalledTimes(1);
    const apply = onNeedUpdate.mock.calls[0]?.[0];
    expect(apply).toBeDefined();
    await apply?.();
    expect(updateSW).toHaveBeenCalledWith(true);
    release();
    expect(onNeedUpdate).toHaveBeenCalledTimes(1);
  });

  it('(AC-T29-15) (TC-30) no notice during a hold means no call on release; without a hold every notice calls', () => {
    const { register, notify } = fakeRegister();
    const onNeedUpdate = vi.fn<(apply: () => Promise<void>) => void>();
    watchForUpdate(onNeedUpdate, register);
    holdUpdatePrompt()();
    expect(onNeedUpdate).toHaveBeenCalledTimes(0);
    notify();
    notify();
    expect(onNeedUpdate).toHaveBeenCalledTimes(2);
  });
});
