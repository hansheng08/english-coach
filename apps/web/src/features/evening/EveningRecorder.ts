// 晚上錄音的瀏覽器接線（T-039）：把 T-037b 的 `createEveningRecorder` 接到真的麥克風、MediaRecorder 與 IndexedDB。
// 只有 `features/evening/Evening*` 可以 import `audio/evening-*` 與 `storage/pending-recordings`（boundary.test.ts、evening-boundary.test.ts）。
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { Result } from '@english-coach/contracts';
import { createEveningRecorder } from '../../audio/evening-recorder';
import type { EveningMediaRecorder, EveningRecorder, EveningRecorderDeps } from '../../audio/evening-recorder';
import { openPendingRecordingStore } from '../../storage/pending-recordings';
import type { PendingRecordingStore, StoreError } from '../../storage/pending-recordings';
import { holdUpdatePrompt } from '../../pwa/update';

// 型別從 `EveningRecorder` 推出來：`audio/recorder`（T-029 跟讀錄音器）只有 `features/morning/Challenge*` 可以 import。
export type EveningRecorderState = ReturnType<EveningRecorder['getState']>;
export type EveningRecordError = Extract<Awaited<ReturnType<EveningRecorder['start']>>, { readonly ok: false }>['error'];

/** 頁面用到的瀏覽器物件；測試整組換掉。 */
export type EveningBrowserDeps = {
  readonly recorder: EveningRecorderDeps;
  readonly openStore: () => Promise<Result<PendingRecordingStore, StoreError>>;
  /** 每次錄音一個新的 `uploadId`（T-037b 決定 7）。 */
  readonly newUploadId: () => string;
  /** 存進 IndexedDB 的 `createdAt`。 */
  readonly nowIso: () => string;
};

/** 正式環境：真的麥克風、MediaRecorder、計時器；錄音中暫緩顯示新版卡片。 */
export function browserEveningDeps(): EveningBrowserDeps {
  return {
    recorder: {
      getUserMedia: (c) => window.navigator.mediaDevices.getUserMedia(c),
      createMediaRecorder: (stream, options): EveningMediaRecorder => new MediaRecorder(stream as MediaStream, options),
      isTypeSupported: (mime) => typeof MediaRecorder === 'function' && MediaRecorder.isTypeSupported(mime),
      now: () => window.performance.now(),
      schedule: (ms, run) => {
        const id = window.setTimeout(run, ms);
        return () => {
          window.clearTimeout(id);
        };
      },
      holdUpdate: holdUpdatePrompt,
    },
    openStore: () => openPendingRecordingStore(window.indexedDB),
    newUploadId: () => window.crypto.randomUUID(),
    nowIso: () => new Date().toISOString(),
  };
}

/** 一個頁面一個錄音器：離開頁面時先 `cancel()`，停軌道、釋放更新提示；不送出。 */
export function useEveningRecorder(deps: EveningRecorderDeps): { readonly recorder: EveningRecorder; readonly state: EveningRecorderState } {
  const ref = useRef<EveningRecorder | null>(null);
  ref.current ??= createEveningRecorder(deps);
  const recorder = ref.current;
  const subscribe = useCallback((onChange: () => void) => recorder.subscribe(onChange), [recorder]);
  const getState = useCallback(() => recorder.getState(), [recorder]);
  const state = useSyncExternalStore(subscribe, getState);
  useEffect(
    () => () => {
      recorder.cancel();
    },
    [recorder],
  );
  return { recorder, state };
}
