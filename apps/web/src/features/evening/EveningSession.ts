// 晚上作答的流程狀態（T-039；ARCHITECTURE §4.16.0）：開始錄音 → 停止 → 存進 IndexedDB → 上傳 → 送出，結果分成四類。
// 不自動重送（重試屬 T-043）；離開頁面或「重新開始」只停止錄音、不送出。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnswerId, PlanDate, QuestionId } from '@english-coach/contracts';
import type { ApiClient } from '../../api/client';
import { toPendingEvening } from '../../audio/evening-pending';
import type { EveningRecording } from '../../audio/evening-recorder';
import { submitEveningRecording } from '../../audio/evening-submit';
import { useEveningRecorder } from './EveningRecorder';
import type { EveningBrowserDeps, EveningRecordError, EveningRecorderState } from './EveningRecorder';
import {
  eveningErrorView,
  eveningFailureReason,
  NEEDS_RETRY_TITLE,
  NOT_SAVED_REASON,
  NOT_SAVED_TITLE,
  REJECTED_REASON,
  REJECTED_TITLE,
} from './EveningMessages';
import type { ErrorView } from './EveningMessages';

/** 麥克風沒拿到的原因（`errors.md` §4）：被拒才有「怎麼開麥克風」入口。 */
export type MicIssue = 'denied' | 'not_found' | 'unavailable';

export type EveningPhase =
  | { readonly kind: 'ready' }
  | { readonly kind: 'sending'; readonly durationMs: number }
  | { readonly kind: 'transcribed'; readonly answerId: AnswerId; readonly transcript: string }
  | { readonly kind: 'error'; readonly view: ErrorView; readonly durationMs: number | null };

export type EveningSession = {
  readonly phase: EveningPhase;
  readonly recState: EveningRecorderState;
  readonly mic: MicIssue | null;
  readonly start: () => void;
  readonly stop: () => void;
  readonly restart: () => void;
};

const micIssueOf = (error: EveningRecordError): MicIssue | null => {
  switch (error.reason) {
    case 'permission_denied':
      return 'denied';
    case 'no_microphone':
      return 'not_found';
    case 'unsupported':
    case 'failed':
      return 'unavailable';
    case 'cancelled':
      return null;
    default: {
      const unreachable: never = error.reason;
      return unreachable;
    }
  }
};

export function useEveningSession({
  client,
  deps,
  planDate,
  questionId,
  capNtd,
}: {
  readonly client: ApiClient;
  readonly deps: EveningBrowserDeps;
  readonly planDate: PlanDate;
  readonly questionId: QuestionId;
  readonly capNtd: number | null;
}): EveningSession {
  const { recorder, state: recState } = useEveningRecorder(deps.recorder);
  const [phase, setPhase] = useState<EveningPhase>({ kind: 'ready' });
  const [mic, setMic] = useState<MicIssue | null>(null);
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  /** 離開頁面後不再更新畫面。 */
  const show = useCallback((next: EveningPhase): void => {
    if (alive.current) setPhase(next);
  }, []);

  /** 存進 IndexedDB → 上傳 → 送出，回要顯示的結果。 */
  const resolve = useCallback(
    async (rec: EveningRecording): Promise<EveningPhase> => {
      const failedToSave: EveningPhase = {
        kind: 'error',
        view: { title: NOT_SAVED_TITLE, reason: NOT_SAVED_REASON, primary: { label: '稍後重送', to: '/' } },
        durationMs: null,
      };
      const store = await deps.openStore();
      if (!store.ok) return failedToSave;
      const id = deps.newUploadId();
      const saved = await store.value.put(toPendingEvening(rec, { id, createdAt: deps.nowIso(), questionId, kind: 'first' }));
      if (!saved.ok) return failedToSave;
      const outcome = await submitEveningRecording(
        {
          store: store.value,
          uploadEveningAudio: (uploadId, audio) => client.uploadEveningAudio(uploadId, audio),
          submitEveningAnswer: (req) => client.submitEveningAnswer(req),
        },
        id,
      );
      const durationMs = rec.durationMs;
      switch (outcome.kind) {
        case 'transcribed':
          return { kind: 'transcribed', answerId: outcome.answerId, transcript: outcome.transcript };
        case 'failed':
          return { kind: 'error', view: eveningErrorView(outcome.error, capNtd), durationMs };
        case 'rejected':
          return { kind: 'error', view: { title: REJECTED_TITLE, reason: REJECTED_REASON, primary: { label: '回今天', to: '/' } }, durationMs };
        case 'needs_retry': {
          // 伺服器已有這筆（failed 列）：原因讀自那一列；讀不到就寫未預期的錯誤。
          const row = await client.findEveningFirstAnswer(planDate);
          const reason = eveningFailureReason(row.ok ? (row.value?.failure ?? null) : null, capNtd);
          return { kind: 'error', view: { title: NEEDS_RETRY_TITLE, reason, primary: { label: '稍後重送', to: '/' } }, durationMs };
        }
        default: {
          const unreachable: never = outcome;
          return unreachable;
        }
      }
    },
    [capNtd, client, deps, planDate, questionId],
  );

  const stop = useCallback((): void => {
    if (busy.current) return;
    busy.current = true;
    void (async () => {
      try {
        const stopped = await recorder.stop();
        if (!stopped.ok) {
          const issue = micIssueOf(stopped.error);
          if (alive.current && issue !== null) setMic(issue);
          return;
        }
        show({ kind: 'sending', durationMs: stopped.value.durationMs });
        show(await resolve(stopped.value));
      } finally {
        busy.current = false;
      }
    })();
  }, [recorder, resolve, show]);

  const start = useCallback((): void => {
    if (busy.current || phase.kind !== 'ready' || recorder.getState().kind !== 'idle') return;
    setMic(null);
    void recorder.start().then((started) => {
      if (started.ok || !alive.current) return;
      const issue = micIssueOf(started.error);
      if (issue !== null) setMic(issue);
    });
  }, [phase.kind, recorder]);

  // 滿 3 分鐘：錄音器自己停了，這裡取出錄音並送出。
  useEffect(() => {
    if (recState.kind === 'limit' && phase.kind === 'ready') stop();
  }, [recState.kind, phase.kind, stop]);

  const restart = useCallback((): void => {
    recorder.cancel();
    setMic(null);
    setPhase({ kind: 'ready' });
  }, [recorder]);

  return { phase, recState, mic, start, stop, restart };
}
