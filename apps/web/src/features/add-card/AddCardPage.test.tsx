// @vitest-environment jsdom
import { ok } from '@english-coach/contracts';
import type { AppError, Card, CardId, CreateCardRequest, CreateCardResponse, Result, SettingsResponse } from '@english-coach/contracts';
import { SettingsResponseSchema } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiClient, makeTestApiRuntime } from '../../api/test/fakes';
import { AddCardPage } from './AddCardPage';
import { controlledStream, EV_CHUNK, EV_DONE, EV_EXAMPLE, EV_QUOTA, EV_SYNONYMS, EV_TIMEOUT } from './test/stream';
import type { ControlledStream } from './test/stream';

const settings = (prefetch: boolean): Result<SettingsResponse, AppError> =>
  ok(SettingsResponseSchema.parse({ settings: { cards: { prefetch } }, slotStart: {}, paidUsageThisMonthNtd: 0 }));

const makeCard = (chunk: string, i = 1): Card => ({
  id: `00000000-0000-4000-8000-0000000000${String(10 + i)}` as CardId,
  chunk,
  meaningZh: '加速上手',
  exampleEn: null,
  synonyms: [],
  sourceSentence: null,
  sourceType: 'manual',
  schedule: { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null },
  priorityNew: false,
  ttsPath: null,
  generatedBy: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  masteredAt: null,
});

type Setup = {
  readonly prefetch?: boolean;
  readonly recent?: readonly Card[];
  readonly alreadyCollected?: boolean;
};

function setup(s: Setup = {}) {
  const streams: { input: string; stream: ControlledStream; signal: AbortSignal }[] = [];
  const generateCard = vi.fn<ApiClient['generateCard']>((input, signal) => {
    const stream = controlledStream(signal);
    streams.push({ input, stream, signal });
    return stream.iterable;
  });
  const createCard = vi.fn<(req: CreateCardRequest) => Promise<Result<CreateCardResponse, AppError>>>((req) =>
    Promise.resolve(ok({ card: makeCard(req.chunk, 9), alreadyCollected: s.alreadyCollected === true })),
  );
  const enrichCard = vi.fn<ApiClient['enrichCard']>(() => new Promise(() => undefined));
  const client: Partial<ApiClient> = {
    getSettings: () => Promise.resolve(settings(s.prefetch ?? false)),
    listRecentManualCards: () => Promise.resolve(ok(s.recent ?? [])),
    generateCard,
    createCard,
    enrichCard,
  };
  const runtime = makeTestApiRuntime({ client });
  render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter initialEntries={['/cards/new']}>
        <AddCardPage />
      </MemoryRouter>
    </ApiProvider>,
  );
  return { streams, generateCard, createCard, enrichCard };
}

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const type = async (text: string) => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
  await flush();
};
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await flush();
};
const emit = async (stream: ControlledStream, ...events: Parameters<ControlledStream['push']>[0][]) => {
  for (const e of events) stream.push(e);
  await flush();
  await flush();
};

const speakSpy = vi.fn<(utterance: unknown) => void>();

class FakeUtterance {
  text: string;
  lang = '';
  constructor(text: string) {
    this.text = text;
  }
}

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      media: query,
      matches: false,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  speakSpy.mockClear();
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, writable: true, value: { speak: speakSpy } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'speechSynthesis');
});

describe('AddCardPage: input and streaming', () => {
  it('(AC-T34-5) (TC-7) the input state: hint, three example chips, a disabled "產生字卡" while blank, recent list', async () => {
    setup({ recent: [makeCard('take ownership')] });
    await flush();
    expect(screen.getByText('單字、英文短句，或中文想表達的意思')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: '範例' })).getAllByRole('button')).toHaveLength(3);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '產生字卡' }).disabled).toBe(true);
    expect(screen.getByText('最多 5 筆・都是 Collected')).toBeTruthy();
    expect(screen.getByText('take ownership')).toBeTruthy();
  });

  it('(AC-T34-5) (TC-7) the chunk, its meaning and the speak button appear as soon as the chunk arrives; example and synonyms are skeletons with the 8-second line; the main button is disabled', async () => {
    const t = setup();
    await type('ramp up');
    await press('產生字卡');
    expect(t.generateCard).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '產生中…' })).toBeTruthy();
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK);
    expect(screen.getByText('加速上手')).toBeTruthy();
    expect(screen.getByRole('button', { name: /播放 ramp up 的發音/u })).toBeTruthy();
    expect(screen.getByText('正在補例句和同義替換（8 秒內）')).toBeTruthy();
    const main = screen.getByRole<HTMLButtonElement>('button', { name: '補齊後才能加入' });
    expect(main.disabled).toBe(true);
    expect(main.getAttribute('aria-describedby')).not.toBeNull();
    expect(screen.queryByRole('button', { name: '加入字卡' })).toBeNull();
  });

  it('(AC-T34-5) (TC-7) when all three lines are in: example with the chunk underlined, the Chinese line, synonyms, the Collected note, and "加入字卡"', async () => {
    const t = setup();
    await type('ramp up');
    await press('產生字卡');
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK, EV_EXAMPLE, EV_SYNONYMS, EV_DONE);
    expect(screen.getByText('這個衝刺我們要快速上手。')).toBeTruthy();
    const underlined = document.querySelector('p[lang="en"] span');
    expect(underlined?.textContent).toBe('ramp up');
    expect(screen.getByText('get up to speed')).toBeTruthy();
    expect(screen.getByText(/加入後是 Collected/u)).toBeTruthy();
    expect(screen.getByRole('button', { name: '加入字卡' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '重新產生' })).toBeTruthy();
  });

  it('(AC-T34-6) (TC-8) only the chunk then a timeout: both blocks say "8 秒內沒有產生。", the note, and "先加入字卡"', async () => {
    const t = setup();
    await type('ramp up');
    await press('產生字卡');
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK, EV_TIMEOUT);
    expect(screen.getAllByText('8 秒內沒有產生。')).toHaveLength(2);
    expect(screen.getByText('可以先加入，例句和同義替換會在加入後自動補上；也可以重新產生。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '先加入字卡' })).toBeTruthy();
  });

  it('(AC-T34-6) (TC-8) no chunk at all (quota exhausted): the error card with a role=alert reason, a link to /settings#providers, and the input kept', async () => {
    const t = setup();
    await type('ramp up');
    await press('產生字卡');
    await emit(t.streams[0]?.stream as ControlledStream, EV_QUOTA);
    expect(screen.getByRole('heading', { name: '沒有產生字卡' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('免費額度用完');
    expect(screen.getByRole('alert').textContent).toContain('不會自動改用其他或付費供應商');
    expect(screen.getByRole('link', { name: '到設定改用其他供應商' }).getAttribute('href')).toBe('/settings#providers');
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('ramp up');
  });
});

describe('AddCardPage: adding the card', () => {
  it('(AC-T34-7) (TC-9) "加入字卡": createCard once with the received fields and no sourceSentence; enrich once and not awaited; banner, cleared input, focus, and one new row', async () => {
    const t = setup();
    await type('ramp up');
    await press('產生字卡');
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK, EV_EXAMPLE, EV_SYNONYMS, EV_DONE);
    expect(t.createCard).not.toHaveBeenCalled();
    await press('加入字卡');
    expect(t.createCard).toHaveBeenCalledTimes(1);
    expect(t.createCard.mock.calls[0]?.[0]).toEqual({
      chunk: 'ramp up',
      meaningZh: '加速上手',
      exampleEn: 'We need to ramp up quickly this sprint.',
      synonyms: ['get up to speed', 'onboard'],
      sourceType: 'manual',
    });
    expect(t.enrichCard).toHaveBeenCalledTimes(1);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('已加入字卡（Collected）。可以接著新增下一個。');
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('');
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
    expect(within(screen.getByRole('complementary')).getAllByText('ramp up')).toHaveLength(1);
  });

  it('(AC-T34-7) (TC-9) "先加入字卡" after a partial stream sends only the fields received (no example, no synonyms)', async () => {
    const t = setup();
    await type('ramp up');
    await press('產生字卡');
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK, EV_TIMEOUT);
    await press('先加入字卡');
    expect(t.createCard).toHaveBeenCalledTimes(1);
    expect(t.createCard.mock.calls[0]?.[0]).toEqual({ chunk: 'ramp up', meaningZh: '加速上手', sourceType: 'manual' });
    expect(t.enrichCard).toHaveBeenCalledTimes(1);
  });

  it('(AC-T34-7) (TC-9) "重新產生" and leaving the page never create a card; regenerate opens a new stream', async () => {
    const t = setup();
    await type('ramp up');
    await press('產生字卡');
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK, EV_EXAMPLE, EV_SYNONYMS, EV_DONE);
    await press('重新產生');
    expect(t.generateCard).toHaveBeenCalledTimes(2);
    expect(t.createCard).not.toHaveBeenCalled();
    cleanup();
    expect(t.createCard).not.toHaveBeenCalled();
    expect(t.streams[1]?.signal.aborted).toBe(true);
  });

  it('(AC-T34-7) (TC-9) a chunk that is already collected: createCard once, no enrich, no new row, the "已收藏" status line and no error card', async () => {
    const t = setup({ alreadyCollected: true, recent: [makeCard('take ownership')] });
    await flush();
    await type('ramp up');
    await press('產生字卡');
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK, EV_EXAMPLE, EV_SYNONYMS, EV_DONE);
    await press('加入字卡');
    expect(t.createCard).toHaveBeenCalledTimes(1);
    expect(t.enrichCard).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain('已經在你的字卡裡了，這次沒有再新增一張。');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('heading', { name: '沒有產生字卡' })).toBeNull();
    expect(within(screen.getByRole('complementary')).queryByText('ramp up')).toBeNull();
    expect(within(screen.getByRole('complementary')).getAllByRole('listitem')).toHaveLength(1);
  });

  it('(AC-T34-7) (TC-9) the recent list keeps at most 5 rows, newest first', async () => {
    const recent = ['a one', 'b two', 'c three', 'd four', 'e five'].map((c, i) => makeCard(c, i + 1));
    const t = setup({ recent });
    await flush();
    await type('ramp up');
    await press('產生字卡');
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK, EV_EXAMPLE, EV_SYNONYMS, EV_DONE);
    await press('加入字卡');
    const rows = within(screen.getByRole('complementary')).getAllByRole('listitem');
    expect(rows).toHaveLength(5);
    expect(rows[0]?.textContent).toContain('ramp up');
    expect(rows[4]?.textContent).toContain('d four');
  });
});

describe('AddCardPage: prefetch and speech', () => {
  it('(AC-T34-8) (TC-10) prefetch on: one request after 600 ms of silence; pressing "產生字卡" with the same input reuses it', async () => {
    vi.useFakeTimers();
    const t = setup({ prefetch: true });
    await flush();
    await type('ramp up');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(599);
    });
    expect(t.generateCard).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(t.generateCard).toHaveBeenCalledTimes(1);
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK, EV_EXAMPLE, EV_SYNONYMS, EV_DONE);
    expect(screen.queryByRole('button', { name: '加入字卡' })).toBeNull();
    await press('產生字卡');
    expect(t.generateCard).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '加入字卡' })).toBeTruthy();
  });

  it('(AC-T34-8) (TC-10) prefetch on: typing on aborts the previous request and only the final text is sent once', async () => {
    vi.useFakeTimers();
    const t = setup({ prefetch: true });
    await flush();
    await type('ramp');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(t.generateCard).toHaveBeenCalledTimes(1);
    await type('ramp up');
    expect(t.streams[0]?.signal.aborted).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(t.generateCard).toHaveBeenCalledTimes(2);
    expect(t.streams[1]?.input).toBe('ramp up');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(t.generateCard).toHaveBeenCalledTimes(2);
  });

  it('(AC-T34-8) (TC-10) prefetch off: nothing is sent while typing, only the button sends', async () => {
    vi.useFakeTimers();
    const t = setup({ prefetch: false });
    await flush();
    await type('ramp up');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(t.generateCard).not.toHaveBeenCalled();
    await press('產生字卡');
    expect(t.generateCard).toHaveBeenCalledTimes(1);
  });

  it('(AC-T34-9) (TC-11) the speak button calls speechSynthesis.speak with an en-US utterance of the chunk', async () => {
    const t = setup();
    await type('ramp up');
    await press('產生字卡');
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK);
    await press(/播放 ramp up 的發音/u);
    expect(speakSpy).toHaveBeenCalledTimes(1);
    const utterance = speakSpy.mock.calls[0]?.[0];
    expect(utterance).toBeInstanceOf(FakeUtterance);
    expect(utterance).toMatchObject({ lang: 'en-US', text: 'ramp up' });
  });

  it('(AC-T34-9) (TC-11) without speechSynthesis there is no speak button', async () => {
    Reflect.deleteProperty(window, 'speechSynthesis');
    const t = setup();
    await type('ramp up');
    await press('產生字卡');
    await emit(t.streams[0]?.stream as ControlledStream, EV_CHUNK);
    expect(screen.getByText('加速上手')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /播放/u })).toBeNull();
  });

  it('(AC-T34-13) the page asks everything through useApi: an unstubbed client shows the error card instead of calling the network', async () => {
    const runtime = makeTestApiRuntime({ client: makeTestApiClient() });
    render(
      <ApiProvider runtime={runtime}>
        <MemoryRouter>
          <AddCardPage />
        </MemoryRouter>
      </ApiProvider>,
    );
    await flush();
    await type('ramp up');
    await press('產生字卡');
    await flush();
    expect(screen.getByRole('heading', { name: '沒有產生字卡' })).toBeTruthy();
  });
});
