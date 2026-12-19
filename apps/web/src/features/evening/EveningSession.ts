// 晚上作答的流程狀態（T-039；ARCHITECTURE §4.16.0）：開始錄音 → 停止 → 存進 IndexedDB → 上傳 → 送出，結果分成四類。
// 不自動重送：失敗後只有使用者按「重送」才會再送（T-043b，只送給同一個供應商）；離開頁面或「重新開始」只停止錄音、不送出。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnswerId, PlanDate, QuestionId } from '@english-coach/contracts';
import type { ApiClient } from '../../api/client';
import { toPendingEvening } from '../../audio/evening-pending';
import type { EveningRecording } from '../../audio/evening-recorder';
import { submitEveningRecording } from '../../audio/evening-submit';
import type { PendingRecordingStore } from '../../storage/pending-recordings';
import { useEveningRecorder } from './EveningRecorder';
import type { EveningBrowserDeps, EveningRecordError, EveningRecorderState } from './EveningRecorder';
import {
  eveningErrorViewOfBody,
  NEEDS_RETRY_TITLE,
  NOT_SAVED_REASON,
  NOT_SAVED_TITLE,
  REJECTED_REASON,
  REJECTED_TITLE,
} from './EveningMessages';
import type { ErrorView } from './EveningMessages';
import { infoFromError, infoFromRow, redoAnswer } from './EveningRetry';
import type { RetryInfo, RetryStep } from './EveningRetry';

/** 麥克風沒拿到的原因（`errors.md` §4）：被拒才有「怎麼開麥克風」入口。 */
export type MicIssue = 'denied' | 'not_found' | 'unavailable';

export type EveningPhase =
  | { readonly kind: 'ready' }
  | { readonly kind: 'sending'; readonly durationMs: number }
  | { readonly kind: 'transcribed'; readonly answerId: AnswerId; readonly transcript: string }
  /** `retry`＝可以重送的資訊（`null`＝沒有東西可重送，按鈕照 `view`）；`durationMs`＝這台裝置保留的錄音長度。 */
  | { readonly kind: 'error'; readonly view: ErrorView; readonly durationMs: number | null; readonly retry: RetryInfo | null; readonly retrying: boolean };

export type EveningSession = {
  readonly phase: EveningPhase;
  readonly recState: EveningRecorderState;
  readonly mic: MicIssue | null;
  readonly start: () => void;
  readonly stop: () => void;
  readonly restart: () => void;
  /** 重送（只在 `phase.kind === 'error'` 且 `phase.retry` 不是 `null` 時有作用）。 */
  readonly retry: () => void;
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

const plainError = (view: ErrorView, durationMs: number | null): EveningPhase => ({ kind: 'error', view, durationMs, retry: null, retrying: false });

/** 有重送資訊的錯誤卡：標題、原因與按鈕照 `errors.md` §2。 */
function retryError(info: RetryInfo, durationMs: number | null, capNtd: number | null): EveningPhase {
  const view = eveningErrorViewOfBody(info.error, capNtd, info.step === 'diagnose' ? 'diagnose' : 'stt');
  return { kind: 'error', view, durationMs, retry: info, retrying: false };
}

const stepOf = (value: unknown): RetryStep => (value === 'upload' || value === 'diagnose' ? value : 'stt');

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

  /** 錄音已在 IndexedDB：上傳 → 送出，回要顯示的結果。 */
  const settle = useCallback(
    async (store: PendingRecordingStore, id: string, durationMs: number): Promise<EveningPhase> => {
      const outcome = await submitEveningRecording(
        {
          store,
          uploadEveningAudio: (uploadId, audio) => client.uploadEveningAudio(uploadId, audio),
          submitEveningAnswer: (req) => client.submitEveningAnswer(req),
        },
        id,
      );
      switch (outcome.kind) {
        case 'transcribed':
          return { kind: 'transcribed', answerId: outcome.answerId, transcript: outcome.transcript };
        case 'failed': {
          const { error } = outcome;
          // 上傳沒成功時伺服器還沒有這一列；其他失敗（轉逐字稿等）伺服器已留下 failed 列，重送要用它的 id。
          let answerId: AnswerId | null = null;
          let step: RetryStep = error.kind === 'storage_failed' ? 'upload' : 'stt';
          if (error.kind !== 'storage_failed') {
            const row = await client.findEveningFirstAnswer(planDate);
            if (row.ok && row.value?.status === 'failed') {
              answerId = row.value.id;
              step = stepOf(row.value.failure?.['step']);
            }
          }
          return retryError(infoFromError(error, { step, answerId, uploadId: id }, Date.now()), durationMs, capNtd);
        }
        case 'rejected':
          return plainError({ title: REJECTED_TITLE, reason: REJECTED_REASON, primary: { label: '回今天', to: '/' } }, durationMs);
        case 'needs_retry': {
          // 伺服器已有這筆（failed 列）：原因讀自那一列；讀不到就寫未預期的錯誤。
          const row = await client.findEveningFirstAnswer(planDate);
          const info = row.ok && row.value !== null ? infoFromRow(row.value, id) : null;
          if (info !== null) return retryError({ ...info, restored: false }, durationMs, capNtd);
          const unreadable = infoFromError({ kind: 'internal', message: 'stored failure is unreadable' }, { step: 'stt', answerId: outcome.answerId, uploadId: id }, Date.now());
          return {
            kind: 'error',
            view: { title: NEEDS_RETRY_TITLE, reason: eveningErrorViewOfBody(unreadable.error, capNtd).reason, primary: { label: '稍後重送', to: '/' } },
            durationMs,
            retry: unreadable,
            retrying: false,
          };
        }
        default: {
          const unreachable: never = outcome;
          return unreachable;
        }
      }
    },
    [capNtd, client, planDate],
  );

  /** 存進 IndexedDB → 上傳 → 送出。 */
  const resolve = useCallback(
    async (rec: EveningRecording): Promise<EveningPhase> => {
      const failedToSave = plainError({ title: NOT_SAVED_TITLE, reason: NOT_SAVED_REASON, primary: { label: '稍後重送', to: '/' } }, null);
      const store = await deps.openStore();
      if (!store.ok) return failedToSave;
      const id = deps.newUploadId();
      const saved = await store.value.put(toPendingEvening(rec, { id, createdAt: deps.nowIso(), questionId, kind: 'first' }));
      if (!saved.ok) return failedToSave;
      return settle(store.value, id, rec.durationMs);
    },
    [deps, questionId, settle],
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

  // 重送：伺服器已有那一列就走 `/retry`（`upload` 先重傳錄音）；還沒送到伺服器就用同一段錄音從頭再送。
  const retry = useCallback((): void => {
    if (busy.current || phase.kind !== 'error' || phase.retry === null || phase.retrying) return;
    const { retry: info, durationMs } = phase;
    busy.current = true;
    show({ ...phase, retrying: true });
    void (async () => {
      try {
        const store = await deps.openStore();
        const pending = store.ok ? store.value : null;
        if (info.answerId === null) {
          if (info.uploadId === null || pending === null) {
            show(plainError({ title: NOT_SAVED_TITLE, reason: NOT_SAVED_REASON, primary: { label: '稍後重送', to: '/' } }, null));
            return;
          }
          show(await settle(pending, info.uploadId, durationMs ?? 0));
          return;
        }
        const redone = await redoAnswer({ client, store: pending }, { ...info, answerId: info.answerId });
        if (!redone.ok) {
          const parts = { step: info.step, answerId: info.answerId, uploadId: info.uploadId };
          show(retryError(infoFromError(redone.error, parts, Date.now(), true), durationMs, capNtd));
          return;
        }
        const done = redone.value;
        if (done.step === 'chunks') {
          show(plainError({ title: NOT_SAVED_TITLE, reason: NOT_SAVED_REASON, primary: { label: '回今天', to: '/' } }, durationMs));
          return;
        }
        show({ kind: 'transcribed', answerId: done.result.answerId, transcript: done.result.transcript });
      } finally {
        busy.current = false;
      }
    })();
  }, [capNtd, client, deps, phase, settle, show]);

  // 回到這一頁：當天首答已是 failed（首頁「待重送」），或這台裝置還留著沒送出的錄音 → 直接顯示同一張錯誤卡。
  useEffect(() => {
    let cancelled = false;
    /** 函式呼叫讓 TypeScript 不把 `cancelled` 在 await 之後還當成 false。 */
    const isCancelled = (): boolean => cancelled;
    void (async () => {
      const row = await client.findEveningFirstAnswer(planDate);
      if (!row.ok || isCancelled()) return;
      const answered = row.value !== null && row.value.status !== 'failed';
      const store = await deps.openStore();
      const listed = store.ok ? await store.value.list() : null;
      const kept =
        listed !== null && listed.ok
          ? listed.value.find((r) => r.kind === 'evening' && r.meta['questionId'] === questionId && r.meta['kind'] === 'first')
          : undefined;
      let next: EveningPhase | null = null;
      if (row.value !== null && row.value.status === 'failed') {
        const info = infoFromRow(row.value, kept?.id ?? null);
        if (info !== null) next = retryError(info, kept?.durationMs ?? null, capNtd);
      } else if (!answered && kept !== undefined) {
        const info = infoFromError({ kind: 'storage_failed', op: 'upload', message: 'recording was not sent' }, { step: 'upload', answerId: null, uploadId: kept.id }, Date.now(), true);
        next = retryError(info, kept.durationMs, capNtd);
      }
      if (next === null || isCancelled() || !alive.current) return;
      const restored = next;
      setPhase((current) => (current.kind === 'ready' ? restored : current));
    })();
    return () => {
      cancelled = true;
    };
  }, [capNtd, client, deps, planDate, questionId]);

  return { phase, recState, mic, start, stop, restart, retry };
}
