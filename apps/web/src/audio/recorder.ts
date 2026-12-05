// 跟讀錄音器（ARCHITECTURE §9、§9.2；T-029）：AudioWorklet 收 PCM，停止時回 16 kHz mono WAV。
// 全部依賴由呼叫端注入（不碰全域 navigator／AudioContext），不 import `pwa/`、`api/`。
import { err, ok } from '@english-coach/contracts';
import type { Result } from '@english-coach/contracts';
import { buildShadowWav } from './wav';
import type { ShadowWav } from './wav';

export type RecordError = {
  readonly reason: 'permission_denied' | 'no_microphone' | 'unsupported' | 'cancelled' | 'failed';
  readonly message: string;
};
export type RecorderState =
  | { readonly kind: 'idle' | 'starting' }
  | { readonly kind: 'recording' | 'limit'; readonly capturedMs: number };

/** 真的 MediaStream、AudioContext、AudioWorkletNode 都符合這些最小形狀（方法簽章寫成 method，讓參數雙向相容）。 */
export type RecorderStream = { getTracks(): readonly { stop(): void }[] };
export type RecorderNode = {
  readonly port: { onmessage: { bivarianceHack(event: { readonly data: unknown }): void }['bivarianceHack'] | null };
  disconnect(): void;
};
export type RecorderSource = { connect(destination: unknown): unknown; disconnect(): void };
export type RecorderContext = {
  readonly sampleRate: number;
  readonly audioWorklet?: { addModule(url: string): Promise<void> } | undefined;
  createMediaStreamSource(stream: RecorderStream): RecorderSource;
  close(): Promise<void>;
};

export type RecorderDeps = {
  readonly getUserMedia: (c: MediaStreamConstraints) => Promise<RecorderStream>;
  readonly createContext: () => RecorderContext;
  createNode(ctx: RecorderContext): RecorderNode;
  readonly workletUrl: string;
  /** 取得「暫緩顯示新版卡片」；回傳釋放函式。 */
  readonly holdUpdate: () => () => void;
};

export interface Recorder {
  start(): Promise<Result<null, RecordError>>;
  stop(): Promise<Result<ShadowWav, RecordError>>;
  cancel(): void;
  getState(): RecorderState;
  subscribe(l: (s: RecorderState) => void): () => void;
}

const DEFAULT_MAX_MS = 30_000;
const NOTIFY_EVERY_MS = 100;

type Session = {
  cancelled: boolean;
  collecting: boolean;
  releaseHold: () => void;
  stream: RecorderStream | null;
  context: RecorderContext | null;
  source: RecorderSource | null;
  node: RecorderNode | null;
  sampleRate: number;
  chunks: Float32Array[];
  total: number;
  nextNotify: number;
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
      return fail('unsupported', 'audio recording is not supported in this browser');
    default:
      return fail('failed', 'could not start recording');
  }
}

export function createRecorder(deps: RecorderDeps, opts?: { readonly maxDurationMs?: number }): Recorder {
  const maxMs = opts?.maxDurationMs ?? DEFAULT_MAX_MS;
  let state: RecorderState = { kind: 'idle' };
  let session: Session | null = null;
  const listeners = new Set<(s: RecorderState) => void>();

  const setState = (next: RecorderState): void => {
    state = next;
    for (const listener of [...listeners]) listener(next);
  };

  /** 釋放 hold、停軌道、斷線、關 context；可重複呼叫，每項只做一次。回傳 context 關閉的 Promise（錯誤吞掉）。 */
  function teardown(s: Session): Promise<void> {
    s.collecting = false;
    s.releaseHold();
    const { node, source, stream, context } = s;
    s.node = null;
    s.source = null;
    s.stream = null;
    s.context = null;
    if (node !== null) node.port.onmessage = null;
    source?.disconnect();
    node?.disconnect();
    for (const track of stream?.getTracks() ?? []) track.stop();
    return context === null ? Promise.resolve() : context.close().catch(() => undefined);
  }

  function onChunk(s: Session, data: unknown): void {
    if (!s.collecting || !(data instanceof Float32Array) || data.length === 0) return;
    s.chunks.push(data);
    s.total += data.length;
    const limit = Math.floor((s.sampleRate * maxMs) / 1000);
    const capturedMs = Math.round((s.total * 1000) / s.sampleRate);
    if (s.total >= limit) {
      void teardown(s);
      setState({ kind: 'limit', capturedMs });
      return;
    }
    if (s.total >= s.nextNotify) {
      s.nextNotify += (s.sampleRate * NOTIFY_EVERY_MS) / 1000;
      setState({ kind: 'recording', capturedMs });
    }
  }

  async function open(s: Session): Promise<Result<null, RecordError>> {
    const stream = await deps.getUserMedia({ audio: { channelCount: 1 } });
    s.stream = stream;
    if (s.cancelled) return err(fail('cancelled', 'recording was cancelled'));
    const context = deps.createContext();
    s.context = context;
    s.sampleRate = context.sampleRate;
    s.nextNotify = (context.sampleRate * NOTIFY_EVERY_MS) / 1000;
    if (context.audioWorklet === undefined) return err(fail('unsupported', 'AudioWorklet is not available'));
    await context.audioWorklet.addModule(deps.workletUrl);
    if (isCancelled(s)) return err(fail('cancelled', 'recording was cancelled'));
    const source = context.createMediaStreamSource(stream);
    const node = deps.createNode(context);
    s.source = source;
    s.node = node;
    node.port.onmessage = (event) => {
      onChunk(s, event.data);
    };
    source.connect(node); // 不接到喇叭輸出，避免回授
    return ok(null);
  }

  return {
    async start() {
      if (state.kind !== 'idle') return err(fail('failed', 'recorder is already in use'));
      let released = false;
      const release = deps.holdUpdate();
      const s: Session = {
        cancelled: false,
        collecting: true,
            releaseHold: () => {
          if (released) return;
          released = true;
          release();
        },
        stream: null,
        context: null,
        source: null,
        node: null,
        sampleRate: 0,
        chunks: [],
        total: 0,
        nextNotify: 0,
      };
      session = s;
      setState({ kind: 'starting' });
      let result: Result<null, RecordError>;
      try {
        result = await open(s);
      } catch (e: unknown) {
        result = err(s.cancelled ? fail('cancelled', 'recording was cancelled') : mapError(e));
      }
      if (!result.ok) {
        await teardown(s);
        if (session === s) {
          session = null;
          setState({ kind: 'idle' });
        }
        return result;
      }
      setState({ kind: 'recording', capturedMs: 0 });
      return result;
    },

    async stop() {
      const s = session;
      if (s === null || (state.kind !== 'recording' && state.kind !== 'limit')) {
        return err(fail('failed', 'recorder is not recording'));
      }
      session = null;
      await teardown(s);
      setState({ kind: 'idle' });
      const built = buildShadowWav(s.chunks, s.sampleRate);
      if (!built.ok) return err(fail('failed', built.error.message));
      return ok(built.value);
    },

    cancel() {
      const s = session;
      if (s === null) return;
      session = null;
      s.cancelled = true;
      s.chunks = [];
      void teardown(s);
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
