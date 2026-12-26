// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import {
  ArticleIdSchema,
  CardIdSchema,
  DEFAULT_TTS_VOICE,
  LlmModelIdSchema,
  NewsCategorySchema,
  NtdSchema,
  PlanDateSchema,
  ProviderIdSchema,
  SettingsSchema,
  SlotStartSchema,
  StoragePathSchema,
  err,
  ok,
  stripBreaks,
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

type PlayerError = ApiErrorBody['error'];
type PlayResult = Result<'ended' | 'stopped', PlayerError>;

// T-071：這個檔測的是播放流程，不下載語音（沒有 createObjectURL 時快取退回 signed URL，AC-T71-2）。
beforeEach(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: undefined });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
});

const sentences = [
  'The chip line / opened.',
  'Engineers raise the yield rate / each week.',
  'We ramp up / now.',
  'Keep track of / it.',
  'The test line / is new.',
];
const NAMES = ['chip line', 'yield rate', 'ramp up', 'keep track of', 'test line'] as const;

function makePlan(sentenceIndexes: readonly number[] = [0, 1, 2, 3, 4]): ReadyPlan {
  return {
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
      chunks: NAMES.map((chunk, i) => ({ chunk, meaning_zh: `意思${String(i)}`, sentence_index: sentenceIndexes[i] ?? i })),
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
}

const TTS: TtsResponse = {
  audioUrl: 'https://example.com/a.mp3',
  path: StoragePathSchema.parse('00000000-0000-4000-8000-000000000001/tts/a.mp3'),
  durationMs: 1000,
  cached: true,
  meta: { ttsProvider: ProviderIdSchema.parse('azure-speech'), voice: DEFAULT_TTS_VOICE },
};

/** 假時鐘、假播放器、假音量計、假更新提示：不碰瀏覽器。 */
function makeFakes(o: { mic?: 'ok' | 'denied'; durationMs?: number | null } = {}) {
  let t = 0;
  let nextId = 1;
  const intervals = new Map<number, { fn: () => void; ms: number; at: number }>();
  const timeouts = new Map<number, { fn: () => void; at: number }>();
  const meters: { cb: (db: number) => void; stopped: boolean; stop: ReturnType<typeof vi.fn> }[] = [];
  const holds: { released: number }[] = [];
  const listeners = new Set<(s: PlayerState) => void>();
  const played: string[] = [];
  let finish: ((r: PlayResult) => void) | null = null;
  const stopped: PlayResult = ok('stopped');
  const ended: PlayResult = ok('ended');

  const playerStop = vi.fn(() => {
    const f = finish;
    finish = null;
    f?.(stopped);
  });
  const player: AudioPlayer = {
    play: vi.fn(async (src: PlaySource | readonly PlaySource[]): Promise<PlayResult> => {
      const s = 'kind' in src ? src : src[0];
      if (s === undefined) return stopped;
      played.push(s.kind === 'text' ? s.text : s.path);
      for (const l of [...listeners]) l({ kind: 'loading', source: s });
      return await new Promise<PlayResult>((resolve) => {
        finish = resolve;
        void (async () => {
          const failed: Result<never, PlayerError> = err({ kind: 'internal', message: 'x', retryable: true });
          const r = await (resolveRef.current?.(s) ?? Promise.resolve(failed));
          if (!r.ok) {
            resolve(err(r.error));
            return;
          }
          for (const l of [...listeners]) l({ kind: 'playing', source: s, repeat: { index: 0, total: 1 } });
        })();
      });
    }),
    stop: playerStop,
    getState: () => ({ kind: 'idle' }),
    subscribe: (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
  const resolveRef: { current: Parameters<ShadowDeps['createPlayer']>[0] | null } = { current: null };

  const startMeter = vi.fn(async (cb: (db: number) => void): Promise<Result<LevelMeter, LevelMeterError>> => {
    await Promise.resolve();
    if (o.mic === 'denied') return err({ name: 'NotAllowedError', message: 'NotAllowedError' });
    const stop = vi.fn(() => {
      meter.stopped = true;
    });
    const meter = { cb, stopped: false, stop };
    meters.push(meter);
    return ok({ stop });
  });
  const holdUpdatePrompt = vi.fn(() => {
    const hold = { released: 0 };
    holds.push(hold);
    return () => {
      hold.released += 1;
    };
  });

  const deps: ShadowDeps = {
    createPlayer: (resolve) => {
      resolveRef.current = async (s) => {
        const r = await resolve(s);
        if (r.ok && o.durationMs !== undefined) return ok({ url: r.value.url, durationMs: o.durationMs });
        return r;
      };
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
    holdUpdatePrompt,
  };

  const fakes = {
    deps,
    playerStop,
    startMeter,
    holdUpdatePrompt,
    holds,
    meters,
    played,
    /** 讓目前這一次播放播完。 */
    endPlayback: () => {
      const f = finish;
      finish = null;
      f?.(ended);
    },
    /** 時鐘往前走，期間的計時器照順序觸發。 */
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
    /** 時鐘直接跳過去，不觸發計時器（模擬計時器還沒輪到、但音量 frame 先到）。 */
    jump: (ms: number) => {
      t += ms;
    },
    /** 送一個音量 frame（只有麥克風還開著才收得到）。 */
    level: (db: number, frames = 1) => {
      const m = meters[meters.length - 1];
      if (m === undefined || m.stopped) return;
      for (let i = 0; i < frames; i += 1) m.cb(db);
    },
    /** 一遍跟唸：300 ms 背景＋一段有聲音＋安靜 800 ms。 */
    utterance: () => {
      fakes.level(-60, 15);
      fakes.level(-20, 60);
      fakes.level(-60, 40);
    },
  };
  return fakes;
}
type Fakes = ReturnType<typeof makeFakes>;

type RenderOpts = { readonly client?: Partial<ApiClient>; readonly width?: number; readonly plan?: ReadyPlan };

async function renderMorning(fakes: Fakes, o: RenderOpts = {}) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: o.width ?? 1024 });
  const plan = o.plan ?? makePlan();
  const client: Partial<ApiClient> = {
    planToday: () => Promise.resolve(ok(plan)),
    // 這個檔測的是播完自動開始聽的流程（AC-T72-2）；預設手動的流程在 shadow-t072.test.tsx。
    getSettings: () =>
      Promise.resolve(ok({ settings: SettingsSchema.parse({ ui: { shadow_auto_listen: true } }), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(0) })),
    noonToday: () => Promise.resolve(err({ kind: 'internal', message: 'x' })),
    getArticlePublishedAt: () => Promise.resolve(ok('2026-11-24T04:00:00+00:00')),
    checkin: () => Promise.resolve(ok(null)),
    markArticleRead: () => Promise.resolve(ok(null)),
    tts: () => Promise.resolve(ok(TTS)),
    createCard: () => Promise.resolve(err({ kind: 'internal', message: 'x' })),
    lookupSelection: () =>
      Promise.resolve(ok({ meaningZh: '提高速度', meta: { llmModel: LlmModelIdSchema.parse('gemini-3.5-flash-lite'), provider: ProviderIdSchema.parse('gemini') } })),
    ...o.client,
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
  return { ...view, client };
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
const manual = () => screen.getByRole('button', { name: /^手動 \+1：/ });
const openSheet = async (name: string) => {
  await press(screen.getAllByRole('button', { name: new RegExp(`^${name}$`, 'iu') })[0] as HTMLElement);
  return screen.getByRole('dialog', { name });
};
/** 清單每一列的次數點（不含跟唸卡自己的）。 */
const rowCounts = () => [...document.querySelectorAll('li [data-count]')].map((e) => e.getAttribute('data-count'));
const closeSheet = () => press(btn('關閉'));
const statusText = () => document.querySelector('[data-say="status"]')?.textContent ?? '';
const sentenceOf = (i: number) => stripBreaks(sentences[i] ?? '');
const hasText = (re: RegExp) => screen.queryAllByText(re).length > 0;

/** 從按下「播放整句」到進入聆聽。 */
async function playSheet(fakes: Fakes, name: string) {
  await openSheet(name);
  await press(btn('播放整句'));
  await flush();
  await act(async () => {
    fakes.endPlayback();
    await Promise.resolve();
  });
  await flush();
}

describe('T-028b 閱讀頁跟唸', () => {
  it('(AC-T28-7) (TC-1) sheet 有播放整句、跟唸 N/2、手動 +1；播整句、播完開始聽；沒有麥克風只是不聽', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes);
    await openSheet('yield rate');
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：yield rate，目前跟唸 0／2');
    expect(statusText()).toContain('0／2');
    await press(btn('播放整句'));
    await flush();
    expect(fakes.played).toEqual([sentenceOf(1)]);
    expect(fakes.holdUpdatePrompt).not.toHaveBeenCalled();
    await act(async () => {
      fakes.endPlayback();
      await Promise.resolve();
    });
    await flush();
    expect(statusText()).toContain('正在聽，跟著唸一遍');
  });

  it('(AC-T28-7) (TC-1) 麥克風失敗：整句照播、沒有新文字，手動 +1 照常可用', async () => {
    const fakes = makeFakes({ mic: 'denied' });
    await renderMorning(fakes);
    await openSheet('yield rate');
    await press(btn('播放整句'));
    await flush();
    expect(fakes.played).toEqual([sentenceOf(1)]);
    await act(async () => {
      fakes.endPlayback();
      await Promise.resolve();
    });
    await flush();
    expect(statusText()).not.toContain('正在聽');
    expect(statusText()).toContain('第 2 句・yield rate');
    await press(manual());
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：yield rate，目前跟唸 1／2');
  });

  it('(AC-T28-8) (TC-2) 狀態流程：載入中、播放中、聆聽中、時間到沒數到、停止、計滿、五句都滿', async () => {
    const fakes = makeFakes({ durationMs: 1000 });
    await renderMorning(fakes);
    expect(statusText()).toContain('第 1 句・chip line');
    await press(btn('播放下一句'));
    await flush();
    expect(statusText()).toContain('播放中・第 1 句・chip line');
    expect(btn('停止播放')).toBeTruthy();
    await press(btn('停止播放'));
    expect(statusText()).toContain('第 1 句・chip line');
    expect(statusText()).toContain('0／2');

    await press(btn('播放下一句'));
    await flush();
    await act(async () => {
      fakes.endPlayback();
      await Promise.resolve();
    });
    await flush();
    expect(statusText()).toContain('正在聽，跟著唸一遍');
    expect(btn('停止聆聽')).toBeTruthy();
    act(() => {
      fakes.advance(4000);
    });
    expect(statusText()).toContain('沒有聽到聲音。再播一次，或唸完按「手動 +1」。');
    expect(btn('再播一次')).toBeTruthy();

    await press(manual());
    await press(manual());
    expect(statusText()).toContain('chip line 跟唸完成 2／2');
    act(() => {
      fakes.advance(2000);
    });
    expect(statusText()).toContain('第 2 句・yield rate');
    for (let k = 0; k < 4; k += 1) {
      await press(manual());
      await press(manual());
      act(() => {
        fakes.advance(2000);
      });
    }
    expect(statusText()).toContain('5 句都跟唸 2 遍了，早上第 1 步完成。');
    expect(screen.getByRole('link', { name: '回今天' }).getAttribute('href')).toBe('/');
    expect(screen.queryByRole('button', { name: /^手動 \+1/ })).toBeNull();
  });

  it('(AC-T28-8) (TC-2) 計滿後 2 秒內：狀態列仍是剛計滿那句，「手動 +1」與播放改作用在下一句', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes);
    await press(manual());
    await press(manual());
    expect(statusText()).toContain('chip line 跟唸完成 2／2');
    expect(manual().getAttribute('aria-disabled')).toBeNull();
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：yield rate，目前跟唸 0／2');
    await press(btn('播放下一句'));
    await flush();
    expect(fakes.played).toEqual(['Engineers raise the yield rate each week.']);
  });

  it('(AC-T28-8) (TC-2) 語音載入中：沒有預先產生的音檔，先顯示「語音載入中…」', async () => {
    const fakes = makeFakes();
    let release: (v: Awaited<ReturnType<ApiClient['tts']>>) => void = () => undefined;
    const tts = vi.fn<ApiClient['tts']>(
      () =>
        new Promise((r) => {
          release = r;
        }),
    );
    await renderMorning(fakes, { client: { tts } });
    await press(btn('播放下一句'));
    await flush();
    expect(statusText()).toContain('語音載入中…');
    expect(btn('停止播放')).toBeTruthy();
    await act(async () => {
      release(ok(TTS));
      await Promise.resolve();
    });
    await flush();
    expect(statusText()).toContain('播放中');
  });

  it('(AC-T28-9) (TC-3) 清單：計滿的語塊 2 點亮、跟唸進度 N／5 句、目前句跟著播放改變', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes);
    expect(hasText(/跟唸進度 0／5 句/u)).toBe(true);
    await press(manual());
    await press(manual());
    act(() => {
      fakes.advance(2000);
    });
    expect(hasText(/跟唸進度 1／5 句/u)).toBe(true);
    expect(rowCounts()).toEqual(['2', '0', '0', '0', '0']);
    expect(statusText()).toContain('第 2 句・yield rate');
    await playSheet(fakes, 'ramp up');
    await closeSheet();
    expect(statusText()).toContain('第 3 句・ramp up');
  });

  it('(AC-T28-9) (TC-3) 兩個語塊在同一句：各算一次、各要 2 遍；播的整句有 data-speaking', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes, { plan: makePlan([0, 1, 2, 3, 0]) });
    await openSheet('chip line');
    await press(btn('播放整句'));
    await flush();
    expect(document.querySelector('[data-sentence="0"]')?.getAttribute('data-speaking')).toBe('true');
    expect(document.querySelector('[data-sentence="1"]')?.getAttribute('data-speaking')).toBeNull();
    await press(manual());
    await press(manual());
    await closeSheet();
    expect(rowCounts()).toEqual(['2', '0', '0', '0', '0']);
    await press(btn('test line意思4')); // 這句的文字裡沒有 test line，從清單開
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：test line，目前跟唸 0／2');
  });

  it('(AC-T28-10) (TC-4) 手動 +1：加到 2 為止、sheet 裡 aria-disabled 並寫「這句已經 2／2」；五句都滿後不再有手動 +1', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes);
    await openSheet('yield rate');
    for (let k = 0; k < 3; k += 1) await press(manual());
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：yield rate，目前跟唸 2／2');
    expect(manual().getAttribute('aria-disabled')).toBe('true');
    expect(hasText(/這句已經 2／2/u)).toBe(true);
    await closeSheet();
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：chip line，目前跟唸 0／2');
  });

  it('(AC-T28-11) (TC-5) 一次只播一句：關閉 sheet 先停播並釋放麥克風；切語塊再播新的；離開頁面也釋放；次數只在記憶體', async () => {
    const fakes = makeFakes();
    const { unmount } = await renderMorning(fakes);
    await openSheet('yield rate');
    await press(btn('播放整句'));
    await flush();
    await closeSheet();
    expect(fakes.playerStop).toHaveBeenCalled();
    expect(fakes.meters[0]?.stop).toHaveBeenCalledTimes(1);
    await openSheet('ramp up');
    await press(btn('播放整句'));
    await flush();
    expect(fakes.played).toEqual([sentenceOf(1), sentenceOf(2)]);
    unmount();
    expect(fakes.meters[1]?.stop).toHaveBeenCalledTimes(1);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('(AC-T28-11) (TC-5) 自動計次與手動 +1 都累加，到 2 為止', async () => {
    const fakes = makeFakes({ durationMs: 2000 });
    await renderMorning(fakes);
    await playSheet(fakes, 'yield rate');
    act(() => {
      fakes.utterance();
    });
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：yield rate，目前跟唸 1／2');
    await press(manual());
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：yield rate，目前跟唸 2／2');
    expect(fakes.meters[0]?.stop).toHaveBeenCalledTimes(1);
  });

  it('(AC-T28-12) (TC-6) 五個都計滿恰好送一次 reading completed；四個不送；失敗不顯示錯誤', async () => {
    const fakes = makeFakes();
    const checkin = vi.fn<NonNullable<ApiClient['checkin']>>(() => Promise.resolve(err({ kind: 'internal', message: 'x' })));
    await renderMorning(fakes, { client: { checkin } });
    const reading = () => checkin.mock.calls.filter(([e]) => e.step === 'reading');
    for (let k = 0; k < 4; k += 1) {
      await press(manual());
      await press(manual());
      act(() => {
        fakes.advance(2000);
      });
    }
    expect(reading()).toHaveLength(0);
    await press(manual());
    await press(manual());
    expect(reading()).toHaveLength(1);
    expect(reading()[0]?.[0]).toEqual({ planDate: '2026-11-29', slot: 'morning', step: 'reading', status: 'completed' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(reading()).toHaveLength(1);
  });

  it('(AC-T28-13) (TC-7) 不上傳：整個流程 fetch 為 0，只有 tts 與 checkin；沒有錄音', async () => {
    const fakes = makeFakes();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const tts = vi.fn(() => Promise.resolve(ok(TTS)));
    const uploadEveningAudio = vi.fn<ApiClient['uploadEveningAudio']>(() => Promise.resolve(ok(null)));
    const { client } = await renderMorning(fakes, { client: { tts, uploadEveningAudio } });
    await playSheet(fakes, 'yield rate');
    act(() => {
      fakes.utterance();
    });
    await press(manual());
    // T-071：計畫 ready 後會背景預載各語塊句子，所以 tts 不只呼叫 1 次；每次呼叫的都是計畫裡的句子。
    expect(tts).toHaveBeenCalledWith(sentenceOf(1));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(uploadEveningAudio).not.toHaveBeenCalled();
    expect(client.checkin).toBeDefined();
  });

  it('(AC-T28-14) (TC-8) 麥克風只在按播放時才要；手動 +1、開關 sheet 都不要', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes);
    expect(fakes.startMeter).toHaveBeenCalledTimes(0);
    await press(manual());
    await openSheet('yield rate');
    await closeSheet();
    expect(fakes.startMeter).toHaveBeenCalledTimes(0);
    await press(btn('播放下一句'));
    await flush();
    expect(fakes.startMeter).toHaveBeenCalledTimes(1);
    await press(btn('停止播放'));
    await openSheet('ramp up');
    await press(btn('播放整句'));
    await flush();
    expect(fakes.startMeter).toHaveBeenCalledTimes(2);
  });

  it('(AC-T28-14) (TC-8) 要不到權限：該句照播、不聽', async () => {
    const fakes = makeFakes({ mic: 'denied' });
    await renderMorning(fakes);
    await press(btn('播放下一句'));
    await flush();
    expect(fakes.played).toHaveLength(1);
    expect(fakes.holdUpdatePrompt).not.toHaveBeenCalled();
  });

  it('(AC-T28-15) (TC-9) 開始聽才延後更新提示；聽完、計滿、被打斷、離開頁面都釋放且只釋放一次', async () => {
    const fakes = makeFakes({ durationMs: 1000 });
    const { unmount } = await renderMorning(fakes);
    await playSheet(fakes, 'yield rate');
    expect(fakes.holdUpdatePrompt).toHaveBeenCalledTimes(1);
    act(() => {
      fakes.advance(4000); // 時間到
    });
    expect(fakes.holds[0]?.released).toBe(1);
    await press(btn('播放整句'));
    await flush();
    await act(async () => {
      fakes.endPlayback();
      await Promise.resolve();
    });
    await press(manual());
    await press(manual()); // 計滿
    expect(fakes.holds[1]?.released).toBe(1);
    await closeSheet();
    await playSheet(fakes, 'ramp up');
    await closeSheet(); // 被打斷
    expect(fakes.holds[2]?.released).toBe(1);
    await playSheet(fakes, 'keep track of');
    unmount();
    expect(fakes.holds[3]?.released).toBe(1);
    expect(fakes.holds).toHaveLength(4);
  });

  it('(AC-T28-16) (TC-10) 觸控：查詢列出現時跟唸列收起；收錄後跟唸列回來，按播放收錄卡收起，按手動 +1 不收', async () => {
    const fakes = makeFakes();
    const createCard = vi.fn<ApiClient['createCard']>((req) =>
      Promise.resolve(
        ok({
          card: {
            id: CardIdSchema.parse('00000000-0000-4000-8000-000000000009'),
            chunk: req.chunk,
            meaningZh: null,
            exampleEn: null,
            synonyms: [],
            sourceSentence: null,
            sourceType: 'news' as const,
            schedule: { state: 'collected' as const, correctCount: 0, intervalStep: 0, dueDate: null },
            priorityNew: false,
            ttsPath: null,
            generatedBy: null,
            createdAt: '2026-11-29T00:00:00+08:00',
            masteredAt: null,
          },
          alreadyCollected: false,
        }),
      ),
    );
    await renderMorning(fakes, { width: 360, client: { createCard } });
    expect(screen.queryByRole('button', { name: '播放下一句' })).not.toBeNull();
    const root = document.querySelector('[data-sentence]')?.parentElement;
    if (!root) throw new Error('no article text');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = (node.textContent ?? '').indexOf('each week');
      if (at === -1) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 'each week'.length);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      break;
    }
    document.dispatchEvent(new Event('selectionchange'));
    document.dispatchEvent(Object.assign(new Event('pointerup'), { pointerType: 'touch' }));
    await act(() => new Promise<void>((r) => setTimeout(r, 650)));
    expect(screen.queryByRole('dialog', { name: '反白的詞句' })).not.toBeNull();
    expect(screen.queryByRole('button', { name: '播放下一句' })).toBeNull();
    await press(btn('＋ 收錄'));
    await flush();
    expect(screen.queryByRole('button', { name: '播放下一句' })).not.toBeNull();
    expect(screen.queryByRole('dialog', { name: '反白的詞句' })).not.toBeNull();
    fireEvent.pointerDown(manual().querySelector('b') ?? manual());
    await press(manual());
    expect(manual().getAttribute('aria-label')).toContain('目前跟唸 1／2');
    expect(screen.queryByRole('dialog', { name: '反白的詞句' })).not.toBeNull();
    fireEvent.pointerDown(btn('播放下一句'));
    await press(btn('播放下一句'));
    await flush();
    expect(screen.queryByRole('dialog', { name: '反白的詞句' })).toBeNull();
    expect(fakes.played).toHaveLength(1);
  });

  it('(AC-T28-18) (TC-12) 流程與規則：沒有原型 import、沒有色碼、沒有新文案、控制 ≥48px', () => {
    const files = ['MorningPage.tsx', 'ChunkSheet.tsx', 'SayBar.tsx', 'shadow-session.ts', 'useShadowSession.ts', 'Say.module.css', 'Morning.module.css'];
    for (const f of files) {
      const text = readFileSync(new URL(f, import.meta.url), 'utf8');
      expect(text, f).not.toMatch(/docs\/design\/prototype/);
      if (f.endsWith('.css')) expect(text, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    }
    // 檔名放在變數裡：Vite 會把 `new URL('字面值', import.meta.url)` 改寫成網址，readFileSync 讀不到。
    const sayFile = 'SayBar.tsx';
    const cssFile = 'Say.module.css';
    const reportFile = '../../../../../docs/reports/T-028b.md';
    const say = readFileSync(new URL(sayFile, import.meta.url), 'utf8');
    const copy = [
      '播放整句',
      '播放下一句',
      '再播一次',
      '語音載入中…',
      '沒有聽到聲音。再播一次，或唸完按「手動 +1」。',
      '正在聽，跟著唸一遍',
      '早上第 1 步完成。',
      '回今天',
      '這句已經 2／2',
    ];
    for (const s of copy) expect(say, s).toContain(s);
    const css = readFileSync(new URL(cssFile, import.meta.url), 'utf8');
    expect(css).toMatch(/min-height:\s*calc\(var\(--space-tap-min\) \+ var\(--space-1\)\)/);
    expect(css).toMatch(/min-width:\s*112px/);
    const report = readFileSync(new URL(reportFile, import.meta.url), 'utf8');
    expect(report).toContain('frontend-design');
    expect(report).toContain('原型');
    expect(report).toContain('token');
  });

  it('(AC-T28-25) (TC-13) 上限到了：一個 frame 內進入「時間到沒數到」、串流已釋放；上限後才來的聲音不再加', async () => {
    const fakes = makeFakes({ durationMs: 1000 });
    await renderMorning(fakes);
    await playSheet(fakes, 'yield rate');
    expect(statusText()).toContain('正在聽');
    act(() => {
      fakes.level(-60, 15);
      fakes.advance(3980);
    });
    expect(statusText()).toContain('正在聽');
    act(() => {
      fakes.advance(20);
    });
    expect(statusText()).toContain('沒有聽到聲音');
    expect(fakes.meters[0]?.stop).toHaveBeenCalledTimes(1);
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：yield rate，目前跟唸 0／2');

    // 計時器還沒輪到、音量 frame 先到：上限已過，這個 frame 不計次。
    await press(btn('播放整句'));
    await flush();
    await act(async () => {
      fakes.endPlayback();
      await Promise.resolve();
    });
    act(() => {
      fakes.level(-60, 15);
      fakes.jump(4000);
      fakes.level(-20, 60);
      fakes.level(-60, 40);
    });
    expect(statusText()).toContain('沒有聽到聲音');
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：yield rate，目前跟唸 0／2');
  });

  it('(AC-T28-26) (TC-14) 背景噪音只取開始聽之後的前 300 ms；播放期間的音量不收；再開始聽重新收集', async () => {
    const fakes = makeFakes({ durationMs: 2000 });
    await renderMorning(fakes);
    await openSheet('yield rate');
    await press(btn('播放整句'));
    await flush();
    act(() => {
      fakes.level(-10, 100); // 播放期間漏進麥克風的聲音
    });
    await act(async () => {
      fakes.endPlayback();
      await Promise.resolve();
    });
    act(() => {
      fakes.utterance();
    });
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：yield rate，目前跟唸 1／2');

    // 另一例：開始聽後前 300 ms 就有聲音 → 背景被高估，數不到。
    const other = makeFakes({ durationMs: 2000 });
    cleanup();
    await renderMorning(other);
    await playSheet(other, 'ramp up');
    act(() => {
      other.level(-20, 15);
      other.level(-20, 60);
      other.level(-60, 40);
    });
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：ramp up，目前跟唸 0／2');
    act(() => {
      other.advance(6000);
    });
    expect(statusText()).toContain('沒有聽到聲音');
    await press(btn('播放整句'));
    await flush();
    await act(async () => {
      other.endPlayback();
      await Promise.resolve();
    });
    act(() => {
      other.utterance();
    });
    expect(manual().getAttribute('aria-label')).toBe('手動 +1：ramp up，目前跟唸 1／2');
  });
});
