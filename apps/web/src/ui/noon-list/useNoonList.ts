import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../../api';
import { initialNoonState, startNoonFlow } from './flow';
import type { NoonFlow, NoonListState } from './flow';

/**
 * 中午名單的狀態（ARCHITECTURE §4.14.6）：進入時先看計畫，沒備好改問 `/noon/today`。
 * `retry()`：`failed` 時送 `noonToday(true)`；`error`（名單狀態還不知道）時只重新進入流程；其他狀態不做事。
 * `enabled` 為 false 時不送請求、狀態維持 `checking`。
 */
export function useNoonList(enabled = true): { readonly state: NoonListState; readonly retry: () => void } {
  const { client } = useApi();
  const [state, setState] = useState<NoonListState>(() => (enabled ? initialNoonState() : { kind: 'checking' }));
  const [attempt, setAttempt] = useState(0);
  const flowRef = useRef<NoonFlow | null>(null);

  useEffect(() => {
    setState(enabled ? initialNoonState() : { kind: 'checking' });
    if (!enabled) return undefined;
    const flow = startNoonFlow(client, setState);
    flowRef.current = flow;
    return () => {
      flow.cancel();
      flowRef.current = null;
    };
  }, [client, enabled, attempt]);

  const kind = state.kind;
  const retry = useCallback(() => {
    if (kind === 'error') setAttempt((n) => n + 1);
    else flowRef.current?.retry();
  }, [kind]);

  return { state, retry };
}
