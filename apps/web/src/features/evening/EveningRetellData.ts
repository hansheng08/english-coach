// 跟讀頁與無稿重答頁共用的讀取（T-042a）：首答的來源、今晚題目的文字、打卡。
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnswerIdSchema } from '@english-coach/contracts';
import type { AnswerId, AppError, PlanDate, QuestionId } from '@english-coach/contracts';
import { toTaipeiPlanDate } from '@english-coach/domain';
import type { ApiClient, EveningRetellSource } from '../../api/client';
import { peekPlan, rememberPlan } from '../../api/plan-cache';

export type RetellSourceState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly source: EveningRetellSource }
  /** 沒有這一列、不是本人的、不是首答或還沒診斷。 */
  | { readonly kind: 'missing' }
  | { readonly kind: 'error'; readonly error: AppError };

export const parseAnswerId = (raw: string | undefined): AnswerId | null => {
  const id = AnswerIdSchema.safeParse(raw);
  return id.success ? id.data : null;
};

export function useRetellSource(client: ApiClient, answerId: AnswerId | null): { readonly state: RetellSourceState; readonly reload: () => void } {
  const [state, setState] = useState<RetellSourceState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (answerId === null) return undefined;
    let cancelled = false;
    setState({ kind: 'loading' });
    void client.readEveningRetellSource(answerId).then((r) => {
      if (cancelled) return;
      if (!r.ok) setState({ kind: 'error', error: r.error });
      else setState(r.value === null ? { kind: 'missing' } : { kind: 'ready', source: r.value });
    });
    return () => {
      cancelled = true;
    };
  }, [client, answerId, attempt]);
  return {
    state,
    reload: () => {
      setAttempt((n) => n + 1);
    },
  };
}

/** 今晚題目的文字：只有計畫的 `tonightQuestion.id` 就是首答的題目時才有；讀不到就是 `null`（畫面寫「今晚的題目」）。 */
export function useQuestionText(client: ApiClient, questionId: QuestionId | null): string | null {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (questionId === null) return undefined;
    const cached = peekPlan()?.tonightQuestion;
    if (cached !== undefined && cached !== null && cached.id === questionId) {
      setText(cached.text);
      return undefined;
    }
    let cancelled = false;
    void client.planToday().then((r) => {
      rememberPlan(client, r);
      if (cancelled) return;
      const q = r.ok && r.value.status === 'ready' ? r.value.tonightQuestion : null;
      setText(q !== null && q.id === questionId ? q.text : null);
    });
    return () => {
      cancelled = true;
    };
  }, [client, questionId]);
  return text;
}

/** 打卡：失敗不擋流程，同一次掛載同一個步驟只送 1 次（伺服器本來也冪等）。 */
export function useEveningCheckin(client: ApiClient): (step: 'first_answer' | 'rewrite_shadow') => void {
  const sent = useRef(new Set<string>());
  return useCallback(
    (step) => {
      if (sent.current.has(step)) return;
      sent.current.add(step);
      const today = toTaipeiPlanDate(new Date());
      const planDate: PlanDate | null = today.ok ? today.value : null;
      if (planDate === null) return;
      void client.checkin({ planDate, slot: 'evening', step, status: 'completed' }).then(
        () => undefined,
        () => undefined,
      );
    },
    [client],
  );
}
