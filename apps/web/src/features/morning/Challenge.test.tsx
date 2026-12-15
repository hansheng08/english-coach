// @vitest-environment jsdom
import {
  ArticleIdSchema,
  CardIdSchema,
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
import type { AppError, ApiErrorBody, Card, CheckinEvent, Result, ShadowItem, ShadowResult } from '@english-coach/contracts';
import { maskWords } from '@english-coach/domain';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import type { AudioPlayer, PlaySource } from '../../audio/player';
import type { RecorderDeps } from '../../audio/recorder';
import { ChallengePage } from './ChallengePage';
import type { ReadyPlan } from './planFlow';
import type { ShadowDeps } from './shadow-session';

type SubmitFn = ApiClient['submitShadowAttempt'];
type PlayerError = ApiErrorBody['error'];
type PlayResult = Result<'ended' | 'stopped', PlayerError>;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
});

const TEXTS = [
  'The chip line / opened early.',
  'Engineers raise the yield rate / each week.',
  'We ramp up / now.',
  'Keep track of / every wafer.',
  'The test line / is brand new.',
];
const NAMES = ['chip line', 'yield rate', 'ramp up', 'keep track of', 'test line'] as const;
const PATH = StoragePathSchema.parse('00000000-0000-4000-8000-000000000001/tts/a.mp3');

function makePlan(opts: { readonly count?: number; readonly items?: readonly ShadowItem[] } = {}): ReadyPlan {
  const count = opts.count ?? 5;
  const items = [...(opts.items ?? TEXTS.slice(0, count).map((text): ShadowItem => ({ source: 'news', text, tts_path: null })))];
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
      sentences: TEXTS,
      chunks: NAMES.map((chunk, i) => ({ chunk, meaning_zh: `意思${String(i)}`, sentence_index: i })),
    },
    shadowItems: items,
    noonItems: [],
    cardIds: [],
    tonightQuestion: null,
    seedRemaining: null,
    meta: null,
    fallbackReason: null,
    noonFallbackReason: null,
  };
}

function makeResult(o: Partial<ShadowResult> = {}): ShadowResult {
  return {
    recognizedText: 'The chip line opened early',
    accuracy: 0.92,
    speedRatio: 0.78,
    pronScore: 72,
    passed: true,
    scoring: 'azure',
    meta: { sttProvider: ProviderIdSchema.parse('azure-speech'), pronProvider: ProviderIdSchema.parse('azure-speech') },
    ...o,
  };
}

/** 假播放器、假計時器、假麥克風音量計（不碰瀏覽器）。原音（帶 `repeat`）由測試決定何時播完。 */
function makeShadowFakes(o: { readonly meter?: 'denied' } = {}) {
  const originals: { readonly source: PlaySource; readonly repeat: number; readonly finish: () => void; readonly fail: (e: PlayerError) => void; stopped: boolean }[] = [];
  const created = vi.fn();
  const deps: ShadowDeps = {
    createPlayer: () => {
      created();
      const player: AudioPlayer = {
        play: vi.fn((source: PlaySource | readonly PlaySource[], opts?: { readonly repeat?: number }): Promise<PlayResult> => {
          const first = 'kind' in source ? source : source[0];
          if (first === undefined) return Promise.resolve(ok('stopped'));
          if (opts?.repeat === undefined) return Promise.resolve(ok('ended'));
          return new Promise<PlayResult>((resolve) => {
            const entry = {
              source: first,
              repeat: opts.repeat ?? 1,
              stopped: false,
              finish: () => {
                resolve(ok('ended'));
              },
              fail: (e: PlayerError) => {
                resolve(err(e));
              },
            };
            originals.push(entry);
          });
        }),
        stop: vi.fn(),
        getState: () => ({ kind: 'idle' }),
        subscribe: () => () => undefined,
      };
      return player;
    },
    startMeter: () =>
      Promise.resolve(o.meter === 'denied' ? err({ name: 'NotAllowedError', message: 'NotAllowedError' }) : err({ name: 'NotFoundError', message: 'NotFoundError' })),
    now: () => 0,
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (h) => {
      if (typeof h === 'number') window.clearInterval(h);
    },
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (h) => {
      if (typeof h === 'number') window.clearTimeout(h);
    },
    holdUpdatePrompt: () => () => undefined,
  };
  return { deps, originals, created };
}

type NodeLike = { readonly port: { onmessage: ((e: { readonly data: unknown }) => void) | null }; disconnect(): void };

/** 假錄音器依賴：`createRecorder` 照常跑，麥克風、AudioContext、worklet 都是假的。 */
function makeRecorderFakes(o: { readonly error?: string } = {}) {
  let node: NodeLike | null = null;
  const stops = { tracks: 0, closed: 0, holds: 0, released: 0 };
  const getUserMedia = vi.fn(async (): Promise<{ getTracks(): { stop(): void }[] }> => {
    await Promise.resolve();
    if (o.error !== undefined) throw Object.assign(new Error(o.error), { name: o.error });
    return {
      getTracks: () => [
        {
          stop: () => {
            stops.tracks += 1;
          },
        },
      ],
    };
  });
  const deps: RecorderDeps = {
    getUserMedia,
    createContext: () => ({
      sampleRate: 16000,
      audioWorklet: { addModule: () => Promise.resolve() },
      createMediaStreamSource: () => ({ connect: () => undefined, disconnect: () => undefined }),
      close: () => {
        stops.closed += 1;
        return Promise.resolve();
      },
    }),
    createNode: () => {
      node = { port: { onmessage: null }, disconnect: () => undefined };
      return node;
    },
    workletUrl: 'worklet.js',
    holdUpdate: () => {
      stops.holds += 1;
      return () => {
        stops.released += 1;
      };
    },
  };
  /** 送 `ms` 毫秒的聲音（16 kHz）。 */
  const speak = (ms: number): void => {
    node?.port.onmessage?.({ data: new Float32Array((16 * ms)).fill(0.1) });
  };
  return { deps, getUserMedia, speak, stops };
}

type Fakes = { readonly shadow: ReturnType<typeof makeShadowFakes>; readonly rec: ReturnType<typeof makeRecorderFakes> };

async function renderChallenge(f: Fakes, o: { readonly plan?: ReadyPlan; readonly client?: Partial<ApiClient> } = {}) {
  const plan = o.plan ?? makePlan();
  const submit = vi.fn<SubmitFn>(o.client?.submitShadowAttempt ?? (() => Promise.resolve(ok(makeResult()))));
  const checkin = vi.fn<(e: CheckinEvent) => Promise<Result<null, AppError>>>(o.client?.checkin ?? (() => Promise.resolve(ok(null))));
  const client: Partial<ApiClient> = {
    planToday: () => Promise.resolve(ok(plan)),
    getSettings: () => Promise.resolve(ok({ settings: SettingsSchema.parse({}), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(0) })),
    createCard: () => Promise.resolve(err({ kind: 'internal', message: 'x' })),
    ...o.client,
    submitShadowAttempt: submit,
    checkin,
  };
  const view = render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/shadow']}>
        <Routes>
          <Route path="/shadow" element={<ChallengePage shadow={f.shadow.deps} recorder={f.rec.deps} />} />
          <Route path="/" element={<p>首頁</p>} />
        </Routes>
      </MemoryRouter>
    </ApiProvider>,
  );
  await screen.findByText(/第 1 句／共 \d 句/u);
  await waitFor(() => {
    expect(f.shadow.originals.length).toBeGreaterThan(0);
  });
  return { ...view, client, submit, checkin };
}

const flush = () =>
  act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
const press = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.click(el);
    await Promise.resolve();
  });
  await flush();
};
const btn = (name: string | RegExp) => screen.getByRole('button', { name });
const manual = () => screen.getByRole('button', { name: /^手動 \+1：/ });

/** 讓最新的一次原音播完。 */
async function endOriginal(f: Fakes): Promise<void> {
  const last = f.shadow.originals[f.shadow.originals.length - 1];
  if (last === undefined) throw new Error('no original playback');
  await act(async () => {
    last.finish();
    await Promise.resolve();
  });
  await flush();
}

/** 原音播完後，用「手動 +1」把跟唸計到 2 次，進到錄音階段。 */
async function reachRecording(f: Fakes): Promise<void> {
  await endOriginal(f);
  await press(manual());
  await press(manual());
  await screen.findByRole('button', { name: '開始錄音' });
}

/** 錄 1 秒並停止。 */
async function recordOnce(f: Fakes, ms = 1000): Promise<void> {
  await press(btn('開始錄音'));
  await act(async () => {
    f.rec.speak(ms);
    await Promise.resolve();
  });
  await press(btn('停止'));
}

describe('ChallengePage sentence order', () => {
  it('(AC-T31-8) (TC-2) plays the original twice before the say bar, then the masked recording stage', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    await renderChallenge(f);
    expect(screen.getByRole('heading', { name: '第 1 句／共 5 句' })).toBeTruthy();
    expect(f.shadow.originals).toHaveLength(1);
    expect(f.shadow.originals[0]?.repeat).toBe(2);
    expect(f.shadow.originals[0]?.source).toEqual({ kind: 'text', text: 'The chip line opened early.' });
    expect(screen.queryByRole('button', { name: /^手動 \+1：/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '開始錄音' })).toBeNull();
    expect(screen.getByText(/The chip line \/ opened early\./u)).toBeTruthy();

    await endOriginal(f);
    expect(manual()).toBeTruthy();
    expect(screen.getByText(/The chip line \/ opened early\./u)).toBeTruthy();
    await press(manual());
    expect(screen.queryByRole('button', { name: '開始錄音' })).toBeNull();
    await press(manual());

    await screen.findByRole('button', { name: '開始錄音' });
    expect(screen.queryByRole('button', { name: /^手動 \+1：/ })).toBeNull();
    const masked = document.querySelectorAll('[data-masked="true"]');
    expect(masked.length).toBe(maskWords(TEXTS[0] ?? '').filter((t) => t.masked).length);
    expect(document.body.textContent).toContain('/');
    expect(document.body.textContent).not.toContain('chip');
  });

  it('(AC-T31-8) (TC-2) uses the signed-URL source when tts_path exists, and only a rewrite item has the source note', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const items: ShadowItem[] = [
      { source: 'rewrite', text: 'I would rebuild / the line first.', tts_path: PATH },
      { source: 'news', text: TEXTS[1] ?? '', tts_path: null },
    ];
    await renderChallenge(f, { plan: makePlan({ items }) });
    expect(f.shadow.originals[0]?.source).toEqual({ kind: 'path', path: PATH });
    expect(screen.getByText('來自昨晚的改寫答案')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '第 1 句／共 2 句' })).toBeTruthy();
  });

  it('(AC-T31-8) (TC-2) a failed original shows the reason and 再試一次 plays it again', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    await renderChallenge(f);
    await act(async () => {
      f.shadow.originals[0]?.fail({ kind: 'internal', message: 'x', retryable: true });
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText('這句的語音沒有載入。')).toBeTruthy();
    await press(btn('再試一次'));
    expect(f.shadow.originals).toHaveLength(2);
  });
});

describe('ChallengePage recording', () => {
  it('(AC-T31-9) (TC-3) a normal recording sends a WAV for this item', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const { submit } = await renderChallenge(f);
    await reachRecording(f);
    await press(btn('開始錄音'));
    expect(screen.getByText(/錄音中 0:00/u)).toBeTruthy();
    expect(document.querySelectorAll('[data-masked="true"]').length).toBeGreaterThan(0);
    await act(async () => {
      f.rec.speak(1500);
      await Promise.resolve();
    });
    await press(btn('停止'));
    expect(submit).toHaveBeenCalledTimes(1);
    const sent = submit.mock.calls[0]?.[0];
    expect(sent?.itemIndex).toBe(0);
    expect(sent?.planDate).toBe('2026-11-29');
    expect(new TextDecoder().decode(sent?.wav.slice(0, 4))).toBe('RIFF');
    expect(f.rec.stops.tracks).toBe(1);
  });

  it('(AC-T31-9) (TC-3) a recording shorter than 300 ms is not sent and the button comes back', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const { submit } = await renderChallenge(f);
    await reachRecording(f);
    await recordOnce(f, 200);
    expect(submit).not.toHaveBeenCalled();
    expect(btn('開始錄音')).toBeTruthy();
  });

  it('(AC-T31-9) (TC-3) 30 seconds stops by itself and sends', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const { submit } = await renderChallenge(f);
    await reachRecording(f);
    await press(btn('開始錄音'));
    await act(async () => {
      f.rec.speak(30_000);
      await Promise.resolve();
    });
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(f.rec.stops.tracks).toBe(1);
  });

  it('(AC-T31-9) (TC-3) leaving the page while recording releases the microphone and sends nothing', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const { submit, unmount } = await renderChallenge(f);
    await reachRecording(f);
    await press(btn('開始錄音'));
    unmount();
    await flush();
    expect(f.rec.stops.tracks).toBe(1);
    expect(f.rec.stops.released).toBe(f.rec.stops.holds);
    expect(submit).not.toHaveBeenCalled();
  });

  it('(AC-T31-9) (TC-3) 重錄 while recording stops the microphone and returns to 開始錄音', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const { submit } = await renderChallenge(f);
    await reachRecording(f);
    await press(btn('開始錄音'));
    await press(btn('重錄'));
    expect(f.rec.stops.tracks).toBe(1);
    expect(btn('開始錄音')).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('ChallengePage result and unlock', () => {
  it('(AC-T31-10) (AC-T31-11) (TC-4) a failed attempt shows the numbers, strikes missed words and blocks 下一句', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const result = makeResult({ accuracy: 0.6, speedRatio: 0.9, pronScore: 70, passed: false, recognizedText: 'The line opened' });
    await renderChallenge(f, { client: { submitShadowAttempt: vi.fn(() => Promise.resolve(ok(result))) } });
    await reachRecording(f);
    await recordOnce(f);
    const panel = screen.getByRole('region', { name: '結果' });
    expect(within(panel).getByText('60%')).toBeTruthy();
    expect(within(panel).getByText('90%')).toBeTruthy();
    expect(within(panel).getByText('達標 ≥ 80%')).toBeTruthy();
    expect(within(panel).getByText('達標 ≥ 70%')).toBeTruthy();
    expect(within(panel).getByText('只供參考，不影響解鎖')).toBeTruthy();
    expect(within(panel).queryByText(/解鎖了/u)).toBeNull();
    const missed = [...panel.querySelectorAll('del[data-diff="missed"]')].map((e) => e.textContent);
    expect(missed).toEqual(['chip', 'early.']);
    expect(within(panel).getByText('The chip line / opened early.')).toBeTruthy();
    expect((btn('下一句') as HTMLButtonElement).disabled).toBe(true);
    await press(btn('重錄'));
    expect(btn('開始錄音')).toBeTruthy();
  });

  it('(AC-T31-10) (AC-T31-11) (TC-4) the pass comes from passed, not from rounded numbers; null pronScore shows 無', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    // 79.6% 四捨五入是 80%，但伺服器說沒過：畫面不能解鎖。
    const result = makeResult({ accuracy: 0.796, speedRatio: 0.9, pronScore: null, passed: false, scoring: 'off' });
    await renderChallenge(f, { client: { submitShadowAttempt: vi.fn(() => Promise.resolve(ok(result))) } });
    await reachRecording(f);
    await recordOnce(f);
    const panel = screen.getByRole('region', { name: '結果' });
    expect(within(panel).getByText('80%')).toBeTruthy();
    expect(within(panel).getByText('無')).toBeTruthy();
    expect((btn('下一句') as HTMLButtonElement).disabled).toBe(true);
    expect(within(panel).getByText('逐字正確率').closest('[data-met]')?.getAttribute('data-met')).toBe('false');
    expect(within(panel).getByText('語速').closest('[data-met]')?.getAttribute('data-met')).toBe('true');
  });

  it('(AC-T31-11) (TC-4) five passes unlock each sentence, end with 回今天 and send exactly one checkin', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const { checkin } = await renderChallenge(f, { client: { checkin: () => Promise.resolve(err<AppError>({ kind: 'db_failed', message: 'x' })) } });
    for (let i = 0; i < 5; i += 1) {
      expect(screen.getByRole('heading', { name: `第 ${String(i + 1)} 句／共 5 句` })).toBeTruthy();
      await reachRecording(f);
      await recordOnce(f);
      if (i < 4) {
        expect(screen.getByText(`第 ${String(i + 2)} 句解鎖了`)).toBeTruthy();
        expect(checkin).not.toHaveBeenCalled();
        await press(btn('下一句'));
      }
    }
    expect(screen.getByText('全部過關')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '下一句' })).toBeNull();
    const home = screen.getByRole('link', { name: '回今天' });
    expect(home.getAttribute('href')).toBe('/');
    expect(checkin).toHaveBeenCalledTimes(1);
    expect(checkin).toHaveBeenCalledWith({ planDate: '2026-11-29', slot: 'morning', step: 'shadowing', status: 'completed' });
  });
});

describe('ChallengePage scoring failure', () => {
  const quota: AppError = { kind: 'quota_exhausted', provider: 'azure-speech', capability: 'pronunciation', message: 'x', retryAfterSec: null };

  it('(AC-T31-12) (TC-5) quota_exhausted shows the error card, does not unlock, and 重送 reuses the same recording', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const first = err(quota);
    const second = ok(makeResult());
    const saveSettings = vi.fn<ApiClient['saveSettings']>();
    const { submit } = await renderChallenge(f, { client: { submitShadowAttempt: vi.fn<SubmitFn>().mockResolvedValueOnce(first).mockResolvedValueOnce(second), saveSettings } });
    await reachRecording(f);
    await recordOnce(f);
    expect(screen.getByRole('alert').textContent).toBe('Azure 語音的免費額度用完了（評分），下個月再試。不會自動改用其他或付費供應商。');
    expect(screen.queryByText(/解鎖了/u)).toBeNull();
    expect(f.rec.getUserMedia).toHaveBeenCalledTimes(1);
    await press(btn('重送'));
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]?.[0].wav).toBe(submit.mock.calls[0]?.[0].wav);
    expect(f.rec.getUserMedia).toHaveBeenCalledTimes(1);
    expect(saveSettings).not.toHaveBeenCalled();
    expect(screen.getByText('第 2 句解鎖了')).toBeTruthy();
  });

  it('(AC-T31-12) (TC-5) rate_limited disables 重送 while the countdown runs', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const limited: AppError = { kind: 'rate_limited', provider: 'azure-speech', capability: 'pronunciation', message: 'x', retryAfterSec: 30 };
    const { submit } = await renderChallenge(f, { client: { submitShadowAttempt: () => Promise.resolve(err(limited)) } });
    await reachRecording(f);
    await recordOnce(f);
    const resend = screen.getByRole('button', { name: /^重送/u });
    expect((resend as HTMLButtonElement).disabled).toBe(true);
    expect(resend.textContent).toContain('30');
    fireEvent.click(resend);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('(AC-T31-12) (TC-5) 改用不評分 saves the setting first and then resends the same recording', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const order: string[] = [];
    const submitShadowAttempt = (): Promise<Result<ShadowResult, AppError>> => {
      order.push('submit');
      return Promise.resolve(order.length === 1 ? err(quota) : ok(makeResult({ pronScore: null, scoring: 'off' })));
    };
    const saveSettings = vi.fn(() => {
      order.push('save');
      return Promise.resolve(ok({ settings: SettingsSchema.parse({}), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(0) }));
    });
    await renderChallenge(f, { client: { submitShadowAttempt, saveSettings } });
    await reachRecording(f);
    await recordOnce(f);
    await press(btn('改用不評分'));
    expect(order).toEqual(['submit', 'save', 'submit']);
    expect(saveSettings).toHaveBeenCalledWith({ pronunciation: { scoring: false } });
    expect(screen.getByText('無')).toBeTruthy();
  });

  it('(AC-T31-12) (TC-5) when saving the setting fails the reason is shown and nothing is resent', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const saveSettings = vi.fn(() => Promise.resolve(err<AppError>({ kind: 'db_failed', message: 'x' })));
    const { submit } = await renderChallenge(f, { client: { submitShadowAttempt: () => Promise.resolve(err(quota)), saveSettings } });
    await reachRecording(f);
    await recordOnce(f);
    await press(btn('改用不評分'));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toBe('伺服器暫時存不了資料。');
    expect(btn('重送')).toBeTruthy();
  });
});

describe('ChallengePage microphone', () => {
  it('(AC-T31-13) (TC-6) while saying, a denied microphone gives the T-028c sentence and 手動 +1', async () => {
    const f: Fakes = { shadow: makeShadowFakes({ meter: 'denied' }), rec: makeRecorderFakes() };
    await renderChallenge(f);
    await endOriginal(f);
    await press(btn('播放下一句'));
    expect(screen.getByText(/麥克風沒開，改用「手動 \+1」計次。/u)).toBeTruthy();
    expect(manual()).toBeTruthy();
    expect(screen.getByRole('button', { name: '怎麼開麥克風' })).toBeTruthy();
  });

  it('(AC-T31-13) (TC-6) while saying, a missing microphone gives the not-found sentence', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    await renderChallenge(f);
    await endOriginal(f);
    await press(btn('播放下一句'));
    expect(screen.getByText(/找不到麥克風，改用「手動 \+1」計次。/u)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '怎麼開麥克風' })).toBeNull();
  });

  for (const name of ['NotAllowedError', 'NotFoundError'] as const) {
    it(`(AC-T31-13) (TC-6) recording with ${name} shows the sentence and link, cannot be skipped, and asks again on each press`, async () => {
      const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes({ error: name }) };
      const { submit } = await renderChallenge(f);
      await reachRecording(f);
      await press(btn('開始錄音'));
      expect(screen.getByText('麥克風沒開，跟讀闖關要錄音才能過關。')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^手動 \+1：/ })).toBeNull();
      expect(screen.queryByRole('button', { name: '下一句' })).toBeNull();
      expect(document.querySelectorAll('[data-masked="true"]').length).toBeGreaterThan(0);
      const link = screen.getByRole('button', { name: '怎麼開麥克風' });
      expect(screen.queryByRole('dialog')).toBeNull();
      await press(link);
      expect(screen.getByRole('dialog', { name: '怎麼開麥克風' })).toBeTruthy();
      await press(screen.getByRole('button', { name: '知道了' }));
      await press(btn('開始錄音'));
      expect(f.rec.getUserMedia).toHaveBeenCalledTimes(2);
      expect(submit).not.toHaveBeenCalled();
    });
  }
});

describe('ChallengePage save as card', () => {
  const card: Card = {
    id: CardIdSchema.parse('00000000-0000-4000-8000-0000000000c1'),
    chunk: 'chip line',
    meaningZh: null,
    exampleEn: null,
    synonyms: [],
    sourceSentence: null,
    sourceType: 'shadowing',
    schedule: { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null },
    priorityNew: false,
    ttsPath: null,
    generatedBy: null,
    createdAt: '2026-11-29T00:00:00+08:00',
    masteredAt: null,
  };

  async function toResult(f: Fakes, client: Partial<ApiClient>, plan?: ReadyPlan) {
    const r = await renderChallenge(f, { client, ...(plan === undefined ? {} : { plan }) });
    await reachRecording(f);
    await recordOnce(f);
    return r;
  }

  it('(AC-T31-14) (TC-7) a new card shows 已收錄, uses the shadowing source and enriches once', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const createCard = vi.fn(() => Promise.resolve(ok({ card, alreadyCollected: false })));
    const enrichCard = vi.fn(() => Promise.resolve(ok(card)));
    await toResult(f, { createCard, enrichCard });
    await press(btn('存成字卡'));
    expect(createCard).toHaveBeenCalledWith({ chunk: 'chip line', sourceSentence: 'The chip line opened early.', sourceType: 'shadowing', meaningZh: '意思0' });
    expect(screen.getByText('✓ 已收錄')).toBeTruthy();
    expect(enrichCard).toHaveBeenCalledTimes(1);
  });

  it('(AC-T31-14) (TC-7) a duplicate shows the full sentence and 已收藏, without enrich or an error style', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const createCard = vi.fn(() => Promise.resolve(ok({ card, alreadyCollected: true })));
    const enrichCard = vi.fn(() => Promise.resolve(ok(card)));
    await toResult(f, { createCard, enrichCard });
    await press(btn('存成字卡'));
    expect(screen.getByText(/已經在你的字卡裡了，這次沒有再新增一張。/u).textContent).toContain('chip line');
    expect(screen.getByText('已收藏')).toBeTruthy();
    expect(enrichCard).not.toHaveBeenCalled();
    expect(screen.queryByText(/沒有收進字卡/u)).toBeNull();
  });

  it('(AC-T31-14) (TC-7) a failure uses the collect reason and the button comes back', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const createCard = vi.fn(() => Promise.resolve(err<AppError>({ kind: 'db_failed', message: 'x' })));
    await toResult(f, { createCard });
    await press(btn('存成字卡'));
    expect(screen.getByRole('alert', { name: '' }).textContent).toContain('沒有收進字卡。伺服器暫時存不了資料。');
    expect(btn('再試一次')).toBeTruthy();
  });

  it('(AC-T31-14) (TC-7) a rewrite sentence has no core chunk, so no 存成字卡 button', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const items: ShadowItem[] = [{ source: 'rewrite', text: 'I would rebuild / the line first.', tts_path: null }];
    await toResult(f, {}, makePlan({ items }));
    expect(screen.getByRole('region', { name: '結果' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '存成字卡' })).toBeNull();
  });
});

describe('ChallengePage entry', () => {
  it('(AC-T31-7) (TC-1) a ready plan without shadow items goes back to the home page', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    const plan = makePlan({ items: [] });
    render(
      <ApiProvider runtime={makeTestApiRuntime({ client: { planToday: () => Promise.resolve(ok(plan)), getSettings: () => Promise.resolve(err<AppError>({ kind: 'internal', message: 'x' })) } })}>
        <MemoryRouter initialEntries={['/shadow']}>
          <Routes>
            <Route path="/shadow" element={<ChallengePage shadow={f.shadow.deps} recorder={f.rec.deps} />} />
            <Route path="/" element={<p>首頁</p>} />
          </Routes>
        </MemoryRouter>
      </ApiProvider>,
    );
    expect(await screen.findByText('首頁')).toBeTruthy();
  });

  it('(AC-T31-7) (TC-1) a pending plan shows the prep card like the reading page', async () => {
    const f: Fakes = { shadow: makeShadowFakes(), rec: makeRecorderFakes() };
    render(
      <ApiProvider
        runtime={makeTestApiRuntime({
          client: {
            planToday: () => Promise.resolve(ok({ status: 'pending' as const, planDate: PlanDateSchema.parse('2026-11-29') })),
            getSettings: () => Promise.resolve(err<AppError>({ kind: 'internal', message: 'x' })),
          },
        })}
      >
        <MemoryRouter initialEntries={['/shadow']}>
          <ChallengePage shadow={f.shadow.deps} recorder={f.rec.deps} />
        </MemoryRouter>
      </ApiProvider>,
    );
    expect(await screen.findByText('今天的素材還在準備')).toBeTruthy();
  });
});
