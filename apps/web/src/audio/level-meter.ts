// 麥克風音量計（ARCHITECTURE §9.3；T-028a）：每 20 ms 量一次 RMS，換成 dB 交給呼叫端。
// getUserMedia、AudioContext、計時器都由呼叫端注入；不錄音、不上傳。
import { err, ok } from '@english-coach/contracts';
import type { Result } from '@english-coach/contracts';
import { VAD_FRAME_MS, rmsToDb } from './vad';

/** `name` 保留瀏覽器的錯誤名稱（`NotAllowedError`、`NotFoundError`…），讓 T-028c 分辨。 */
export type LevelMeterError = { readonly name: string; readonly message: string };

export type MeterStream = { getTracks(): readonly { stop(): void }[] };
export type MeterAnalyser = {
  fftSize: number;
  getFloatTimeDomainData(buffer: Float32Array): void;
};
export type MeterSource = { connect(destination: unknown): unknown; disconnect(): void };
export type MeterContext = {
  createMediaStreamSource(stream: MeterStream): MeterSource;
  createAnalyser(): MeterAnalyser;
  close(): Promise<void>;
};

export type LevelMeterDeps = {
  readonly getUserMedia: (c: MediaStreamConstraints) => Promise<MeterStream>;
  readonly createContext: () => MeterContext;
  readonly setInterval: (fn: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
};

export interface LevelMeter {
  /** 停掉計時器、釋放麥克風串流；可重複呼叫。 */
  stop(): void;
}

const FFT_SIZE = 1024;

function errorOf(e: unknown): LevelMeterError {
  const name = typeof e === 'object' && e !== null && 'name' in e && typeof e.name === 'string' ? e.name : 'Error';
  return { name, message: name };
}

function rmsOf(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / samples.length);
}

/** 開始量音量；`onLevel` 每 20 ms 收到一個 dB 值。取得麥克風失敗回 `err`，不 throw。 */
export async function startLevelMeter(
  deps: LevelMeterDeps,
  onLevel: (db: number) => void,
): Promise<Result<LevelMeter, LevelMeterError>> {
  let stream: MeterStream;
  try {
    stream = await deps.getUserMedia({ audio: true });
  } catch (e) {
    return err(errorOf(e));
  }
  const release = (): void => {
    for (const t of stream.getTracks()) t.stop();
  };

  const closeContext = (c: MeterContext | undefined): void => {
    if (c === undefined) return;
    try {
      void c.close().catch(() => undefined);
    } catch {
      // close() 同步丟錯也不影響回傳
    }
  };

  let context: MeterContext | undefined;
  let source: MeterSource;
  let analyser: MeterAnalyser;
  try {
    context = deps.createContext();
    source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = FFT_SIZE;
    source.connect(analyser);
  } catch (e) {
    release();
    closeContext(context);
    return err(errorOf(e));
  }
  const readyContext = context;

  const buffer = new Float32Array(FFT_SIZE);
  let stopped = false;
  const handle = deps.setInterval(() => {
    if (stopped) return;
    analyser.getFloatTimeDomainData(buffer);
    onLevel(rmsToDb(rmsOf(buffer)));
  }, VAD_FRAME_MS);

  return ok({
    stop(): void {
      if (stopped) return;
      stopped = true;
      deps.clearInterval(handle);
      try {
        source.disconnect();
      } catch {
        // disconnect 失敗仍要釋放麥克風與 context
      }
      release();
      closeContext(readyContext);
    },
  });
}
