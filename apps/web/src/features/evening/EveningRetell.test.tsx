// @vitest-environment jsdom
import { AnswerIdSchema, err, ok, QuestionIdSchema } from '@english-coach/contracts';
import type { ApiErrorBody, AppError, CheckinEvent, Result } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { EveningRetellSource } from '../../api/client';
import { makeTestApiRuntime } from '../../api/test/fakes';
import type { AudioPlayer, PlaySource } from '../../audio/player';
import type { LevelMeterError } from '../../audio/level-meter';
import { EveningRetellPage } from './EveningRetellPage';
import { markChunks } from './EveningRetellMarks';
import { voiceLine } from './EveningRetellMessages';
import type { RetellDeps } from './EveningRetellShadow';

afterEach(() => {
  cleanup();
});

const ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');
const QUESTION_ID = QuestionIdSchema.parse('00000000-0000-4000-a000-000000000001');
const SENIOR = ['I usually spend my evenings practicing English.', 'It keeps my speaking sharp.', 'I practice every day.'];

function makeSource(selected: readonly number[]): EveningRetellSource {
  return {
    questionId: QUESTION_ID,
    senior: SENIOR,
    upgradeChunks: [
      { chunk: 'spend my evenings', meaning_zh: '把晚上時間花在', example_en: 'I spend my evenings reading.', senior_index: 0 },
      { chunk: 'keeps my speaking sharp', meaning_zh: '讓口說維持敏銳', example_en: 'Daily practice keeps my speaking sharp.', senior_index: 1 },
      { chunk: 'practice every day', meaning_zh: '每天練習', example_en: 'I practice every day.', senior_index: 2 },
    ],
    selectedUpgradeIndexes: selected,
  };
}

const QUOTA: ApiErrorBody['error'] = { kind: 'quota_exhausted', provider: 'azure-speech', capability: 'tts', message: 'x', retryable: false };

type Setup = {
  readonly source?: EveningRetellSource | null;
  readonly play?: Result<'ended' | 'stopped', ApiErrorBody['error']>;
  readonly mic?: LevelMeterError;
  readonly checkin?: (e: CheckinEvent) => Promise<Result<null, AppError>>;
  readonly online?: boolean;
};

/** 假的播放器、麥克風音量計與計時器；`level` 把音量送進計次。 */
function makeShadowDeps(s: Setup) {
  const plays: PlaySource[][] = [];
  const stops = vi.fn();
  let onLevel: (db: number) => void = () => undefined;
  const meterStops = vi.fn();
  const player: AudioPlayer = {
    play: (sources) => {
      plays.push('kind' in sources ? [sources] : [...sources]);
      return Promise.resolve(s.play ?? ok('ended'));
    },
    stop: stops,
    getState: () => ({ kind: 'idle' }),
    subscribe: () => () => undefined,
  };
  const startMeter = vi.fn((cb: (db: number) => void) => {
    onLevel = cb;
    return Promise.resolve(s.mic === undefined ? ok({ stop: meterStops }) : err(s.mic));
  });
  const deps: RetellDeps = {
    createPlayer: () => player,
    startMeter,
    now: () => 0,
    setInterval: () => 1,
    clearInterval: () => undefined,
    holdUpdatePrompt: () => () => undefined,
    isOnline: () => s.online ?? true,
  };
  /** 1 段 1.2 秒的聲音：前 300 ms 當背景噪音，唸完安靜 0.8 秒＝數到 1 遍。 */
  const sayOnce = (): void => {
    for (let i = 0; i < 15; i += 1) onLevel(-60);
    for (let i = 0; i < 60; i += 1) onLevel(-20);
    for (let i = 0; i < 40; i += 1) onLevel(-60);
  };
  return { deps, plays, startMeter, meterStops, sayOnce, stops };
}

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
};

async function renderRetell(s: Setup = {}) {
  const shadow = makeShadowDeps(s);
  const checkin = vi.fn<(e: CheckinEvent) => Promise<Result<null, AppError>>>(s.checkin ?? (() => Promise.resolve(ok(null))));
  const source = s.source === undefined ? makeSource([0, 2]) : s.source;
  const read = vi.fn(() => Promise.resolve(ok(source)));
  const runtime = makeTestApiRuntime({ client: { readEveningRetellSource: read, checkin } });
  const view = render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter initialEntries={[`/evening/retell/${ANSWER_ID}`]}>
        <Routes>
          <Route path="/evening/retell/:answerId" element={<EveningRetellPage deps={shadow.deps} />} />
          <Route path="/evening/cue/:answerId" element={<p>CUE PAGE</p>} />
          <Route path="/evening" element={<p>EVENING PAGE</p>} />
          <Route path="/" element={<p>HOME</p>} />
        </Routes>
      </MemoryRouter>
    </ApiProvider>,
  );
  await flush();
  return { ...view, shadow, checkin, read };
}

/** 按播放並等播放完、開始聽。 */
async function playOnce(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: /^(播放 Senior 版|再播一次)$/u }));
  await flush();
}

describe('EveningRetellPage playback and the marked chunks', () => {
  it('(AC-T42-1) (TC-1) plays every Senior sentence in order through the queue, can play again, and shows 0／3', async () => {
    const r = await renderRetell();
    expect(await screen.findByRole('heading', { level: 1, name: '跟讀 Senior 版' })).toBeTruthy();
    expect(screen.getByText('0／3')).toBeTruthy();
    const list = within(screen.getByRole('list', { name: 'Senior 版' }));
    expect(list.getAllByRole('listitem').map((li) => li.textContent)).toEqual(SENIOR);
    expect(r.shadow.startMeter).not.toHaveBeenCalled(); // 打開頁面不要麥克風

    await playOnce();
    expect(r.shadow.plays).toEqual([SENIOR.map((text) => ({ kind: 'text', text }))]);
    await playOnce(); // 按鈕現在叫「再播一次」
    expect(r.shadow.plays).toHaveLength(2);
    expect(r.shadow.plays[1]).toEqual(r.shadow.plays[0]);
  });

  it('(AC-T42-1) (TC-1) the selected chunks 0 and 2 are bold-underlined in the text; chunk 1 is not', async () => {
    await renderRetell({ source: makeSource([0, 2]) });
    const list = await screen.findByRole('list', { name: 'Senior 版' });
    const marked = [...list.querySelectorAll('strong')].map((el) => el.textContent);
    expect(marked).toEqual(['spend my evenings', 'practice every day']);
    expect(screen.getByText('粗底線是你勾選的升級語塊。')).toBeTruthy();
  });

  it('(AC-T42-1) (TC-1) with no chunk selected nothing is marked and no legend is shown', async () => {
    await renderRetell({ source: makeSource([]) });
    const list = await screen.findByRole('list', { name: 'Senior 版' });
    expect(list.querySelectorAll('strong')).toHaveLength(0);
    expect(screen.queryByText('粗底線是你勾選的升級語塊。')).toBeNull();
  });

  it('(AC-T42-1) (TC-1) markChunks matches case-insensitively, skips overlaps and chunks that are not in the sentence', () => {
    expect(markChunks('I Spend My Evenings here.', ['spend my evenings'])).toEqual([
      { text: 'I ', marked: false },
      { text: 'Spend My Evenings', marked: true },
      { text: ' here.', marked: false },
    ]);
    expect(markChunks('keep it up', ['keep it', 'it up', 'missing']).map((p) => [p.text, p.marked])).toEqual([
      ['keep it', true],
      [' up', false],
    ]);
    expect(markChunks('plain', [])).toEqual([{ text: 'plain', marked: false }]);
  });

  it('(AC-T42-1) (TC-1) a first answer that is missing goes back to /evening', async () => {
    await renderRetell({ source: null });
    expect(await screen.findByText('EVENING PAGE')).toBeTruthy();
  });
});

describe('EveningRetellPage counting and the switch', () => {
  it('(AC-T42-2) (TC-2) the switch is disabled at 0, 1 and 2 passes; at 3 the finish line appears and it can be pressed', async () => {
    const r = await renderRetell();
    const sw = (): HTMLElement => screen.getByRole('button', { name: '切換到無稿提示模式' });
    expect(sw().hasAttribute('disabled')).toBe(true);
    expect(screen.queryByText('3 遍完成，可以切換到無稿提示模式')).toBeNull();

    // 自動計次：播完開始聽，唸一遍就 +1。
    await playOnce();
    act(() => {
      r.shadow.sayOnce();
    });
    expect(screen.getByText('1／3')).toBeTruthy();

    // 手動 +1 一直都在。
    fireEvent.click(screen.getByRole('button', { name: '手動 +1' }));
    expect(screen.getByText('2／3')).toBeTruthy();
    expect(sw().hasAttribute('disabled')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '手動 +1' }));
    expect(screen.getByText('3／3')).toBeTruthy();
    expect(screen.getByText('3 遍完成，可以切換到無稿提示模式')).toBeTruthy();
    expect(sw().hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('button', { name: '手動 +1' }).hasAttribute('disabled')).toBe(true); // 不會超過 3

    fireEvent.click(sw());
    expect(await screen.findByText('CUE PAGE')).toBeTruthy();
  });

  it('(AC-T42-2) (TC-2) 手動 +1 is there from the start, even before anything is played', async () => {
    await renderRetell();
    const manual = await screen.findByRole('button', { name: '手動 +1' });
    expect(manual.hasAttribute('disabled')).toBe(false);
    fireEvent.click(manual);
    expect(screen.getByText('1／3')).toBeTruthy();
  });

  it('(AC-T42-2) (TC-2) one listening counts at most one pass, even when the reading has several breaks', async () => {
    const r = await renderRetell();
    await playOnce();
    act(() => {
      r.shadow.sayOnce();
      r.shadow.sayOnce(); // 第一遍已經數到，這次聽已結束；不會再加
    });
    expect(screen.getByText('1／3')).toBeTruthy();
  });

  it('(AC-T42-2) (TC-2) the count is not sent anywhere: no request other than the check-in is made', async () => {
    const r = await renderRetell();
    await playOnce();
    act(() => {
      r.shadow.sayOnce();
    });
    expect(r.checkin).toHaveBeenCalledTimes(1);
    expect(r.checkin.mock.calls.every(([e]) => e.step === 'first_answer')).toBe(true);
  });
});

describe('EveningRetellPage check-ins', () => {
  it('(AC-T42-5) (TC-5) opening the page sends first_answer completed once; leaving before 3 passes never sends rewrite_shadow', async () => {
    const r = await renderRetell();
    await screen.findByRole('heading', { level: 1, name: '跟讀 Senior 版' });
    const first = r.checkin.mock.calls.map(([e]) => e);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ slot: 'evening', step: 'first_answer', status: 'completed' });
    fireEvent.click(screen.getByRole('button', { name: '手動 +1' }));
    fireEvent.click(screen.getByRole('button', { name: '手動 +1' }));
    r.unmount();
    expect(r.checkin.mock.calls.filter(([e]) => e.step === 'rewrite_shadow')).toHaveLength(0);
    expect(r.checkin).toHaveBeenCalledTimes(1);
  });

  it('(AC-T42-5) (TC-5) switching at 3 passes sends rewrite_shadow completed exactly once', async () => {
    const r = await renderRetell();
    await screen.findByRole('heading', { level: 1, name: '跟讀 Senior 版' });
    for (let i = 0; i < 3; i += 1) fireEvent.click(screen.getByRole('button', { name: '手動 +1' }));
    expect(r.checkin.mock.calls.filter(([e]) => e.step === 'rewrite_shadow')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '切換到無稿提示模式' }));
    await screen.findByText('CUE PAGE');
    const steps = r.checkin.mock.calls.map(([e]) => e.step);
    expect(steps.filter((s) => s === 'first_answer')).toHaveLength(1);
    expect(steps.filter((s) => s === 'rewrite_shadow')).toHaveLength(1);
    const sent = r.checkin.mock.calls.map(([e]) => e);
    for (const e of sent) expect(e).toMatchObject({ slot: 'evening', status: 'completed' });
  });

  it('(AC-T42-5) (TC-5) failed check-ins do not block the page or the switch', async () => {
    await renderRetell({ checkin: () => Promise.reject(new Error('offline')) });
    await screen.findByRole('heading', { level: 1, name: '跟讀 Senior 版' });
    for (let i = 0; i < 3; i += 1) fireEvent.click(screen.getByRole('button', { name: '手動 +1' }));
    fireEvent.click(screen.getByRole('button', { name: '切換到無稿提示模式' }));
    expect(await screen.findByText('CUE PAGE')).toBeTruthy();
  });
});

describe('EveningRetellPage failures', () => {
  it('(AC-T42-6) (TC-6) a TTS failure shows its reason, nothing is counted, and 手動 +1 still works', async () => {
    await renderRetell({ play: err(QUOTA) });
    await screen.findByRole('heading', { level: 1, name: '跟讀 Senior 版' });
    await playOnce();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(voiceLine(QUOTA, false));
    expect(alert.textContent.length).toBeGreaterThan(0);
    expect(screen.getByText('0／3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '手動 +1' }));
    expect(screen.getByText('1／3')).toBeTruthy();
  });

  it('(AC-T42-6) (TC-6) offline TTS failure says it needs a connection', async () => {
    await renderRetell({ play: err(QUOTA), online: false });
    await screen.findByRole('heading', { level: 1, name: '跟讀 Senior 版' });
    await playOnce();
    expect(screen.getByRole('alert').textContent).toBe('需要連網才能播放。');
  });

  it('(AC-T42-6) (TC-6) a denied microphone says so, offers the help entry, and the passes can still be counted by hand', async () => {
    await renderRetell({ mic: { name: 'NotAllowedError', message: 'NotAllowedError' } });
    await screen.findByRole('heading', { level: 1, name: '跟讀 Senior 版' });
    await playOnce();
    expect(screen.getByText('麥克風沒開，改用「手動 +1」計次。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '怎麼開麥克風' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '手動 +1' }));
    expect(screen.getByText('1／3')).toBeTruthy();
  });

  it('(AC-T42-6) (TC-6) a read error shows the reason with 重試 and goes nowhere', async () => {
    const read = vi.fn<() => Promise<Result<EveningRetellSource | null, AppError>>>(() => Promise.resolve(err({ kind: 'db_failed', message: 'x' })));
    const runtime = makeTestApiRuntime({ client: { readEveningRetellSource: read } });
    render(
      <ApiProvider runtime={runtime}>
        <MemoryRouter initialEntries={[`/evening/retell/${ANSWER_ID}`]}>
          <Routes>
            <Route path="/evening/retell/:answerId" element={<EveningRetellPage />} />
          </Routes>
        </MemoryRouter>
      </ApiProvider>,
    );
    await flush();
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
