// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import {
  ArticleIdSchema,
  DEFAULT_TTS_VOICE,
  NewsCategorySchema,
  NtdSchema,
  PlanDateSchema,
  ProviderIdSchema,
  SettingsSchema,
  SlotStartSchema,
  StoragePathSchema,
  err,
  ok,
} from '@english-coach/contracts';
import type { ApiErrorBody, Result, TtsResponse } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import type { AudioPlayer, PlaySource, PlayerState } from '../../audio/player';
import type { LevelMeter, LevelMeterError } from '../../audio/level-meter';
import { MorningPage } from './MorningPage';
import type { ReadyPlan } from './planFlow';
import type { ShadowDeps } from './shadow-session';

type PlayResult = Result<'ended' | 'stopped', ApiErrorBody['error']>;

beforeEach(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: undefined });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
});

const sentences = ['The chip line / opened.', 'Engineers raise the yield rate / each week.'];
const NAMES = ['chip line', 'yield rate'] as const;

const plan: ReadyPlan = {
  status: 'ready',
  planDate: PlanDateSchema.parse('2026-11-29'),
  plannedCategory: NewsCategorySchema.parse('ai'),
  actualCategory: NewsCategorySchema.parse('ai'),
  categorySkipped: [],
  isFallbackArticle: false,
  article: {
    id: ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'),
    title: 'Mock article',
    sourceName: 'Mock Source',
    originalUrl: 'https://example.com/original',
    rewrittenText: 'x',
    sentences,
    chunks: NAMES.map((chunk, i) => ({ chunk, meaning_zh: `意思${String(i)}`, sentence_index: i })),
  },
  shadowItems: [],
  noonItems: [],
  cardIds: [],
  tonightQuestion: null,
  seedRemaining: null,
  meta: null,
  fallbackReason: null,
  noonFallbackReason: null,
};

const TTS: TtsResponse = {
  audioUrl: 'https://example.com/a.mp3',
  path: StoragePathSchema.parse('00000000-0000-4000-8000-000000000001/tts/a.mp3'),
  durationMs: 1000,
  cached: true,
  meta: { ttsProvider: ProviderIdSchema.parse('azure-speech'), voice: DEFAULT_TTS_VOICE },
};

/** 假時鐘、假播放器、假音量計：不碰瀏覽器。 */
function makeFakes(o: { mic?: 'ok' | 'denied' } = {}) {
  let t = 0;
  let nextId = 1;
  const intervals = new Map<number, { fn: () => void; ms: number; at: number }>();
  const timeouts = new Map<number, { fn: () => void; at: number }>();
  const meters: { cb: (db: number) => void; stopped: boolean }[] = [];
  const listeners = new Set<(s: PlayerState) => void>();
  let finish: ((r: PlayResult) => void) | null = null;
  const resolveRef: { current: Parameters<ShadowDeps['createPlayer']>[0] | null } = { current: null };

  const player: AudioPlayer = {
    play: vi.fn(async (src: PlaySource | readonly PlaySource[]): Promise<PlayResult> => {
      const s = 'kind' in src ? src : src[0];
      if (s === undefined) return ok('stopped');
      for (const l of [...listeners]) l({ kind: 'loading', source: s });
      return await new Promise<PlayResult>((resolve) => {
        finish = resolve;
        void (async () => {
          const r = await (resolveRef.current?.(s) ?? Promise.resolve(err({ kind: 'internal', message: 'x', retryable: true } as const)));
          if (!r.ok) {
            resolve(err(r.error));
            return;
          }
          for (const l of [...listeners]) l({ kind: 'playing', source: s, repeat: { index: 0, total: 1 } });
        })();
      });
    }),
    stop: vi.fn(() => {
      const f = finish;
      finish = null;
      f?.(ok('stopped'));
    }),
    getState: () => ({ kind: 'idle' }),
    subscribe: (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
  const startMeter = vi.fn(async (cb: (db: number) => void): Promise<Result<LevelMeter, LevelMeterError>> => {
    await Promise.resolve();
    if (o.mic === 'denied') return err({ name: 'NotAllowedError', message: 'NotAllowedError' });
    const meter = { cb, stopped: false };
    meters.push(meter);
    return ok({
      stop: () => {
        meter.stopped = true;
      },
    });
  });
  const deps: ShadowDeps = {
    createPlayer: (resolve) => {
      resolveRef.current = resolve;
      return player;
    },
    startMeter,
    now: () => t,
    setInterval: (fn, ms) => {
      const id = nextId++;
      intervals.set(id, { fn, ms, at: t + ms });
      return id;
    },
    clearInterval: (h) => {
      if (typeof h === 'number') intervals.delete(h);
    },
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timeouts.set(id, { fn, at: t + ms });
      return id;
    },
    clearTimeout: (h) => {
      if (typeof h === 'number') timeouts.delete(h);
    },
    holdUpdatePrompt: () => () => undefined,
  };
  const fakes = {
    deps,
    startMeter,
    meters,
    endPlayback: () => {
      const f = finish;
      finish = null;
      f?.(ok('ended'));
    },
    advance: (ms: number) => {
      let left = ms;
      while (left > 0) {
        const step = Math.min(10, left);
        left -= step;
        t += step;
        for (const [id, iv] of [...intervals]) {
          while (t >= iv.at && intervals.has(id)) {
            iv.at += iv.ms;
            iv.fn();
          }
        }
        for (const [id, to] of [...timeouts]) {
          if (t >= to.at && timeouts.delete(id)) to.fn();
        }
      }
    },
    level: (db: number, frames = 1) => {
      const m = meters[meters.length - 1];
      if (m === undefined || m.stopped) return;
      for (let i = 0; i < frames; i += 1) m.cb(db);
    },
    /** 一遍跟唸：300 ms 背景＋一段有聲音（不等靜音結束）。 */
    speak: () => {
      fakes.level(-60, 15);
      fakes.level(-20, 60);
    },
  };
  return fakes;
}
type Fakes = ReturnType<typeof makeFakes>;

async function renderMorning(fakes: Fakes, o: { auto?: boolean; width?: number; settings?: 'missing' } = {}) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: o.width ?? 1024 });
  const client: Partial<ApiClient> = {
    planToday: () => Promise.resolve(ok(plan)),
    getSettings: () =>
      o.settings === 'missing'
        ? Promise.resolve(err({ kind: 'internal', message: 'x' }))
        : Promise.resolve(
            ok({
              settings: SettingsSchema.parse({ ui: { shadow_auto_listen: o.auto === true } }),
              slotStart: SlotStartSchema.parse({}),
              paidUsageThisMonthNtd: NtdSchema.parse(0),
            }),
          ),
    noonToday: () => Promise.resolve(err({ kind: 'internal', message: 'x' })),
    getArticlePublishedAt: () => Promise.resolve(ok('2026-11-24T04:00:00+00:00')),
    checkin: () => Promise.resolve(ok(null)),
    markArticleRead: () => Promise.resolve(ok(null)),
    tts: () => Promise.resolve(ok(TTS)),
  };
  const view = render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/morning']}>
        <MorningPage shadow={fakes.deps} />
      </MemoryRouter>
    </ApiProvider>,
  );
  await screen.findByText(/Engineers raise/u);
  await act(async () => {});
  return view;
}

const press = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.click(el);
    await Promise.resolve();
  });
};
const flush = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
const btn = (name: string | RegExp) => screen.getByRole('button', { name });
const statusText = () => document.querySelector('[data-say="status"]')?.textContent ?? '';
const feedback = () => document.querySelector('[data-say="feedback"]');
const phase = () => document.querySelector('[data-phase]')?.getAttribute('data-phase');
const meter = () => screen.getByRole('meter', { name: '音量' });

/** 按「播放下一句」並讓語音播完。 */
async function playToEnd(fakes: Fakes) {
  await press(btn('播放下一句'));
  await flush();
  await act(async () => {
    fakes.endPlayback();
    await Promise.resolve();
  });
  await flush();
}
/** 手動模式：播完後按「開始跟唸」，進入聆聽。 */
async function startListening(fakes: Fakes) {
  await playToEnd(fakes);
  await press(btn('開始跟唸'));
  await flush();
}

describe('T-072 早上第 1 步跟唸互動', () => {
  it('(AC-T72-1) (TC-1) default is manual: after playback it waits in ready, no mic yet; 開始跟唸 asks for the mic and listens', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes);
    await playToEnd(fakes);
    expect(phase()).toBe('ready');
    expect(statusText()).not.toContain('正在聽');
    expect(fakes.startMeter).toHaveBeenCalledTimes(0);
    await press(btn('開始跟唸'));
    await flush();
    expect(fakes.startMeter).toHaveBeenCalledTimes(1);
    expect(phase()).toBe('listening');
    expect(statusText()).toContain('正在聽');
  });

  it('(AC-T72-1) (TC-1) settings that cannot be read count as manual; stopping while playing goes back to idle; a denied mic after 開始跟唸 shows the mic notice', async () => {
    const fakes = makeFakes({ mic: 'denied' });
    await renderMorning(fakes, { settings: 'missing' });
    await press(btn('播放下一句'));
    await flush();
    await press(btn('停止播放'));
    expect(phase()).toBe('idle');
    await playToEnd(fakes);
    expect(phase()).toBe('ready');
    await press(btn('開始跟唸'));
    await flush();
    expect(phase()).toBe('idle');
    expect(statusText()).toContain('手動 +1');
  });

  it('(AC-T72-2) (TC-2) with the setting on, playback ends straight into listening', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes, { auto: true });
    await playToEnd(fakes);
    expect(phase()).toBe('listening');
    expect(fakes.startMeter).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: '開始跟唸' })).toBeNull();
  });

  it('(AC-T72-4) (TC-5) the level bar follows each 20 ms db frame: quiet is low, speech is high, and it returns to 0 after stopping', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes);
    await startListening(fakes);
    const value = () => Number(meter().getAttribute('aria-valuenow'));
    act(() => {
      fakes.level(-60);
    });
    expect(value()).toBe(0);
    act(() => {
      fakes.level(-20);
    });
    expect(value()).toBe(80);
    act(() => {
      fakes.level(-35);
    });
    expect(value()).toBe(50);
    await press(btn('停止聆聽'));
    expect(screen.queryByRole('meter')).toBeNull();
    expect(phase()).toBe('idle');
  });

  it('(AC-T72-5) (AC-T72-6) (TC-6) (TC-7) 唸完了 after speaking keeps the count; with no speech it is 沒有收到聲音; the second pass reads 這句完成', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes);
    await startListening(fakes);
    // 沒說話就按「唸完了」
    await press(btn('唸完了'));
    expect(phase()).toBe('ready');
    expect(feedback()?.textContent).toBe('沒有收到聲音，請再試一次');
    expect(feedback()?.getAttribute('role')).toBe('status');
    expect(fakes.meters[0]?.stopped).toBe(true);

    // 說了一遍（還沒等到靜音結束）就按「唸完了」
    await press(btn('開始跟唸'));
    await flush();
    expect(feedback()).toBeNull(); // 開始跟唸時清掉
    act(() => {
      fakes.speak();
    });
    await press(btn('唸完了'));
    expect(feedback()?.textContent).toBe('✓ 已收到第 1 遍（1 / 2）');
    expect(btn(/^手動 \+1：chip line，目前跟唸 1／2/u)).toBeTruthy();

    // 第 2 遍
    await press(btn('開始跟唸'));
    await flush();
    act(() => {
      fakes.speak();
    });
    await press(btn('唸完了'));
    expect(feedback()?.textContent).toBe('✓ 這句完成（2 / 2）');
    expect(statusText()).toContain('chip line 跟唸完成 2／2');
  });

  it('(AC-T72-5) (TC-6) the silence limit still ends listening by itself, back to ready with 沒有收到聲音', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes);
    await startListening(fakes);
    act(() => {
      fakes.advance(60000);
    });
    expect(phase()).toBe('ready');
    expect(feedback()?.textContent).toBe('沒有收到聲音，請再試一次');
    await press(btn('再播一次'));
    expect(feedback()).toBeNull(); // 下一次播放時清掉
  });

  it('(AC-T72-10) (TC-11) the boundary: the evening retell, the challenge page and /tts know nothing about shadow_auto_listen', () => {
    const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
    // 設定存在 `profile.settings` jsonb，不加 migration；這裡只檢查指定不改的檔案。
    const untouched = [
      '../evening/EveningRetellShadow.ts',
      './ChallengeSentence.tsx',
      './ChallengePage.tsx',
      '../../../../../supabase/functions/api/tts.ts',
    ];
    for (const f of untouched) expect(read(f), f).not.toMatch(/shadow_auto_listen|autoListen|startShadow|finishShadow/u);
  });

  it('(AC-T72-7) (TC-8) the 怎麼練習 guide is open by default with three steps, and collapses and opens again', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes);
    const details = document.querySelector('details');
    const summary = screen.getByText('怎麼練習');
    expect(details?.open).toBe(true);
    expect(details?.querySelectorAll('ol > li')).toHaveLength(3);
    expect(summary.tagName).toBe('SUMMARY');
    expect(details?.textContent).toContain('開始跟唸');
    expect(details?.textContent).toContain('唸完了');
    details?.removeAttribute('open');
    expect(details?.open).toBe(false);
    details?.setAttribute('open', '');
    expect(details?.open).toBe(true);
  });
});
