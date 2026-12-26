// @vitest-environment jsdom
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
import type { ApiClient } from '../../api';
import type { AppError, ProviderError, Result, TtsResponse } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import type { AudioPlayer, PlayerDeps } from '../../audio/player';
import type { LevelMeter, LevelMeterError } from '../../audio/level-meter';
import { MorningPage } from './MorningPage';
import type { ReadyPlan } from './planFlow';
import type { ShadowDeps } from './shadow-session';


// T-071：這個檔測的是播放流程，不下載語音（沒有 createObjectURL 時快取退回 signed URL，AC-T71-2）。
beforeEach(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: undefined });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
});

const sentences = ['The chip line / opened.', 'Engineers raise the yield rate / each week.'];

const PLAN: ReadyPlan = {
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
    chunks: [
      { chunk: 'chip line', meaning_zh: '意思0', sentence_index: 0 },
      { chunk: 'yield rate', meaning_zh: '意思1', sentence_index: 1 },
    ],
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

type Mic = 'ok' | 'NotAllowedError' | 'NotFoundError' | 'NotReadableError';

/** 假播放器（`tts` 的結果決定成敗）、假麥克風（`mic.current` 決定每次要的結果）、不動的計時器。 */
function makeFakes(o: { online?: boolean } = {}) {
  const mic: { current: Mic } = { current: 'NotAllowedError' };
  const startMeter = vi.fn(async (): Promise<Result<LevelMeter, LevelMeterError>> => {
    await Promise.resolve();
    if (mic.current === 'ok') return ok({ stop: () => undefined });
    return err({ name: mic.current, message: mic.current });
  });
  const played: string[] = [];
  const deps: ShadowDeps = {
    createPlayer: (resolve: PlayerDeps['resolve']): AudioPlayer => ({
      play: async (src) => {
        const s = 'kind' in src ? src : src[0];
        if (s === undefined) return ok('stopped');
        played.push(s.kind === 'text' ? s.text : s.path);
        const r = await resolve(s);
        return r.ok ? ok('ended') : err(r.error);
      },
      stop: () => undefined,
      getState: () => ({ kind: 'idle' }),
      subscribe: () => () => undefined,
    }),
    startMeter,
    now: () => 0,
    setInterval: () => 1,
    clearInterval: () => undefined,
    setTimeout: () => 1,
    clearTimeout: () => undefined,
    holdUpdatePrompt: () => () => undefined,
    isOnline: () => o.online ?? true,
  };
  return { deps, mic, startMeter, played };
}
type Fakes = ReturnType<typeof makeFakes>;

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

async function renderMorning(fakes: Fakes, tts: () => Promise<Result<TtsResponse, AppError>>) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 412 });
  const client: Partial<ApiClient> = {
    planToday: () => Promise.resolve(ok(PLAN)),
    getSettings: () =>
      Promise.resolve(ok({ settings: SettingsSchema.parse({ ui: { shadow_auto_listen: true } }), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(0) })),
    noonToday: () => Promise.resolve(err({ kind: 'internal', message: 'x' })),
    getArticlePublishedAt: () => Promise.resolve(ok('2026-11-24T04:00:00+00:00')),
    checkin: () => Promise.resolve(ok(null)),
    markArticleRead: () => Promise.resolve(ok(null)),
    tts,
  };
  render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/morning']}>
        <MorningPage shadow={fakes.deps} />
        <Where />
      </MemoryRouter>
    </ApiProvider>,
  );
  await screen.findByText(/Engineers raise/u);
  await act(async () => {});
}

const flush = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
const press = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.click(el);
    await Promise.resolve();
  });
  await flush();
};
const btn = (name: string | RegExp) => screen.getByRole('button', { name });
const statusText = () => document.querySelector('[data-say="status"]')?.textContent ?? '';
const goodTts = () => Promise.resolve(ok(TTS));
const failTts = (error: AppError) => () => Promise.resolve(err(error));

describe('T-028c 麥克風被拒與語音沒有載入', () => {
  it('(AC-T28-19) (TC-1) 被拒：原音照播、跟唸列換成被拒狀態與連結、不換頁、不自動打開說明；每次按播放都再試；允許後恢復自動計次', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes, goodTts);
    await press(btn('播放下一句'));
    expect(fakes.played).toHaveLength(1);
    expect(statusText()).toContain('麥克風沒開，改用「手動 +1」計次。');
    expect(statusText()).toContain('第 1 句・chip line');
    expect(screen.getByTestId('where').textContent).toBe('/morning');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: '怎麼開麥克風' })).toBeTruthy();
    expect(btn(/^手動 \+1：/)).toBeTruthy();

    await press(btn('播放下一句'));
    expect(fakes.startMeter).toHaveBeenCalledTimes(2);
    expect(fakes.played).toHaveLength(2);
    expect(statusText()).toContain('麥克風沒開');

    fakes.mic.current = 'ok';
    await press(btn('播放下一句'));
    expect(fakes.startMeter).toHaveBeenCalledTimes(3);
    expect(statusText()).toContain('正在聽，跟著唸一遍');
    expect(statusText()).not.toContain('麥克風沒開');
    expect(screen.queryByRole('button', { name: '怎麼開麥克風' })).toBeNull();
  });

  it('(AC-T28-19) (TC-1) 只有按「怎麼開麥克風」才打開說明，關掉後留在原狀態', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes, goodTts);
    await press(btn('播放下一句'));
    await press(btn('怎麼開麥克風'));
    const dialog = screen.getByRole('dialog', { name: '怎麼開麥克風' });
    expect(dialog.textContent).toContain('不開麥克風也能完成早上：每唸完一遍，按「手動 +1」。');
    await press(btn('知道了'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(statusText()).toContain('麥克風沒開，改用「手動 +1」計次。');
    expect(screen.getByTestId('where').textContent).toBe('/morning');
  });

  it('(AC-T28-20) (TC-2) 找不到麥克風與其他取得失敗：兩種不同的句子、都沒有說明連結、手動 +1 可用', async () => {
    const fakes = makeFakes();
    await renderMorning(fakes, goodTts);
    fakes.mic.current = 'NotFoundError';
    await press(btn('播放下一句'));
    expect(statusText()).toContain('找不到麥克風，改用「手動 +1」計次。');
    expect(screen.queryByRole('button', { name: '怎麼開麥克風' })).toBeNull();
    expect(btn(/^手動 \+1：/).getAttribute('aria-disabled')).toBeNull();

    fakes.mic.current = 'NotReadableError';
    await press(btn('播放下一句'));
    expect(statusText()).toContain('這次用不到麥克風，改用「手動 +1」計次。');
    expect(statusText()).not.toContain('找不到麥克風');
    expect(screen.queryByRole('button', { name: '怎麼開麥克風' })).toBeNull();
    await press(btn(/^手動 \+1：/));
    expect(btn(/^手動 \+1：/).getAttribute('aria-label')).toContain('目前跟唸 1／2');
  });

  it('(AC-T28-22) (TC-4) 額度用完：完整原因句（無、有 retryAfterSec）、到設定、再試一次會重送、手動 +1 可用', async () => {
    const fakes = makeFakes();
    const quota: ProviderError & { retryAfterSec: number | null } = {
      kind: 'quota_exhausted',
      provider: ProviderIdSchema.parse('azure-speech'),
      capability: 'tts',
      message: 'x',
      retryAfterSec: null,
    };
    let current: () => Promise<Result<TtsResponse, AppError>> = failTts(quota);
    await renderMorning(fakes, () => current());
    await press(btn('播放下一句'));
    expect(statusText()).toContain('這句的語音沒有載入。');
    expect(statusText()).toContain('Azure 語音的免費額度用完了（朗讀），下個月再試。不會自動改用其他或付費供應商。');
    const settings = screen.getByRole('link', { name: '到設定' });
    expect(settings.getAttribute('href')).toBe('/settings#providers');
    expect(btn(/^手動 \+1：/)).toBeTruthy();

    current = failTts({ ...quota, retryAfterSec: 150 });
    await press(btn(/再試一次/u));
    expect(fakes.played).toHaveLength(2);
    expect(statusText()).toContain('約 3 分鐘後可重送');
    expect(statusText()).not.toContain('下個月再試');

    current = failTts({ ...quota, retryAfterSec: 30 });
    await press(btn(/再試一次/u));
    expect(statusText()).toContain('約 30 秒後可重送');

    await press(btn(/^手動 \+1：/));
    expect(btn(/^手動 \+1：/).getAttribute('aria-label')).toContain('目前跟唸 1／2');

    current = goodTts;
    await press(btn(/再試一次/u));
    expect(fakes.played).toHaveLength(4);
    expect(statusText()).not.toContain('這句的語音沒有載入。');
  });

  it('(AC-T28-22) (TC-4) 斷線與其他錯誤：各自的句子，沒有「到設定」', async () => {
    const offline = makeFakes({ online: false });
    await renderMorning(offline, failTts({ kind: 'internal', message: 'x' }));
    await press(btn('播放下一句'));
    expect(statusText()).toContain('這句的語音沒有載入。');
    expect(statusText()).toContain('需要連網才能播放。');
    expect(screen.queryByRole('link', { name: '到設定' })).toBeNull();
    expect(btn(/再試一次/u)).toBeTruthy();
    cleanup();

    const online = makeFakes();
    await renderMorning(online, failTts({ kind: 'internal', message: 'x' }));
    await press(btn('播放下一句'));
    expect(statusText()).toContain('發生未預期的錯誤。');
    expect(statusText()).not.toContain('需要連網');
    expect(screen.queryByRole('link', { name: '到設定' })).toBeNull();
  });
});
