import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppError, CreateCardRequest, PlanFailure } from '@english-coach/contracts';
import { useApi } from '../../api';
import { planFailureMessage } from '../../ui/error-messages';

/** 「＋ 收錄」的狀態（語塊 sheet、查詢列、小卡共用；`morning.md` 增補 §2）。 */
export type CollectState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'done'; readonly chunk: string; readonly meaningZh: string | null }
  | { readonly kind: 'dup'; readonly chunk: string }
  | { readonly kind: 'error'; readonly reason: string };

const UNEXPECTED = '發生未預期的錯誤。';

const isOffline = (): boolean => !window.navigator.onLine;

/** 失敗原因表（增補 §2）；`unauthenticated` 不顯示（回 `null`）。 */
export function collectReason(error: AppError): string | null {
  if (isOffline()) return '需要連網才能收錄。';
  switch (error.kind) {
    case 'unauthenticated':
      return null;
    case 'db_failed':
      return '伺服器暫時存不了資料。';
    default:
      return UNEXPECTED;
  }
}

/** 查詢失敗的原因句（與 `prep.md` §4 同一套）；句尾有句號。 */
export function lookupReason(error: AppError, timeoutSec: number | null = null): string {
  const body: PlanFailure['error'] = {
    kind: error.kind,
    message: error.message,
    retryable: false,
    ...('provider' in error ? { provider: error.provider, capability: error.capability } : {}),
    ...('retryAfterSec' in error && typeof error.retryAfterSec === 'number' ? { retryAfterSec: error.retryAfterSec } : {}),
    ...('reason' in error ? { reason: error.reason } : {}),
  };
  const text = planFailureMessage({ step: 'internal', error: body, timeout_sec: timeoutSec, failed_at: '1970-01-01T00:00:00.000Z' });
  // 中英文交界補一個半形空格（「Gemini 的免費額度」）。
  return text.replace(/([一-鿿])([A-Za-z])/gu, '$1 $2').replace(/([A-Za-z])([一-鿿])/gu, '$1 $2');
}

/** 送出就算，失敗不擋、不顯示（enrich 在背景跑，增補 §2）。 */
function fireAndForget(p: Promise<unknown>): void {
  void p.then(() => undefined, () => undefined);
}

/**
 * 建卡流程：`createCard` →（新建）立刻 `enrichCard`、不等；（重複）不 enrich。
 * `onSettled(chunk)` 在新建或重複收藏成功時呼叫（語塊要變實線、清單加「已收錄」）。
 */
export function useCollect(onSettled: (chunk: string) => void): {
  readonly state: CollectState;
  readonly run: (req: CreateCardRequest) => void;
  readonly reset: () => void;
} {
  const { client } = useApi();
  const [state, setState] = useState<CollectState>({ kind: 'idle' });
  const busy = useRef(false);
  const alive = useRef(true);
  const settled = useRef(onSettled);
  settled.current = onSettled;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback(
    (req: CreateCardRequest) => {
      if (busy.current) return;
      busy.current = true;
      setState({ kind: 'busy' });
      void client.createCard(req).then((r) => {
        busy.current = false;
        if (!r.ok) {
          if (!alive.current) return;
          const reason = collectReason(r.error);
          setState(reason === null ? { kind: 'idle' } : { kind: 'error', reason });
          return;
        }
        const { card, alreadyCollected } = r.value;
        if (!alreadyCollected) fireAndForget(client.enrichCard(card.id));
        settled.current(req.chunk);
        if (!alive.current) return;
        setState(alreadyCollected ? { kind: 'dup', chunk: req.chunk } : { kind: 'done', chunk: req.chunk, meaningZh: req.meaningZh ?? null });
      });
    },
    [client],
  );

  const reset = useCallback(() => {
    setState({ kind: 'idle' });
  }, []);

  return { state, run, reset };
}
