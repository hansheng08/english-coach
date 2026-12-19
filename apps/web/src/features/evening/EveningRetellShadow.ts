// 跟讀改寫版的計次流程（ARCHITECTURE §4.16.5、§9.3；T-042a）。不碰 React；瀏覽器物件全由 `RetellDeps` 注入。
// 一遍＝播完整份 Senior 版（照 `senior[]` 一句一句排隊播）後，在上限內聽到使用者唸出一段（`countUtterances`）；
// 每次「聽」最多數 1 遍，避免句與句之間的停頓被數成好幾遍。「手動 +1」一直都在。計次只存在這個物件裡，不上傳、不存錄音、不寫資料庫。
// `features/evening` 不能 import `features/morning`，所以這裡是自己的一份（只重用 `audio/*`）。
import type { ApiErrorBody, Result } from '@english-coach/contracts';
import { createAudioPlayer } from '../../audio/player';
import type { AudioPlayer, PlayerDeps } from '../../audio/player';
import { startLevelMeter } from '../../audio/level-meter';
import type { LevelMeter, LevelMeterError } from '../../audio/level-meter';
import { createShadowCounter, listenLimitMs } from '../../audio/shadow-counter';
import type { ShadowCounter } from '../../audio/shadow-counter';
import { countUtterances, vadConfigFor } from '../../audio/vad';
import type { VadConfig } from '../../audio/vad';
import { holdUpdatePrompt } from '../../pwa/update';

/** AC-17：改寫版跟讀 3 遍。 */
export const RETELL_TARGET = 3;
/** 聽的時候固定每 20 ms 檢查一次上限（和音量 frame 同一個節奏）。 */
const TICK_MS = 20;

export type RetellPhase = 'idle' | 'loading' | 'playing' | 'listening' | 'missed' | 'failed';

/** 取得麥克風的結果：還沒要過、可用、被拒、找不到、其他失敗。 */
export type RetellMic = 'unknown' | 'ok' | 'denied' | 'not_found' | 'unavailable';

export type RetellVoiceError = ApiErrorBody['error'];

export type RetellView = {
  /** 已跟讀幾遍（0～3）。 */
  readonly count: number;
  readonly target: number;
  readonly phase: RetellPhase;
  /** 至少播過一次（按鈕改寫「再播一次」）。 */
  readonly played: boolean;
  /** 這次聆聽的上限（毫秒）。 */
  readonly limitMs: number;
  readonly mic: RetellMic;
  /** `phase` 是 `failed` 時的原因與當時是否斷線，其他時候是 `null`。 */
  readonly voice: { readonly error: RetellVoiceError; readonly offline: boolean } | null;
};

export type RetellDeps = {
  readonly createPlayer: (resolve: PlayerDeps['resolve']) => AudioPlayer;
  readonly startMeter: (onLevel: (db: number) => void) => Promise<Result<LevelMeter, LevelMeterError>>;
  readonly now: () => number;
  readonly setInterval: (fn: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
  readonly holdUpdatePrompt: () => () => void;
  /** 目前有沒有網路；沒有注入時當作有。 */
  readonly isOnline?: () => boolean;
};

/** 正式環境：真的 `<audio>`、麥克風、計時器與更新提示。 */
export function browserRetellDeps(): RetellDeps {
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
    holdUpdatePrompt,
    isOnline: () => window.navigator.onLine,
  };
}

/** 成員寫成函式屬性（不是方法），可以直接當事件處理函式傳出去。 */
export type RetellShadow = {
  readonly getView: () => RetellView;
  readonly subscribe: (listener: () => void) => () => void;
  /** 播整份 Senior 版，播完開始聽；播放中再按就從頭來（「再播一次」）。 */
  readonly play: () => void;
  /** 停止（不是暫停）：回待播，次數不變。 */
  readonly stop: () => void;
  /** 手動 +1，最多到目標。 */
  readonly addManual: () => void;
};

const micStateOf = (name: string): RetellMic => {
  if (name === 'NotAllowedError') return 'denied';
  if (name === 'NotFoundError') return 'not_found';
  return 'unavailable';
};

const safeDuration = (ms: number | null): number => (ms !== null && Number.isFinite(ms) && ms > 0 ? ms : 0);

export function createRetellShadow(opts: {
  readonly deps: RetellDeps;
  /** `diagnosis.senior[].text`，依句序。 */
  readonly sentences: readonly string[];
  readonly resolve: PlayerDeps['resolve'];
}): RetellShadow {
  const { deps, sentences } = opts;
  const listeners = new Set<() => void>();
  let count = 0;
  let phase: RetellPhase = 'idle';
  let played = false;
  let limitMs = listenLimitMs(0);
  let mic: RetellMic = 'unknown';
  let voice: RetellView['voice'] = null;
  let view: RetellView | null = null;

  // `run` 每次 halt 就加 1，讓晚到的非同步結果自己放棄。
  let run = 0;
  let player: AudioPlayer | null = null;
  let playbackLive = false;
  let meter: LevelMeter | null = null;
  let counter: ShadowCounter | null = null;
  let base = 0;
  let vad: VadConfig = vadConfigFor(null);
  let levels: number[] = [];
  let totalMs = 0;
  let tickHandle: unknown = null;
  let release: (() => void) | null = null;

  const emit = (): void => {
    view = null;
    for (const l of [...listeners]) l();
  };
  const setPhase = (next: RetellPhase): void => {
    phase = next;
    emit();
  };

  /** 停掉播放、麥克風、計時器，釋放更新提示；不改畫面狀態。 */
  const halt = (): void => {
    run += 1;
    playbackLive = false;
    player?.stop();
    if (tickHandle !== null) deps.clearInterval(tickHandle);
    tickHandle = null;
    meter?.stop();
    meter = null;
    counter = null;
    levels = [];
    const r = release;
    release = null;
    r?.();
  };

  /** 把計次狀態同步進畫面；回傳聆聽是否已經結束（數到一遍、滿了或時間到）。 */
  const syncCounter = (): boolean => {
    const c = counter;
    if (c === null) return true;
    const s = c.getState();
    count = Math.max(count, s.count);
    if (s.count > base || s.completed) {
      halt();
      setPhase('idle');
      return true;
    }
    if (!s.listening) {
      halt();
      setPhase('missed');
      return true;
    }
    return false;
  };

  const startListening = (): void => {
    base = count;
    const c = createShadowCounter({ targetCount: RETELL_TARGET, referenceMs: totalMs, now: deps.now });
    for (let k = 0; k < base; k += 1) c.addManual();
    counter = c;
    vad = vadConfigFor(totalMs > 0 ? totalMs : null);
    levels = []; // 背景噪音只取「開始聽」之後的前 300 ms
    limitMs = listenLimitMs(totalMs);
    c.startListening();
    release = deps.holdUpdatePrompt();
    const token = run;
    tickHandle = deps.setInterval(() => {
      if (token !== run) return;
      c.tick();
      syncCounter();
    }, TICK_MS);
    setPhase('listening');
  };

  const onLevel = (db: number): void => {
    const c = counter;
    if (c === null || phase !== 'listening') return; // 播放期間的音量不收
    c.tick();
    if (c.getState().listening) {
      levels.push(db);
      c.reportAutoCount(Math.min(1, countUtterances(levels, vad)));
    }
    syncCounter();
  };

  const ensurePlayer = (): AudioPlayer => {
    if (player !== null) return player;
    const wrapped: PlayerDeps['resolve'] = async (source) => {
      const r = await opts.resolve(source);
      if (r.ok) totalMs += safeDuration(r.value.durationMs);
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

  const play = async (): Promise<void> => {
    if (sentences.length === 0) return;
    halt();
    const token = run;
    voice = null;
    totalMs = 0;
    limitMs = listenLimitMs(0);
    played = true;
    setPhase('loading');

    // 麥克風只在這裡要（第一次按播放才會跳詢問）；要不到就只播、不聽，使用者用「手動 +1」。
    const started = await deps.startMeter(onLevel);
    if (token !== run) {
      if (started.ok) started.value.stop();
      return;
    }
    meter = started.ok ? started.value : null;
    mic = started.ok ? 'ok' : micStateOf(started.error.name);

    const p = ensurePlayer();
    playbackLive = true;
    const result = await p.play(sentences.map((text) => ({ kind: 'text' as const, text })));
    if (token !== run) return;
    playbackLive = false;
    if (!result.ok) {
      halt();
      voice = { error: result.error, offline: deps.isOnline?.() === false };
      setPhase('failed');
      return;
    }
    // 已滿 3 遍後再播只是再聽一次，不必再計次。
    if (result.value === 'stopped' || meter === null || count >= RETELL_TARGET) {
      halt();
      setPhase('idle');
      return;
    }
    startListening();
  };

  return {
    getView(): RetellView {
      view ??= { count, target: RETELL_TARGET, phase, played, limitMs, mic, voice: phase === 'failed' ? voice : null };
      return view;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    play() {
      void play();
    },
    stop() {
      halt();
      if (phase !== 'idle') setPhase('idle');
    },
    addManual() {
      if (count >= RETELL_TARGET) return;
      count += 1;
      // 手動加了就不必再聽這一遍；播放中則讓它播完。
      if (phase === 'listening' || count >= RETELL_TARGET) {
        halt();
        setPhase('idle');
        return;
      }
      emit();
    },
  };
}
