// 閱讀頁的跟唸流程（ARCHITECTURE §9.3；`morning.md` 增補 §4～§6）。不碰 React；瀏覽器物件全由 `ShadowDeps` 注入。
// 一次只播一句、只聽一個語塊；計次只存在這個物件裡（頁面記憶體），不寫資料庫、不上傳。
import type { Result } from '@english-coach/contracts';
import { createAudioPlayer } from '../../audio/player';
import type { AudioPlayer, PlayerDeps } from '../../audio/player';
import { startLevelMeter } from '../../audio/level-meter';
import type { LevelMeter, LevelMeterError } from '../../audio/level-meter';
import { countUtterances, vadConfigFor } from '../../audio/vad';
import type { VadConfig } from '../../audio/vad';
import { createShadowCounter, listenLimitMs } from '../../audio/shadow-counter';
import type { ShadowCounter } from '../../audio/shadow-counter';
import { holdUpdatePrompt } from '../../pwa/update';
import { micStateOf } from './voice-failure';
import type { MicState, VoiceError } from './voice-failure';

/** 每個語塊跟唸 2 遍（AC-04）。 */
export const SHADOW_TARGET = 2;
/** 這句計滿後，狀態列停在「跟唸完成」的時間。 */
export const COMPLETED_HOLD_MS = 2000;
/** 聽的時候固定每 20 ms 檢查一次上限（和音量 frame 同一個節奏）。 */
const TICK_MS = 20;

/** `ready`：語音播完、等使用者按「開始跟唸」（設定 `ui.shadow_auto_listen` 關閉時；AC-T72-1）。 */
export type SayPhase = 'idle' | 'loading' | 'playing' | 'ready' | 'listening' | 'missed' | 'completed' | 'failed';

/** 最近一次收音的結果（AC-T72-6）：計次增加（含這句是否已滿），或沒收到聲音。 */
export type ShadowResult =
  | { readonly kind: 'counted'; readonly count: number; readonly completed: boolean }
  | { readonly kind: 'missed' };

/** 音量條的範圍：-60 dBFS（安靜）以下是 0，-10 dBFS 以上是 1。 */
const LEVEL_FLOOR_DB = -60;
const LEVEL_SPAN_DB = 50;
/** 按「唸完了」時，尾巴那一遍只要有這麼久的聲音就算說過話。 */
const FINISH_MIN_VOICED_MS = 100;

/** dBFS 換成 0～1 的音量條高度。 */
export const levelOfDb = (db: number): number => (Number.isFinite(db) ? Math.min(1, Math.max(0, (db - LEVEL_FLOOR_DB) / LEVEL_SPAN_DB)) : 0);

/** 播放取不到語音：錯誤與當時是否斷線（斷線寫「需要連網才能播放。」）。 */
export type VoiceFailure = { readonly error: VoiceError; readonly offline: boolean };

export type ShadowView = {
  /** 每個語塊已跟唸幾遍（0～2）。 */
  readonly counts: readonly number[];
  /** 正在播／聽（或剛播過）的語塊；從沒播過是 `null`。 */
  readonly active: number | null;
  readonly phase: SayPhase;
  /** 目前句的音檔長度（毫秒）；沒有就是 0。 */
  readonly durationMs: number;
  /** 這次聆聽的上限（毫秒）。 */
  readonly limitMs: number;
  /** 每次聆聽的期限重新計時就加 1，讓倒數細線重新開始。 */
  readonly epoch: number;
  /** 每個語塊都計滿了。 */
  readonly allDone: boolean;
  /** 最近一次要麥克風的結果；每次按播放都重新要一次。 */
  readonly mic: MicState;
  /** `phase` 是 `failed` 時的原因，其他時候是 `null`。 */
  readonly voice: VoiceFailure | null;
  /** 收音中的即時音量（0～1，每 20 ms 更新）；不在收音時是 0。 */
  readonly level: number;
  /** 最近一次收音結束的結果；下一次播放或開始跟唸時清掉。 */
  readonly result: ShadowResult | null;
};

export type ShadowChunk = { readonly sentence: string };

export type ShadowDeps = {
  readonly createPlayer: (resolve: PlayerDeps['resolve']) => AudioPlayer;
  readonly startMeter: (onLevel: (db: number) => void) => Promise<Result<LevelMeter, LevelMeterError>>;
  readonly now: () => number;
  readonly setInterval: (fn: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
  readonly holdUpdatePrompt: () => () => void;
  /** 目前有沒有網路；沒有注入時當作有。 */
  readonly isOnline?: () => boolean;
};

/** 正式環境：真的 `<audio>`、麥克風、計時器與更新提示。 */
export function browserShadowDeps(): ShadowDeps {
  return {
    createPlayer: (resolve) => createAudioPlayer({ resolve, createAudio: () => new Audio() }),
    startMeter: (onLevel) =>
      startLevelMeter(
        {
          getUserMedia: (c) => window.navigator.mediaDevices.getUserMedia(c),
          createContext: () => new AudioContext(),
          setInterval: (fn, ms) => window.setInterval(fn, ms),
          clearInterval: (h) => {
            if (typeof h === 'number') window.clearInterval(h);
          },
        },
        onLevel,
      ),
    now: () => window.performance.now(),
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (h) => {
      if (typeof h === 'number') window.clearInterval(h);
    },
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (h) => {
      if (typeof h === 'number') window.clearTimeout(h);
    },
    holdUpdatePrompt,
    isOnline: () => window.navigator.onLine,
  };
}

/** 成員寫成函式屬性（不是方法），可以直接當事件處理函式傳出去。 */
export type ShadowSession = {
  readonly getView: () => ShadowView;
  readonly subscribe: (listener: () => void) => () => void;
  /** 播語塊 `index` 所在的整句；播完開始聽（設定開啟自動時），否則停在 `ready`。 */
  readonly play: (index: number) => void;
  /** `ready` 時開始收音（還沒有麥克風就先要）。 */
  readonly startShadow: () => void;
  /** 收音中結束這一次：有說話就保留，沒說話是沒收到聲音。 */
  readonly finishShadow: () => void;
  /** 停止（不是暫停）：回待播，次數不變。 */
  readonly stop: () => void;
  /** 手動 +1：加在語塊 `index` 上，最多 2。 */
  readonly addManual: (index: number) => void;
};

/** 目前句：播放中／剛播過的那一個還沒計滿就是它，否則是清單裡第一個沒計滿的；都滿了回 `null`。 */
export function currentChunk(counts: readonly number[], active: number | null): number | null {
  if (active !== null && (counts[active] ?? SHADOW_TARGET) < SHADOW_TARGET) return active;
  const first = counts.findIndex((c) => c < SHADOW_TARGET);
  return first === -1 ? null : first;
}

/** 沒有音檔長度、或不是正的有限數時以 0 計（聆聽上限 2 秒）。 */
const safeDuration = (ms: number | null): number => (ms !== null && Number.isFinite(ms) && ms > 0 ? ms : 0);

export function createShadowSession(opts: {
  readonly deps: ShadowDeps;
  readonly chunks: readonly ShadowChunk[];
  readonly resolve: PlayerDeps['resolve'];
  /** 每個語塊都計滿時呼叫一次。 */
  readonly onAllDone: () => void;
  /** 播完要不要自動開始聽（`settings.ui.shadow_auto_listen`）；每次播完才讀。 */
  readonly autoListen: () => boolean;
}): ShadowSession {
  const { deps, chunks } = opts;
  const listeners = new Set<() => void>();
  let counts: readonly number[] = chunks.map(() => 0);
  let active: number | null = null;
  let phase: SayPhase = 'idle';
  let durationMs = 0;
  let limitMs = listenLimitMs(0);
  let epoch = 0;
  let notifiedAllDone = false;
  let mic: MicState = 'unknown';
  let voice: VoiceFailure | null = null;
  let level = 0;
  let result: ShadowResult | null = null;
  let listenBase = 0;
  let starting = false;
  let view: ShadowView | null = null;

  // 一次跟唸的執行期狀態；`run` 每次 halt 就加 1，讓晚到的非同步結果自己放棄。
  let run = 0;
  let player: AudioPlayer | null = null;
  let playbackLive = false;
  let meter: LevelMeter | null = null;
  let counter: ShadowCounter | null = null;
  let vad: VadConfig = vadConfigFor(null);
  let levels: number[] = [];
  let tickHandle: unknown = null;
  let completedHandle: unknown = null;
  let release: (() => void) | null = null;

  const allDone = (): boolean => counts.every((c) => c >= SHADOW_TARGET);
  const emit = (): void => {
    view = null;
    for (const l of [...listeners]) l();
  };
  const setPhase = (next: SayPhase): void => {
    phase = next;
    emit();
  };
  const setCount = (index: number, value: number): void => {
    counts = counts.map((c, i) => (i === index ? Math.max(c, Math.min(SHADOW_TARGET, value)) : c));
  };

  const releaseHold = (): void => {
    const r = release;
    release = null;
    r?.();
  };
  const stopTicking = (): void => {
    if (tickHandle !== null) deps.clearInterval(tickHandle);
    tickHandle = null;
  };
  const stopMeter = (): void => {
    meter?.stop();
    meter = null;
  };

  /** 停掉播放、麥克風、計時器，釋放更新提示；不改畫面狀態。 */
  const halt = (): void => {
    run += 1;
    playbackLive = false;
    player?.stop();
    stopTicking();
    stopMeter();
    counter = null;
    levels = [];
    level = 0;
    starting = false;
    if (completedHandle !== null) deps.clearTimeout(completedHandle);
    completedHandle = null;
    releaseHold();
  };

  const finishCompleted = (): void => {
    halt();
    if (allDone() && !notifiedAllDone) {
      notifiedAllDone = true;
      opts.onAllDone();
    }
    if (allDone()) {
      phase = 'idle';
      emit();
      return;
    }
    const token = run;
    phase = 'completed';
    completedHandle = deps.setTimeout(() => {
      completedHandle = null;
      if (token === run && phase === 'completed') setPhase('idle');
    }, COMPLETED_HOLD_MS);
    emit();
  };

  /** 這次收音有沒有加到次數：有就是「已收到」，沒有就是「沒收到聲音」。 */
  const settle = (index: number): void => {
    const n = counts[index] ?? 0;
    result = n > listenBase ? { kind: 'counted', count: n, completed: n >= SHADOW_TARGET } : { kind: 'missed' };
  };

  /** 把計次狀態同步進畫面；回傳聆聽是否已經結束（滿了或時間到）。 */
  const syncCounter = (index: number): boolean => {
    const c = counter;
    if (c === null) return true;
    const s = c.getState();
    setCount(index, s.count);
    if (s.completed) {
      settle(index);
      finishCompleted();
      return true;
    }
    if (!s.listening) {
      settle(index);
      halt();
      setPhase(opts.autoListen() ? 'missed' : 'ready');
      return true;
    }
    if ((counts[index] ?? 0) > listenBase) settle(index); // 收音中數到一遍就先顯示
    emit();
    return false;
  };

  const startListening = (index: number): void => {
    const base = counts[index] ?? 0;
    listenBase = base;
    if (base >= SHADOW_TARGET) {
      halt();
      setPhase('idle');
      return;
    }
    const c = createShadowCounter({ targetCount: SHADOW_TARGET, referenceMs: durationMs, now: deps.now });
    for (let k = 0; k < base; k += 1) c.addManual();
    counter = c;
    vad = vadConfigFor(durationMs > 0 ? durationMs : null);
    levels = []; // 每次開始聽都重新收集：背景噪音只取「開始聽」之後的前 300 ms
    limitMs = listenLimitMs(durationMs);
    epoch += 1;
    c.startListening();
    release = deps.holdUpdatePrompt();
    const token = run;
    tickHandle = deps.setInterval(() => {
      if (token !== run) return;
      c.tick();
      syncCounter(index);
    }, TICK_MS);
    setPhase('listening');
  };

  const onLevel = (db: number): void => {
    const c = counter;
    const index = active;
    if (c === null || index === null || phase !== 'listening') return; // 播放期間的音量不收
    level = levelOfDb(db);
    c.tick();
    if (c.getState().listening) {
      levels.push(db);
      const before = c.getState().count;
      c.reportAutoCount(countUtterances(levels, vad));
      if (c.getState().count > before) epoch += 1;
    }
    syncCounter(index);
  };

  const ensurePlayer = (): AudioPlayer => {
    if (player !== null) return player;
    const wrapped: PlayerDeps['resolve'] = async (source) => {
      const r = await opts.resolve(source);
      if (r.ok) durationMs = safeDuration(r.value.durationMs);
      return r;
    };
    const p = deps.createPlayer(wrapped);
    p.subscribe((s) => {
      if (!playbackLive) return;
      if (s.kind === 'loading' && phase !== 'loading') setPhase('loading');
      else if (s.kind === 'playing' && phase !== 'playing') setPhase('playing');
    });
    player = p;
    return p;
  };

  const play = async (index: number): Promise<void> => {
    const chunk = chunks[index];
    if (chunk === undefined) return;
    halt();
    const token = run;
    active = index;
    voice = null;
    result = null;
    durationMs = 0;
    limitMs = listenLimitMs(0);
    setPhase('loading');

    // 自動開始聽時，麥克風在這裡要（第一次按播放才會跳詢問）；要不到就只播、不聽。
    // 手動開始時，按「開始跟唸」才要（AC-T72-1）。
    const auto = opts.autoListen();
    if (auto) {
      const started = await deps.startMeter(onLevel);
      if (token !== run) {
        if (started.ok) started.value.stop();
        return;
      }
      meter = started.ok ? started.value : null;
      mic = started.ok ? 'ok' : micStateOf(started.error.name);
    }

    const p = ensurePlayer();
    playbackLive = true;
    const played = await p.play({ kind: 'text', text: chunk.sentence });
    if (token !== run) return;
    playbackLive = false;
    if (!played.ok) {
      halt();
      voice = { error: played.error, offline: deps.isOnline?.() === false };
      setPhase('failed');
      return;
    }
    if (played.value === 'stopped' || (auto && meter === null)) {
      halt();
      setPhase('idle');
      return;
    }
    if (!auto) {
      halt();
      setPhase('ready');
      return;
    }
    startListening(index);
  };

  const startShadow = async (): Promise<void> => {
    const index = active;
    if (phase !== 'ready' || index === null || starting) return;
    result = null;
    starting = true;
    const token = run;
    const started = await deps.startMeter(onLevel);
    if (token !== run) {
      if (started.ok) started.value.stop();
      return;
    }
    starting = false;
    if (!started.ok) {
      mic = micStateOf(started.error.name);
      halt();
      setPhase('idle');
      return;
    }
    meter = started.value;
    mic = 'ok';
    startListening(index);
  };

  const finishShadow = (): void => {
    const c = counter;
    const index = active;
    if (c === null || index === null || phase !== 'listening') return;
    // 尾巴那一遍還沒等到 700 ms 的靜音：補上靜音再數，讓剛唸完就按的那一遍也算。
    const tail = Array.from({ length: Math.ceil(vad.endSilenceMs / vad.frameMs) }, () => -100);
    const flushed = countUtterances([...levels, ...tail], { ...vad, minVoicedMs: FINISH_MIN_VOICED_MS });
    c.reportAutoCount(flushed);
    setCount(index, c.getState().count);
    settle(index);
    if (c.getState().completed) {
      finishCompleted();
      return;
    }
    halt();
    setPhase('ready');
  };

  return {
    getView(): ShadowView {
      view ??= { counts, active, phase, durationMs, limitMs, epoch, allDone: allDone(), mic, voice: phase === 'failed' ? voice : null, level, result };
      return view;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    play(index) {
      void play(index);
    },
    startShadow() {
      void startShadow();
    },
    finishShadow,
    stop() {
      halt();
      if (phase !== 'idle') setPhase('idle');
    },
    addManual(index) {
      if ((counts[index] ?? SHADOW_TARGET) >= SHADOW_TARGET) return;
      if (counter !== null && active === index && phase === 'listening') {
        counter.addManual();
        syncCounter(index);
        return;
      }
      setCount(index, (counts[index] ?? 0) + 1);
      if ((counts[index] ?? 0) >= SHADOW_TARGET) {
        active = index;
        finishCompleted();
      } else {
        emit();
      }
    },
  };
}
