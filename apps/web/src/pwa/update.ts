import { registerServiceWorker } from './register';
import type { RegisterSW } from './register';

export type { RegisterSW };

/** 目前有幾個 hold（錄音中等情況，ARCHITECTURE §9.2）；模組內共用。 */
let holdCount = 0;
/** 每個 watchForUpdate 登記一個「hold 歸零時補顯示」的函式。 */
const releaseListeners = new Set<() => void>();

/**
 * 暫緩顯示「有新版」卡片（錄音中用）。回傳釋放函式，重複呼叫只算一次；最後一個 hold 釋放時，
 * 期間收到過新版通知的 watchForUpdate 會補呼叫 onNeedUpdate 一次。
 */
export function holdUpdatePrompt(): () => void {
  holdCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holdCount -= 1;
    if (holdCount === 0) for (const listener of [...releaseListeners]) listener();
  };
}

/**
 * 「要不要現在顯示新版卡片」的唯一判斷點：有 hold（例如錄音中）就不顯示。
 */
export function shouldShowUpdatePrompt(): boolean {
  return holdCount === 0;
}

/**
 * 有新版（SW 等待中）時呼叫 onNeedUpdate，並交出 apply（重新載入成新版）。不自動重整。
 * hold 期間的通知只記下最新的 apply，最後一個 hold 釋放時補呼叫一次。
 * register 沒傳就用 register.ts 的 registerServiceWorker（不支援 SW 的環境它什麼都不做）。
 */
export function watchForUpdate(onNeedUpdate: (apply: () => Promise<void>) => void, register: RegisterSW = registerServiceWorker): void {
  const deferred: { apply: (() => Promise<void>) | null } = { apply: null };
  const updateSW = register({
    onNeedRefresh() {
      const apply = (): Promise<void> => updateSW(true);
      if (shouldShowUpdatePrompt()) {
        onNeedUpdate(apply);
      } else {
        deferred.apply = apply;
      }
    },
  });
  releaseListeners.add(() => {
    const apply = deferred.apply;
    deferred.apply = null;
    if (apply !== null) onNeedUpdate(apply);
  });
}

/**
 * 只給預覽（mock）建置用：網址帶 ?pwa=update 時，一註冊就當成有新版，讓 E2E 與截圖不用真的換 SW 就能看到卡片。
 * apply 不做事（沒有真的新版可換）。
 */
export const previewUpdateRegister: RegisterSW = (options) => {
  options.onNeedRefresh?.();
  return () => Promise.resolve();
};

/** 只有預覽（mock）建置且網址帶 ?pwa=update 才用 previewUpdateRegister；其餘（含正式建置）一律真的註冊 SW。 */
export function chooseRegister(previewActive: boolean, search: string): RegisterSW {
  return previewActive && new URLSearchParams(search).get('pwa') === 'update' ? previewUpdateRegister : registerServiceWorker;
}
