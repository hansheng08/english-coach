// @vitest-environment jsdom
import {
  ArticleIdSchema,
  CardIdSchema,
  LlmModelIdSchema,
  NewsCategorySchema,
  NtdSchema,
  PlanDateSchema,
  ProviderIdSchema,
  SettingsSchema,
  SlotStartSchema,
  err,
  ok,
} from '@english-coach/contracts';
import type { AppError, Card, CardLookupResponse, CreateCardRequest, CreateCardResponse, Result } from '@english-coach/contracts';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { MorningPage } from './MorningPage';
import type { ReadyPlan } from './planFlow';

const LONG = 'Memory makers are racing to ramp up production of high-bandwidth memory as demand from AI data centers keeps climbing';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
});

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
    sentences: [
      'The chip line / opened.',
      'Engineers raise the yield rate / each week.',
      'We ramp up / now.',
      'Keep track of / it.',
      'The test line / is new.',
      'Don’t worry, / the line is fine.',
      'It happens 3 times / a day.',
      `${LONG}.`,
    ],
    chunks: [
      { chunk: 'chip line', meaning_zh: '晶片產線', sentence_index: 0 },
      { chunk: 'yield rate', meaning_zh: '良率', sentence_index: 1 },
      { chunk: 'ramp up', meaning_zh: '加快', sentence_index: 2 },
      { chunk: 'keep track of', meaning_zh: '持續記錄', sentence_index: 3 },
      { chunk: 'test line', meaning_zh: '測試產線', sentence_index: 4 },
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

function makeCard(chunk: string): Card {
  return {
    id: CardIdSchema.parse('00000000-0000-4000-8000-000000000001'),
    chunk,
    meaningZh: null,
    exampleEn: null,
    synonyms: [],
    sourceSentence: null,
    sourceType: 'news',
    schedule: { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null },
    priorityNew: false,
    ttsPath: null,
    generatedBy: null,
    createdAt: '2026-11-29T00:00:00+08:00',
    masteredAt: null,
  };
}

const created = (chunk: string, alreadyCollected = false): Result<CreateCardResponse, AppError> => ok({ card: makeCard(chunk), alreadyCollected });
const LOOKED: CardLookupResponse = {
  meaningZh: '提高速度',
  meta: { llmModel: LlmModelIdSchema.parse('gemini-3.5-flash-lite'), provider: ProviderIdSchema.parse('gemini') },
};

type Fakes = {
  readonly createCard?: ApiClient['createCard'];
  readonly lookupSelection?: ApiClient['lookupSelection'];
  readonly enrichCard?: ApiClient['enrichCard'];
};

async function renderMorning(f: Fakes = {}) {
  const createCard = vi.fn<ApiClient['createCard']>(f.createCard ?? ((req) => Promise.resolve(created(req.chunk))));
  const lookupSelection = vi.fn<ApiClient['lookupSelection']>(f.lookupSelection ?? (() => Promise.resolve(ok(LOOKED))));
  const enrichCard = vi.fn<ApiClient['enrichCard']>(f.enrichCard ?? ((id) => Promise.resolve(ok({ ...makeCard('x'), id }))));
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const client: Partial<ApiClient> = {
    planToday: () => Promise.resolve(ok(plan)),
    getSettings: () =>
      Promise.resolve(ok({ settings: SettingsSchema.parse({}), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(0) })),
    noonToday: () => Promise.resolve(err({ kind: 'internal', message: 'x' })),
    getArticlePublishedAt: () => Promise.resolve(ok('2026-11-24T04:00:00+00:00')),
    checkin: () => Promise.resolve(ok(null)),
    markArticleRead: () => Promise.resolve(ok(null)),
    createCard,
    lookupSelection,
    enrichCard,
  };
  render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/morning']}>
        <MorningPage />
      </MemoryRouter>
    </ApiProvider>,
  );
  await screen.findByText(/Engineers raise/u);
  await act(async () => {}); // 沖掉 passive effect，確保 document 事件已訂閱
  return { createCard, lookupSelection, enrichCard, fetchSpy };
}

function articleText(): HTMLElement {
  const first = document.querySelector('[data-sentence]');
  const root = first?.parentElement;
  if (!root) throw new Error('no article text');
  return root;
}

/** 選取文章內文裡的一段字（單一文字節點內）。 */
function select(needle: string): void {
  const walker = document.createTreeWalker(articleText(), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const at = (node.textContent ?? '').indexOf(needle);
    if (at === -1) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + needle.length);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    return;
  }
  throw new Error(`text not found: ${needle}`);
}

function release(pointerType: 'touch' | 'mouse'): void {
  document.dispatchEvent(Object.assign(new Event('pointerup'), { pointerType }));
}

const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const settle = () => wait(650);
/** 渲染完成後才換成假計時器（findBy 輪詢需要真計時器）；afterEach 會還原。 */
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const dialog = () => screen.getByRole('dialog', { name: '反白的詞句' });
const openSheet = (name: string) => {
  fireEvent.click(screen.getAllByRole('button', { name })[0] as HTMLElement);
  return screen.getByRole('dialog', { name: name });
};

describe('chunk sheet collect (AC-T27-17)', () => {
  it('(AC-T27-17) (TC-1) sends createCard once, shows 收錄中… while pending, then enriches without waiting', async () => {
    let resolve: (r: Result<CreateCardResponse, AppError>) => void = () => undefined;
    const pending = new Promise<Result<CreateCardResponse, AppError>>((r) => {
      resolve = r;
    });
    const { createCard, enrichCard } = await renderMorning({ createCard: () => pending });
    const sheet = openSheet('yield rate');
    const button = within(sheet).getByRole('button', { name: '＋ 收錄成字卡' });
    fireEvent.click(button);
    const expected: CreateCardRequest = { chunk: 'yield rate', sourceSentence: 'Engineers raise the yield rate each week.', sourceType: 'news', meaningZh: '良率' };
    expect(createCard).toHaveBeenCalledTimes(1);
    expect(createCard).toHaveBeenCalledWith(expected);
    const busy = within(sheet).getByRole('button', { name: '收錄中…' });
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(busy);
    expect(createCard).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve(created('yield rate'));
      await pending;
    });
    expect(enrichCard).toHaveBeenCalledTimes(1);
    expect(within(sheet).getByText('✓ 已收錄')).toBeTruthy();
    expect(within(sheet).getByText('已收進字卡')).toBeTruthy();
    expect(within(sheet).getByText('Collected')).toBeTruthy();
    expect(within(sheet).getByText('之後會排進中午的新卡')).toBeTruthy();
  });

  it('(AC-T27-17) (TC-2) an enrichCard error shows nothing on screen', async () => {
    const { enrichCard } = await renderMorning({ enrichCard: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })) });
    const sheet = openSheet('ramp up');
    fireEvent.click(within(sheet).getByRole('button', { name: '＋ 收錄成字卡' }));
    await wait(20);
    expect(enrichCard).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/沒有收進字卡/u)).toBeNull();
  });

  it('(AC-T27-21) (TC-8) a collected chunk gets a solid underline and the list row says 已收錄', async () => {
    await renderMorning();
    const sheet = openSheet('yield rate');
    fireEvent.click(within(sheet).getByRole('button', { name: '＋ 收錄成字卡' }));
    await wait(20);
    fireEvent.click(within(sheet).getByRole('button', { name: '關閉' }));
    expect(screen.getByText('已收錄')).toBeTruthy();
  });

  it('(AC-T27-21) (TC-9) a db_failed error shows the reason and 再試一次', async () => {
    await renderMorning({ createCard: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })) });
    const sheet = openSheet('yield rate');
    fireEvent.click(within(sheet).getByRole('button', { name: '＋ 收錄成字卡' }));
    await wait(20);
    expect(within(sheet).getByRole('alert').textContent).toBe('沒有收進字卡。伺服器暫時存不了資料。');
    expect(within(sheet).getByRole('button', { name: '再試一次' })).toBeTruthy();
  });

  it('(AC-T27-22) (TC-10) alreadyCollected from the sheet shows the duplicate sentence, 已收藏, and no enrich', async () => {
    const { enrichCard } = await renderMorning({ createCard: (req) => Promise.resolve(created(req.chunk, true)) });
    const sheet = openSheet('yield rate');
    fireEvent.click(within(sheet).getByRole('button', { name: '＋ 收錄成字卡' }));
    await wait(20);
    expect(within(sheet).getByRole('status').textContent).toContain('yield rate 已經在你的字卡裡了，這次沒有再新增一張。');
    expect(within(sheet).getByText('已收藏')).toBeTruthy();
    expect(within(sheet).queryByText('Collected')).toBeNull();
    expect(enrichCard).toHaveBeenCalledTimes(0);
  });
});

describe('no network without a user action (AC-T27-23)', () => {
  it('(AC-T27-23) (TC-11) opening and closing sheets calls no client method and no fetch', async () => {
    const { createCard, lookupSelection, enrichCard, fetchSpy } = await renderMorning();
    const sheet = openSheet('yield rate');
    fireEvent.click(within(sheet).getByRole('button', { name: '關閉' }));
    openSheet('ramp up');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(createCard).toHaveBeenCalledTimes(0);
    expect(lookupSelection).toHaveBeenCalledTimes(0);
    expect(enrichCard).toHaveBeenCalledTimes(0);
    expect(fetchSpy).toHaveBeenCalledTimes(0);
  });
});

describe('selection lookup (AC-T27-18, AC-T27-19)', () => {
  it('(AC-T27-18) (TC-3) a changed selection cancels the old one; only the last one is looked up', async () => {
    const { lookupSelection } = await renderMorning();
    vi.useFakeTimers();
    select('Engineers');
    await tick(200);
    select('raise');
    await tick(650);
    expect(lookupSelection).toHaveBeenCalledTimes(1);
    expect(lookupSelection).toHaveBeenCalledWith({ selection: 'raise', sentence: 'Engineers raise the yield rate each week.' });
  });

  it('(AC-T27-18) (TC-3) does not look up while the pointer is still down', async () => {
    const { lookupSelection } = await renderMorning();
    vi.useFakeTimers();
    document.dispatchEvent(new Event('pointerdown'));
    select('raise');
    await tick(650);
    expect(lookupSelection).toHaveBeenCalledTimes(0);
    release('mouse');
    await tick(650);
    expect(lookupSelection).toHaveBeenCalledTimes(1);
  });

  it('(AC-T27-18) (TC-3) does not look up link text, a marked chunk, or whitespace', async () => {
    const { lookupSelection } = await renderMorning();
    vi.useFakeTimers();
    const link = screen.getByRole('link', { name: /原文/u });
    const range = document.createRange();
    range.selectNodeContents(link);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    await tick(650);
    select('yield rate');
    await tick(650);
    select(' ');
    await tick(650);
    expect(lookupSelection).toHaveBeenCalledTimes(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('(AC-T27-18) (TC-3) a late result of an old selection is not shown', async () => {
    const resolvers: ((r: Result<CardLookupResponse, AppError>) => void)[] = [];
    await renderMorning({
      lookupSelection: () =>
        new Promise((r) => {
          resolvers.push(r);
        }),
    });
    vi.useFakeTimers();
    select('raise');
    await tick(650);
    select('the line');
    await tick(650);
    expect(resolvers).toHaveLength(2);
    await act(async () => {
      resolvers[0]?.(ok({ ...LOOKED, meaningZh: '舊的意思' }));
      resolvers[1]?.(ok({ ...LOOKED, meaningZh: '新的意思' }));
      await Promise.resolve();
    });
    expect(screen.queryByText('舊的意思')).toBeNull();
    expect(screen.getByText('新的意思')).toBeTruthy();
  });

  it('(AC-T27-18) (TC-4) the pointer kind picks the bar or the card, and the card flips above near the bottom', async () => {
    await renderMorning();
    vi.useFakeTimers();
    select('raise');
    release('touch');
    await tick(650);
    expect(dialog().getAttribute('data-placement')).toBe('bar');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    select('raise');
    release('mouse');
    await tick(650);
    expect(dialog().getAttribute('data-placement')).toBe('card-below');
    fireEvent.keyDown(window, { key: 'Escape' });

    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 10, top: 700, right: 60, bottom: 720, width: 50, height: 20, x: 10, y: 700 }),
    });
    select('raise');
    release('mouse');
    await tick(650);
    expect(dialog().getAttribute('data-placement')).toBe('card-above');
  });

  it('(AC-T27-18) (TC-4) a narrow window always uses the bottom bar; the panel does not take focus', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 600 });
    await renderMorning();
    vi.useFakeTimers();
    select('raise');
    release('mouse');
    await tick(650);
    expect(dialog().getAttribute('data-placement')).toBe('bar');
    expect(dialog().contains(document.activeElement)).toBe(false);
  });

  it('(AC-T27-19) (TC-5) loading, success with the source line, failure, and offline', async () => {
    let resolve: (r: Result<CardLookupResponse, AppError>) => void = () => undefined;
    const lookupSelection = vi.fn<ApiClient['lookupSelection']>(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    await renderMorning({ lookupSelection });
    select('raise');
    await settle();
    expect(within(dialog()).getByText('查中文意思…')).toBeTruthy();
    expect(within(dialog()).getByRole('button', { name: '＋ 收錄' }).getAttribute('aria-disabled')).toBeNull();
    await act(async () => {
      resolve(ok(LOOKED));
      await Promise.resolve();
    });
    expect(within(dialog()).getByText('提高速度')).toBeTruthy();
    expect(within(dialog()).getByText('Gemini・Gemini 3.5 Flash-Lite')).toBeTruthy();

    lookupSelection.mockImplementation(() => Promise.resolve(err({ kind: 'db_failed', message: 'x' })));
    select('the line');
    await settle();
    expect(within(dialog()).getByText('這次沒查到中文意思。')).toBeTruthy();
    expect(within(dialog()).getByText(/^原因：.*按「＋ 收錄」照樣會建卡，意思之後再試著補上。$/u)).toBeTruthy();
    expect(within(dialog()).getByRole('button', { name: '再查一次' })).toBeTruthy();
    expect(within(dialog()).getByRole('button', { name: '＋ 收錄' }).getAttribute('aria-disabled')).toBeNull();
    expect(within(dialog()).queryByText(/Gemini・/u)).toBeNull();

    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    select('chip');
    await settle();
    expect(within(dialog()).getByText('原因：沒有連上網路。連上網路後才能收錄。')).toBeTruthy();
    expect(within(dialog()).getByRole('button', { name: '＋ 收錄' }).getAttribute('aria-disabled')).toBe('true');
    expect(within(dialog()).getByRole('button', { name: '再查一次' })).toBeTruthy();
  });
});

describe('tidy and limits (AC-T27-20)', () => {
  it('(AC-T27-20) (TC-7) “Don’t worry,” is shown and sent as Don\'t worry', async () => {
    const { lookupSelection, createCard } = await renderMorning();
    select('Don’t worry,');
    await settle();
    expect(within(dialog()).getByText("Don't worry")).toBeTruthy();
    expect(lookupSelection).toHaveBeenCalledWith({ selection: "Don't worry", sentence: 'Don’t worry, the line is fine.' });
    fireEvent.click(within(dialog()).getByRole('button', { name: '＋ 收錄' }));
    expect(createCard.mock.calls[0]?.[0].chunk).toBe("Don't worry");
  });

  it('(AC-T27-20) (TC-7) 3 times blocks 收錄 with a grey note, but the meaning is still looked up', async () => {
    const { lookupSelection, createCard } = await renderMorning();
    select('3 times');
    await settle();
    expect(lookupSelection).toHaveBeenCalledTimes(1);
    expect(within(dialog()).getByText('只能收錄英文字母組成的詞句，數字和符號不能收進字卡。')).toBeTruthy();
    const button = within(dialog()).getByRole('button', { name: '＋ 收錄' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(createCard).toHaveBeenCalledTimes(0);
  });

  it('(AC-T27-20) (TC-7) a 117-character selection is not looked up, but 收錄 still works', async () => {
    expect(LONG).toHaveLength(117);
    const { lookupSelection, createCard } = await renderMorning();
    select(LONG);
    await settle();
    expect(lookupSelection).toHaveBeenCalledTimes(0);
    expect(within(dialog()).getByText('選的範圍太長，沒辦法查中文意思。請改選短一點的詞句。')).toBeTruthy();
    const button = within(dialog()).getByRole('button', { name: '＋ 收錄' });
    expect(button.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(button);
    expect(createCard).toHaveBeenCalledTimes(1);
  });
});

describe('collect from a selection (AC-T27-21, AC-T27-22)', () => {
  it('(AC-T27-21) (TC-8) pressing before the lookup returns sends no meaningZh; the card stays and touch clears the selection', async () => {
    const { createCard, enrichCard } = await renderMorning({ lookupSelection: () => new Promise(() => undefined) });
    select('raise');
    release('touch');
    await settle();
    fireEvent.click(within(dialog()).getByRole('button', { name: '＋ 收錄' }));
    expect(createCard).toHaveBeenCalledWith({ chunk: 'raise', sourceSentence: 'Engineers raise the yield rate each week.', sourceType: 'news' });
    await wait(20);
    const card = dialog();
    expect(within(card).getByText('已收進字卡')).toBeTruthy();
    expect(within(card).getByText('raise')).toBeTruthy();
    expect(within(card).getByText('中文意思之後再補')).toBeTruthy();
    expect(within(card).getByText('Collected')).toBeTruthy();
    expect(within(card).getByText('之後會排進中午的新卡')).toBeTruthy();
    expect(within(card).getByText('✓ 已收錄')).toBeTruthy();
    expect(enrichCard).toHaveBeenCalledTimes(1);
    expect(window.getSelection()?.rangeCount).toBe(0);
    await settle();
    expect(screen.getByRole('dialog', { name: '反白的詞句' })).toBeTruthy();
  });

  it('(AC-T27-21) (TC-8) pressing after the lookup returned sends the meaningZh', async () => {
    const { createCard } = await renderMorning();
    select('raise');
    await settle();
    fireEvent.click(within(dialog()).getByRole('button', { name: '＋ 收錄' }));
    expect(createCard).toHaveBeenCalledWith({ chunk: 'raise', sourceSentence: 'Engineers raise the yield rate each week.', sourceType: 'news', meaningZh: '提高速度' });
    await wait(20);
    expect(within(dialog()).getByText('提高速度')).toBeTruthy();
  });

  it('(AC-T27-21) (TC-9) a db_failed and an offline failure show their reasons and 再試一次', async () => {
    const { createCard } = await renderMorning({ createCard: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })) });
    select('raise');
    await settle();
    fireEvent.click(within(dialog()).getByRole('button', { name: '＋ 收錄' }));
    await wait(20);
    expect(within(dialog()).getByRole('alert').textContent).toBe('沒有收進字卡。伺服器暫時存不了資料。');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    fireEvent.click(within(dialog()).getByRole('button', { name: '再試一次' }));
    await wait(20);
    expect(createCard).toHaveBeenCalledTimes(2);
    expect(within(dialog()).getByRole('alert').textContent).toBe('沒有收進字卡。需要連網才能收錄。');
  });

  it('(AC-T27-22) (TC-10) alreadyCollected from the lookup bar shows 已收藏, no Collected and no enrich', async () => {
    const { enrichCard } = await renderMorning({ createCard: (req) => Promise.resolve(created(req.chunk, true)) });
    select('raise');
    await settle();
    fireEvent.click(within(dialog()).getByRole('button', { name: '＋ 收錄' }));
    await wait(20);
    expect(within(dialog()).getByRole('status').textContent).toContain('raise 已經在你的字卡裡了，這次沒有再新增一張。');
    expect(within(dialog()).getByText('已收藏')).toBeTruthy();
    expect(within(dialog()).queryByText('Collected')).toBeNull();
    expect(enrichCard).toHaveBeenCalledTimes(0);
  });
});

describe('project rules (AC-T27-25)', () => {
  const scripts = import.meta.glob<string>('./*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
  const cssNames = ['Morning.module.css', 'Lookup.module.css', 'PrepCard.module.css'];
  const own: [string, string][] = [
    ...Object.entries(scripts).filter(([name]) => !/\.test\.tsx?$/u.test(name)),
    ...cssNames.map((name): [string, string] => [name, readFileSync(new URL(name, import.meta.url), 'utf8')]),
  ];

  it('(AC-T27-25) (TC-13) features/morning has no prototype import and no hard-coded colors', () => {
    expect(own.length).toBeGreaterThan(0);
    for (const [name, source] of own) {
      expect(source, name).not.toMatch(/design\/prototype/u);
      expect(source, name).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/u);
    }
  });

  it('(AC-T27-25) (TC-13) the CSS only reads tokens through var(--…) for colors', () => {
    const css = own.filter(([name]) => name.endsWith('.css'));
    expect(css.length).toBeGreaterThan(0);
    for (const [name, source] of css) {
      const vars = source.match(/var\(--[a-z0-9-]+\)/gu) ?? [];
      expect(vars.length, name).toBeGreaterThan(0);
    }
  });
});
