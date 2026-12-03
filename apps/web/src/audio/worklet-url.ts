// 只負責取得 worklet 檔的網址（Vite 的 ?worker&url）；recorder.ts 與測試不 import 這個檔，網址由 RecorderDeps.workletUrl 傳入。
import workletUrl from './pcm-capture.worklet.ts?worker&url';

export const PCM_CAPTURE_WORKLET_URL: string = workletUrl;
