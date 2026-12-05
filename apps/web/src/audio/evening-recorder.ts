// 晚上錄音器（ARCHITECTURE §9、§9.2；T-037b）：MediaRecorder 錄 webm/opus，停止或滿 3 分鐘自動停時回整段錄音。
// 全部依賴由呼叫端注入（不碰全域 navigator／MediaRecorder／時鐘／計時器），不 import `pwa/`、`api/`。
import { err, ok, tryCatchAsync } from '@english-coach/contracts';
import type { Result } from '@english-coach/contracts';
import type { RecordError, RecorderState, RecorderStream } from './recorder';

export const EVENING_MAX_DURATION_MS = 180_000;
export const EVENING_MIME = 'audio/webm;codecs=opus';
const EVENING_BITS_PER_SECOND = 32_000;
const TIMESLICE_MS = 1000;
const NOTIFY_EVERY_MS = 100;
/** 停止事件遲遲不來時的保險：到時間就用已收到的資料收尾。 */
const STOP_WAIT_MS = 3000;

export type EveningRecording = {
  readonly audio: ArrayBuffer;
  readonly mime: 'audio/webm';
  readonly durationMs: number;
  readonly limited: boolean;
};

/** 真的 Blob 符合這個形狀。 */
export type EveningChunk = { readonly size: number; arrayBuffer(): Promise<ArrayBuffer> };
type Handler<E> = { bivarianceHack(event: E): void }['bivarianceHack'] | null;

/** 真的 MediaRecorder 符合這個最小形狀（事件處理器寫成 method 型別，讓參數雙向相容）。 */
export type EveningMediaRecorder = {
  start(timesliceMs: number): void;
  stop(): void;
  ondataavailable: Handler<{ readonly data: EveningChunk }>;
  onstop: Handler<unknown>;
  onerror: Handler<unknown>;
};

export type EveningRecorderDeps = {
  readonly getUserMedia: (c: MediaStreamConstraints) => Promise<RecorderStream>;
  readonly createMediaRecorder: (
    s: RecorderStream,
    o: { readonly mimeType: string; readonly audioBitsPerSecond: number },
  ) => EveningMediaRecorder;
  readonly isTypeSupported: (mime: string) => boolean;
  /** 毫秒，單調遞增。 */
  readonly now: () => number;
  /** 回傳取消函式。 */
  readonly schedule: (ms: number, run: () => void) => () => void;
  /** 取得「暫緩顯示新版卡片」；回傳釋放函式。 */
  readonly holdUpdate: () => () => void;
};

export interface EveningRecorder {
  start(): Promise<Result<null, RecordError>>;
  stop(): Promise<Result<EveningRecording, RecordError>>;
  cancel(): void;
  getState(): RecorderState;
  subscribe(l: (s: RecorderState) => void): () => void;
}

type Session = {
  cancelled: boolean;
  /** 已呼叫 `stop()`、正在等停止事件。 */
  stopping: boolean;
  limited: boolean;
  recorderStopped: boolean;
  releaseHold: () => void;
  stream: RecorderStream | null;
  recorder: EveningMediaRecorder | null;
  startedAt: number;
  chunks: Promise<ArrayBuffer>[];
  stopped: Promise<void>;
  markStopped: () => void;
  cancelTick: (() => void) | null;
  cancelAuto: (() => void) | null;
};

/** `await` 之間 cancel() 會改 `cancelled`；經函式讀取，避免被當成不變的值。 */
const isCancelled = (s: Session): boolean => s.cancelled;

const fail = (reason: RecordError['reason'], message: string): RecordError => ({ reason, message });

function errorName(e: unknown): string {
  if (typeof e === 'object' && e !== null && 'name' in e && typeof e.name === 'string') return e.name;
  return '';
}

function mapError(e: unknown): RecordError {
  switch (errorName(e)) {
    case 'NotAllowedError':
    case 'SecurityError':
      return fail('permission_denied', 'microphone permission was denied');
    case 'NotFoundError':
    case 'OverconstrainedError':
      return fail('no_microphone', 'no microphone was found');
    case 'NotSupportedError':
    case 'TypeError': // `navigator.mediaDevices` 不存在時，呼叫 `getUserMedia` 會丟 TypeError
      return fail('unsupported', 'audio recording is not supported in this browser');
    default:
      return fail('failed', 'could not start recording');
  }
}

function newSession(releaseHold: () => void): Session {
  let markStopped: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    markStopped = resolve;
  });
  return {
    cancelled: false,
    stopping: false,
    limited: false,
    recorderStopped: false,
    releaseHold,
    stream: null,
    recorder: null,
    startedAt: 0,
    chunks: [],
    stopped,
    markStopped,
    cancelTick: null,
    cancelAuto: null,
  };
}

function concat(parts: readonly ArrayBuffer[]): ArrayBuffer {
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(new Uint8Array(part), offset);
    offset += part.byteLength;
  }
  return out.buffer;
}

export function createEveningRecorder(deps: EveningRecorderDeps, opts?: { readonly maxDurationMs?: number }): EveningRecorder {
  const maxMs = opts?.maxDurationMs ?? EVENING_MAX_DURATION_MS;
  let state: RecorderState = { kind: 'idle' };
  let session: Session | null = null;
  const listeners = new Set<(s: RecorderState) => void>();

  const setState = (next: RecorderState): void => {
    state = next;
    for (const listener of [...listeners]) listener(next);
  };

  const elapsedOf = (s: Session): number => Math.floor(Math.min(maxMs, Math.max(0, deps.now() - s.startedAt)));

  function cancelTimers(s: Session): void {
    s.cancelTick?.();
    s.cancelAuto?.();
    s.cancelTick = null;
    s.cancelAuto = null;
  }

  /** `MediaRecorder.stop()` 只呼叫一次；已經停了（瀏覽器自己停）時丟的例外吞掉。 */
  function stopRecorder(s: Session): boolean {
    if (s.recorderStopped || s.recorder === null) return true;
    s.recorderStopped = true;
    try {
      s.recorder.stop();
      return true;
    } catch {
      return false;
    }
  }

  /** 釋放 hold、取消排程、停軌道、拿掉事件處理器；可重複呼叫，每項只做一次。 */
  function teardown(s: Session): void {
    cancelTimers(s);
    s.releaseHold();
    const { recorder, stream } = s;
    s.stream = null;
    if (recorder !== null) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
    }
    for (const track of stream?.getTracks() ?? []) track.stop();
  }

  /** 停止 MediaRecorder 與軌道、釋放 hold，但保留資料與停止事件，等 `stop()` 取結果。 */
  function enterLimit(s: Session): void {
    if (session !== s || state.kind !== 'recording' || s.stopping) return;
    cancelTimers(s);
    s.limited = true;
    stopRecorder(s);
    s.releaseHold();
    for (const track of s.stream?.getTracks() ?? []) track.stop();
    setState({ kind: 'limit', capturedMs: maxMs });
  }

  function tick(s: Session): void {
    if (session !== s || state.kind !== 'recording' || s.stopping) return;
    const elapsed = elapsedOf(s);
    if (elapsed >= maxMs) {
      enterLimit(s);
      return;
    }
    setState({ kind: 'recording', capturedMs: elapsed });
    s.cancelTick = deps.schedule(NOTIFY_EVERY_MS, () => {
      tick(s);
    });
  }

  function onRecorderError(s: Session): void {
    if (session !== s || s.stopping) return;
    session = null;
    s.cancelled = true;
    s.chunks = [];
    stopRecorder(s);
    s.markStopped();
    teardown(s);
    setState({ kind: 'idle' });
  }

  async function open(s: Session): Promise<Result<null, RecordError>> {
    if (!deps.isTypeSupported(EVENING_MIME)) return err(fail('unsupported', 'webm/opus recording is not supported'));
    const stream = await deps.getUserMedia({ audio: { channelCount: 1 } });
    s.stream = stream;
    if (isCancelled(s)) return err(fail('cancelled', 'recording was cancelled'));
    let recorder: EveningMediaRecorder;
    try {
      recorder = deps.createMediaRecorder(stream, { mimeType: EVENING_MIME, audioBitsPerSecond: EVENING_BITS_PER_SECOND });
    } catch {
      return err(fail('unsupported', 'could not create a MediaRecorder'));
    }
    s.recorder = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0 && !s.cancelled) s.chunks.push(event.data.arrayBuffer());
    };
    recorder.onstop = () => {
      s.markStopped();
    };
    recorder.onerror = () => {
      onRecorderError(s);
    };
    try {
      recorder.start(TIMESLICE_MS);
    } catch {
      return err(fail('failed', 'could not start the MediaRecorder'));
    }
    s.startedAt = deps.now();
    return ok(null);
  }

  return {
    async start() {
      if (state.kind !== 'idle') return err(fail('failed', 'recorder is already in use'));
      let released = false;
      const release = deps.holdUpdate();
      const s = newSession(() => {
        if (released) return;
        released = true;
        release();
      });
      session = s;
      setState({ kind: 'starting' });
      let result: Result<null, RecordError>;
      try {
        result = await open(s);
      } catch (e: unknown) {
        result = err(isCancelled(s) ? fail('cancelled', 'recording was cancelled') : mapError(e));
      }
      if (result.ok && isCancelled(s)) result = err(fail('cancelled', 'recording was cancelled'));
      if (!result.ok) {
        s.cancelled = true;
        stopRecorder(s);
        teardown(s);
        if (session === s) {
          session = null;
          setState({ kind: 'idle' });
        }
        return result;
      }
      setState({ kind: 'recording', capturedMs: 0 });
      s.cancelAuto = deps.schedule(maxMs, () => {
        enterLimit(s);
      });
      s.cancelTick = deps.schedule(NOTIFY_EVERY_MS, () => {
        tick(s);
      });
      return result;
    },

    async stop() {
      const s = session;
      if (s === null || s.stopping || (state.kind !== 'recording' && state.kind !== 'limit')) {
        return err(fail('failed', 'recorder is not recording'));
      }
      s.stopping = true;
      const limited = s.limited;
      const durationMs = limited ? maxMs : elapsedOf(s);
      cancelTimers(s);
      if (!stopRecorder(s)) {
        session = null;
        s.cancelled = true;
        teardown(s);
        setState({ kind: 'idle' });
        return err(fail('failed', 'could not stop the MediaRecorder'));
      }
      const cancelWait = deps.schedule(STOP_WAIT_MS, s.markStopped);
      await s.stopped;
      cancelWait();
      const wasCancelled = isCancelled(s);
      if (!wasCancelled) {
        session = null;
        teardown(s);
        setState({ kind: 'idle' });
      }
      if (wasCancelled) return err(fail('cancelled', 'recording was cancelled'));
      const parts = await tryCatchAsync(
        () => Promise.all(s.chunks),
        () => fail('failed', 'could not read the recorded data'),
      );
      if (!parts.ok) return parts;
      const audio = concat(parts.value);
      if (audio.byteLength === 0) return err(fail('failed', 'no audio was recorded'));
      return ok({ audio, mime: 'audio/webm' as const, durationMs, limited });
    },

    cancel() {
      const s = session;
      if (s === null) return;
      session = null;
      s.cancelled = true;
      s.chunks = [];
      stopRecorder(s);
      s.markStopped();
      teardown(s);
      if (state.kind !== 'idle') setState({ kind: 'idle' });
    },

    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
