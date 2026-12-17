// 無稿提示重答的流程狀態（T-042a；ARCHITECTURE §4.16.0、§4.16.6）：錄音 → 存進 IndexedDB → 上傳 → 以 `kind: 'no_script'` 送出 → `/chunks`。
// 重用晚上錄音的 `useEveningRecorder`、`toPendingEvening`、`submitEveningRecording`；不自動重送（重送屬 T-043）。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnswerId, QuestionId } from '@english-coach/contracts';
import type { ApiClient } from '../../api/client';
import { toPendingEvening } from '../../audio/evening-pending';
import type { EveningRecording } from '../../audio/evening-recorder';
import { submitEveningRecording } from '../../audio/evening-submit';
import { useEveningRecorder } from './EveningRecorder';
import type { EveningBrowserDeps, EveningRecorderState } from './EveningRecorder';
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
import type { MicIssue } from './EveningSession';

export const CHUNKS_ERROR_TITLE = '這次還沒算出語塊命中';

export type CuePhase =
  | { readonly kind: 'ready' }
  | { readonly kind: 'sending'; readonly durationMs: number }
  /** 逐字稿已產生，正在呼叫 `/chunks`。 */
  | { readonly kind: 'chunking'; readonly answerId: AnswerId }
  | { readonly kind: 'submit_error'; readonly view: ErrorView; readonly durationMs: number | null }
  /** `/chunks` 失敗：逐字稿已經存在，只重試這一步。 */
  | { readonly kind: 'chunks_error'; readonly answerId: AnswerId; readonly view: ErrorView };

export type CueSession = {
  readonly phase: CuePhase;
  readonly recState: EveningRecorderState;
  readonly mic: MicIssue | null;
  readonly start: () => void;
  readonly stop: () => void;
  readonly restart: () => void;
  readonly retryChunks: () => void;
};

const micIssueOf = (reason: 'permission_denied' | 'no_microphone' | 'unsupported' | 'failed' | 'cancelled'): MicIssue | null => {
  switch (reason) {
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
      const unreachable: never = reason;
      return unreachable;
    }
  }
};

export function useRetellCue({
  client,
  deps,
  questionId,
  onDone,
}: {
  readonly client: ApiClient;
  readonly deps: EveningBrowserDeps;
  readonly questionId: QuestionId;
  /** `/chunks` 成功後呼叫（導向結果頁）。 */
  readonly onDone: (answerId: AnswerId) => void;
}): CueSession {
  const { recorder, state: recState } = useEveningRecorder(deps.recorder);
  const [phase, setPhase] = useState<CuePhase>({ kind: 'ready' });
  const [mic, setMic] = useState<MicIssue | null>(null);
  const busy = useRef(false);
  const alive = useRef(true);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const show = useCallback((next: CuePhase): void => {
    if (alive.current) setPhase(next);
  }, []);

  const chunks = useCallback(
    async (answerId: AnswerId): Promise<void> => {
      show({ kind: 'chunking', answerId });
      const r = await client.chunksEveningAnswer(answerId);
      if (r.ok) {
        if (alive.current) done.current(answerId);
        return;
      }
      const { reason, primary } = eveningErrorView(r.error, null, 'diagnose');
      show({ kind: 'chunks_error', answerId, view: { title: CHUNKS_ERROR_TITLE, reason, primary } });
    },
    [client, show],
  );

  /** 存進 IndexedDB → 上傳 → 送出；成功回 `answerId`，失敗回要顯示的錯誤。 */
  const submit = useCallback(
    async (rec: EveningRecording): Promise<AnswerId | CuePhase> => {
      const failedToSave: CuePhase = {
        kind: 'submit_error',
        view: { title: NOT_SAVED_TITLE, reason: NOT_SAVED_REASON, primary: { label: '稍後重送', to: '/' } },
        durationMs: null,
      };
      const store = await deps.openStore();
      if (!store.ok) return failedToSave;
      const id = deps.newUploadId();
      const saved = await store.value.put(toPendingEvening(rec, { id, createdAt: deps.nowIso(), questionId, kind: 'no_script' }));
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
          return outcome.answerId;
        case 'failed':
          return { kind: 'submit_error', view: eveningErrorView(outcome.error, null), durationMs };
        case 'rejected':
          return {
            kind: 'submit_error',
            view: { title: REJECTED_TITLE, reason: REJECTED_REASON, primary: { label: '回今天', to: '/' } },
            durationMs,
          };
        case 'needs_retry':
          return {
            kind: 'submit_error',
            view: { title: NEEDS_RETRY_TITLE, reason: eveningFailureReason(null), primary: { label: '稍後重送', to: '/' } },
            durationMs,
          };
        default: {
          const unreachable: never = outcome;
          return unreachable;
        }
      }
    },
    [client, deps, questionId],
  );

  const stop = useCallback((): void => {
    if (busy.current) return;
    busy.current = true;
    void (async () => {
      try {
        const stopped = await recorder.stop();
        if (!stopped.ok) {
          const issue = micIssueOf(stopped.error.reason);
          if (alive.current && issue !== null) setMic(issue);
          return;
        }
        show({ kind: 'sending', durationMs: stopped.value.durationMs });
        const result = await submit(stopped.value);
        if (typeof result === 'string') await chunks(result);
        else show(result);
      } finally {
        busy.current = false;
      }
    })();
  }, [chunks, recorder, show, submit]);

  const start = useCallback((): void => {
    if (busy.current || phase.kind !== 'ready' || recorder.getState().kind !== 'idle') return;
    setMic(null);
    void recorder.start().then((started) => {
      if (started.ok || !alive.current) return;
      const issue = micIssueOf(started.error.reason);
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

  const retryChunks = useCallback((): void => {
    if (busy.current || phase.kind !== 'chunks_error') return;
    busy.current = true;
    void chunks(phase.answerId).finally(() => {
      busy.current = false;
    });
  }, [chunks, phase]);

  return { phase, recState, mic, start, stop, restart, retryChunks };
}
