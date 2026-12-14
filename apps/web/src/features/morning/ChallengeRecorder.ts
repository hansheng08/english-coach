// 跟讀闖關的瀏覽器錄音接線（T-031）：把 T-029 的 `createRecorder` 接到真的麥克風、AudioContext 與 worklet。
// 只有 `features/morning/Challenge*` 可以 import T-029 的 recorder／wav／worklet-url（boundary.test.ts TC-31）。
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { createRecorder } from '../../audio/recorder';
import type { Recorder, RecorderDeps, RecorderState } from '../../audio/recorder';
import { PCM_CAPTURE_WORKLET_URL } from '../../audio/worklet-url';
import { holdUpdatePrompt } from '../../pwa/update';

/** 與 `audio/pcm-capture.worklet.ts` 的 `PCM_CAPTURE_NAME` 相同；那個檔會呼叫 `registerProcessor`，不能在主執行緒 import。 */
const WORKLET_NAME = 'pcm-capture';

/** 正式環境：真的麥克風、AudioContext、AudioWorkletNode；錄音中暫緩顯示新版卡片。 */
export function browserRecorderDeps(): RecorderDeps {
  return {
    getUserMedia: (c) => window.navigator.mediaDevices.getUserMedia(c),
    createContext: () => new AudioContext(),
    createNode: (ctx) => new AudioWorkletNode(ctx as AudioContext, WORKLET_NAME),
    workletUrl: PCM_CAPTURE_WORKLET_URL,
    holdUpdate: holdUpdatePrompt,
  };
}

/** 一個頁面一個錄音器：離開頁面時先 `cancel()`，停軌道、關 AudioContext、釋放更新提示。`deps` 只給測試換掉瀏覽器物件。 */
export function useChallengeRecorder(deps: RecorderDeps | undefined): { readonly recorder: Recorder; readonly state: RecorderState } {
  const ref = useRef<Recorder | null>(null);
  ref.current ??= createRecorder(deps ?? browserRecorderDeps());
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
