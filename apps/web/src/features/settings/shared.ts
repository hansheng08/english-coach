import type { AppError, Result, SettingsPatch, SettingsResponse } from '@english-coach/contracts';
import { useEffect, useRef, useState } from 'react';

/** 設定頁各區共用的存檔函式：成功時頁面已用回應取代本地狀態（AC-T20-11）。 */
export type SaveSettings = (patch: SettingsPatch) => Promise<Result<SettingsResponse, AppError>>;

/** 「✓ 已儲存」顯示 3 秒（AC-T20-11）。 */
export const SAVED_FLAG_MS = 3000;

export function useSavedFlag(): { readonly saved: boolean; readonly flash: () => void } {
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const flash = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    setSaved(true);
    timer.current = setTimeout(() => {
      setSaved(false);
    }, SAVED_FLAG_MS);
  };
  return { saved, flash };
}

/** 失敗原因（畫面文字；不含伺服器訊息原文以外的內部細節）。 */
export function describeError(e: AppError): string {
  if (e.kind === 'validation') {
    return e.issues.length === 0 ? '有欄位不符合規則。' : `有欄位不符合規則：${e.issues.map((i) => i.message).join('；')}`;
  }
  if (e.kind === 'unauthenticated') return '登入已失效，請重新登入。';
  return `沒有存成功，請稍後再試。（${e.kind}）`;
}
