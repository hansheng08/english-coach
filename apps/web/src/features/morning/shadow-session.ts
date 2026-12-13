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

export type SayPhase = 'idle' | 'loading' | 'playing' | 'listening' | 'missed' | 'completed' | 'failed';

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
  /** 播語塊 `index` 所在的整句，播完開始聽。 */
  readonly play: (index: number) => void;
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

  /** 把計次狀態同步進畫面；回傳聆聽是否已經結束（滿了或時間到）。 */
  const syncCounter = (index: number): boolean => {
    const c = counter;
    if (c === null) return true;
    const s = c.getState();
    setCount(index, s.count);
    if (s.completed) {
      finishCompleted();
      return true;
    }
    if (!s.listening) {
      halt();
      setPhase('missed');
      return true;
    }
    emit();
    return false;
  };

  const startListening = (index: number): void => {
    const base = counts[index] ?? 0;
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
    durationMs = 0;
    limitMs = listenLimitMs(0);
    setPhase('loading');

    // 麥克風只在這裡要（第一次按播放才會跳詢問）；要不到就只播、不聽。
    const started = await deps.startMeter(onLevel);
    if (token !== run) {
      if (started.ok) started.value.stop();
      return;
    }
    meter = started.ok ? started.value : null;
    mic = started.ok ? 'ok' : micStateOf(started.error.name);

    const p = ensurePlayer();
    playbackLive = true;
    const result = await p.play({ kind: 'text', text: chunk.sentence });
    if (token !== run) return;
    playbackLive = false;
    if (!result.ok) {
      halt();
      voice = { error: result.error, offline: deps.isOnline?.() === false };
      setPhase('failed');
      return;
    }
    if (result.value === 'stopped' || meter === null) {
      halt();
      setPhase('idle');
      return;
    }
    startListening(index);
  };

  return {
    getView(): ShadowView {
      view ??= { counts, active, phase, durationMs, limitMs, epoch, allDone: allDone(), mic, voice: phase === 'failed' ? voice : null };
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
