// @vitest-environment jsdom
import { err, ok } from '@english-coach/contracts';
import type { AppError, Card, CheckinEvent, DailyPlan, NoonItem, ReviewRequest, SrsSettings } from '@english-coach/contracts';
import { SrsSettingsSchema } from '@english-coach/contracts';
import { applyReview, sampleWithSeed } from '@english-coach/domain';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { NoonPage } from './NoonPage';
import type { ReadyPlan } from './session';
import {
  cardId,
  collected,
  failedPlan,
  learning,
  makeCard,
  makeItem,
  makePlan,
  noonFailedList,
  noonReadyFrom,
  reviewing,
  threeKinds,
  TODAY,
} from './test/builders';

afterEach(() => {
  vi.restoreAllMocks();
});

const DEFAULT_SRS = SrsSettingsSchema.parse({});
const rejected = (kind: 'unavailable' | 'internal'): AppError =>
  kind === 'unavailable' ? { kind, provider: 'gemini', capability: 'llm', message: 'x' } : { kind, message: 'x' };

type Setup = {
  readonly plan?: DailyPlan;
  readonly cards?: readonly Card[];
  readonly reviewed?: readonly ReturnType<typeof cardId>[];
  readonly srs?: SrsSettings;
  readonly review?: ApiClient['review'];
  readonly checkin?: ApiClient['checkin'];
  readonly planToday?: ApiClient['planToday'];
  readonly noonToday?: ApiClient['noonToday'];
  readonly getSettings?: ApiClient['getSettings'];
  readonly listCards?: ApiClient['listCards'];
};

function setupClient(s: Setup) {
  const review = vi.fn<(req: ReviewRequest) => ReturnType<NonNullable<ApiClient['review']>>>(
    s.review ?? ((req) => Promise.resolve(ok(makeCard(1, { id: req.cardId })))),
  );
  const checkin = vi.fn<(e: CheckinEvent) => ReturnType<NonNullable<ApiClient['checkin']>>>(s.checkin ?? (() => Promise.resolve(ok(null))));
  const planToday = s.planToday ?? (() => Promise.resolve(ok(s.plan ?? makePlan([]))));
  const client: Partial<ApiClient> = {
    planToday,
    ...(s.noonToday === undefined ? {} : { noonToday: s.noonToday }),
    ...(s.getSettings === undefined ? {} : { getSettings: s.getSettings }),
    listCards: s.listCards ?? (() => Promise.resolve(ok(s.cards ?? []))),
    listReviewedCardIds: () => Promise.resolve(ok(s.reviewed ?? [])),
    getSrsSettings: () => Promise.resolve(ok(s.srs ?? DEFAULT_SRS)),
    review,
    checkin,
  };
  return { client, review, checkin };
}

function renderNoon(s: Setup) {
  const parts = setupClient(s);
  const runtime = makeTestApiRuntime({ client: parts.client });
  render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter initialEntries={['/noon']}>
        <NoonPage />
      </MemoryRouter>
    </ApiProvider>,
  );
  return parts;
}

const stubSeeds = (...seeds: readonly number[]) => {
  let call = 0;
  return vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
    if (array instanceof Uint32Array) array[0] = seeds[Math.min(call, seeds.length - 1)] ?? 0;
    call += 1;
    return array;
  });
};

const click = (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
};
const optionNames = () => within(screen.getByRole('list', { name: '選項' })).getAllByRole('button').map((b) => b.textContent.replace(/[✓✕]/gu, '').trim());
const heading = () => screen.getByRole('heading', { level: 1 }).textContent;

describe('NoonPage choice question', () => {
  it('(AC-T33-2) (AC-T33-5) (TC-3) options follow sampleWithSeed for each display; wrong then right show text and shape; ratings come after the pick', async () => {
    const cards = [makeCard(1, { chunk: 'wrap up', exampleEn: 'We wrap up at noon.' }), makeCard(2, { chunk: 'sign off', exampleEn: 'We sign off at noon.' })];
    const items = [
      makeItem(1, { plain_en: 'We finish at noon.', cloze_en: 'We ____ at noon.', distractors: ['give up', 'show off', 'step in'] }),
      makeItem(2, { plain_en: 'We end at noon.', cloze_en: 'We ____ at noon.', distractors: ['pull out', 'take on', 'back off'] }),
    ];
    const spy = stubSeeds(111, 222);
    renderNoon({ plan: makePlan(items), cards });
    await screen.findByText('We finish at noon.');
    expect(optionNames()).toEqual(sampleWithSeed(['give up', 'show off', 'step in', 'wrap up'], 4, 111));
    expect(optionNames()).toContain('wrap up');
    expect(screen.queryByRole('button', { name: /秒答/u })).toBeNull();

    click('give up');
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('✕');
    expect(status.textContent).toContain('答錯');
    expect(status.textContent).toContain('We wrap up at noon.');
    click(/秒答/u);

    await screen.findByText('We end at noon.');
    expect(optionNames()).toEqual(sampleWithSeed(['pull out', 'take on', 'back off', 'sign off'], 4, 222));
    click('sign off');
    expect(screen.getByRole('status').textContent).toContain('✓');
    expect(screen.getByRole('status').textContent).toContain('答對');
    expect(screen.getByRole('button', { name: /猶豫/u })).toBeTruthy();
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe('NoonPage recall question', () => {
  it('(AC-T33-3) (TC-4) the three prompt kinds use their label and question; the prompt is recallPrompt text and never the chunk', async () => {
    const cards = [
      makeCard(1, { chunk: 'touch base', schedule: collected() }),
      makeCard(2, { chunk: 'wrap up', schedule: collected() }),
      makeCard(3, { chunk: 'sort out', schedule: collected(), meaningZh: '解決、整理好', exampleEn: null }),
    ];
    const items = [makeItem(1, { plain_en: 'Contact each other briefly.', cloze_en: 'Let us ____ soon.' }), makeItem(2, { cloze_en: 'We ____ before noon.' }), makeItem(3)];
    renderNoon({ plan: makePlan(items), cards });

    await screen.findByText('Contact each other briefly.');
    expect(screen.getByText('簡單說法')).toBeTruthy();
    expect(screen.getByText('專業說法怎麼說？先在心裡想好，再看答案。')).toBeTruthy();
    expect(screen.queryByText('touch base')).toBeNull();
    click('看答案');
    click(/秒答/u);

    await screen.findByText('We ____ before noon.');
    expect(screen.getByText('克漏字句')).toBeTruthy();
    expect(screen.getByText('空格裡的專業說法是什麼？先在心裡想好，再看答案。')).toBeTruthy();
    click('看答案');
    click(/秒答/u);

    await screen.findByText('中文意思');
    expect(screen.getByText('英文的專業說法怎麼說？先在心裡想好，再看答案。')).toBeTruthy();
    expect(screen.getByText('解決、整理好')).toBeTruthy();
    expect(screen.queryByText('sort out')).toBeNull();
  });

  it('(AC-T33-3) (TC-5) reveal shows chunk, meaning and example (chunk bold); a meaning prompt is not repeated; no rating before reveal', async () => {
    const cards = [
      makeCard(1, { chunk: 'wrap up', meaningZh: '結束、收尾', exampleEn: 'We wrap up at noon.', schedule: collected() }),
      makeCard(2, { chunk: 'sort out', meaningZh: '解決、整理好', exampleEn: null, schedule: collected() }),
    ];
    renderNoon({ plan: makePlan([makeItem(1, { cloze_en: 'We ____ at noon.' }), makeItem(2)]), cards });

    await screen.findByText('We ____ at noon.');
    expect(screen.getByRole('status').textContent).not.toContain('wrap up');
    expect(screen.getByRole('status').textContent).not.toContain('結束');
    expect(screen.queryByRole('button', { name: /秒答/u })).toBeNull();
    click('看答案');
    const answer = screen.getByRole('status');
    expect(answer.textContent).toContain('wrap up');
    expect(answer.textContent).toContain('結束、收尾');
    expect(answer.textContent).toContain('We wrap up at noon.');
    expect(answer.querySelector('strong')?.textContent).toBe('wrap up');
    expect(screen.queryByRole('button', { name: '看答案' })).toBeNull();
    click(/秒答/u);

    await screen.findByText('中文意思');
    click('看答案');
    expect(screen.getByRole('status').textContent).toContain('sort out');
    expect(screen.getAllByText('解決、整理好')).toHaveLength(1);
    expect(screen.getByRole('status').querySelector('strong')).toBeNull();
  });
});

describe('NoonPage order question', () => {
  const blocks = ['the', 'cat', 'saw', 'the', 'dog'];
  const order = (): { cards: Card[]; items: NoonItem[] } => ({
    cards: [makeCard(1, { schedule: reviewing(), chunk: 'saw' })],
    items: [makeItem(1, { context_zh: '貓看到狗。', blocks, shuffled_order: [3, 1, 0, 2, 4] })],
  });
  const place = (name: string) => {
    fireEvent.click(within(screen.getByRole('list', { name: '題庫' })).getAllByRole('button', { name })[0] as HTMLElement);
  };

  it('(AC-T33-4) (TC-6) either "the" may go first; a full correct sequence is right; button is disabled with the missing count until complete', async () => {
    const { cards, items } = order();
    renderNoon({ plan: makePlan(items), cards });
    await screen.findByText('貓看到狗。');
    const button = () => screen.getByRole('button', { name: /^還差|^檢查答案/u });
    expect(button().textContent).toBe('還差 5 個語塊');
    expect((button() as HTMLButtonElement).disabled).toBe(true);
    for (const text of ['the', 'cat', 'saw', 'the']) place(text);
    expect(button().textContent).toBe('還差 1 個語塊');
    place('dog');
    expect((button() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button());
    expect(screen.getByRole('status').textContent).toContain('答對');
    expect(screen.getByRole('status').textContent).toContain('✓');
    expect(screen.getByRole('button', { name: /忘記/u })).toBeTruthy();
  });

  it('(AC-T33-4) (TC-6) a wrong sequence is wrong; clicking a placed block puts it back', async () => {
    const { cards, items } = order();
    renderNoon({ plan: makePlan(items), cards });
    await screen.findByText('貓看到狗。');
    for (const text of ['dog', 'cat', 'saw', 'the', 'the']) place(text);
    const row = screen.getByRole('list', { name: '答案列' });
    expect(within(row).getAllByRole('button')).toHaveLength(5);
    fireEvent.click(within(row).getAllByRole('button')[0] as HTMLElement);
    expect(within(row).getAllByRole('button')).toHaveLength(4);
    expect(within(screen.getByRole('list', { name: '題庫' })).getAllByRole('button')).toHaveLength(1);
    place('dog');
    fireEvent.click(screen.getByRole('button', { name: '檢查答案' }));
    expect(screen.getByRole('status').textContent).toContain('答錯');
    expect(screen.getByRole('status').textContent).toContain('✕');
  });

  it('(AC-T33-4) (TC-6) with three blocks, one placed shows "還差 2 個語塊"', async () => {
    renderNoon({
      plan: makePlan([makeItem(1, { context_zh: '情境', blocks: ['a', 'b', 'c'], shuffled_order: [1, 2, 0] })]),
      cards: [makeCard(1, { schedule: reviewing() })],
    });
    await screen.findByText('情境');
    place('b');
    expect(screen.getByRole('button', { name: '還差 2 個語塊' })).toBeTruthy();
  });
});

describe('NoonPage ratings and review requests', () => {
  it('(AC-T33-5) (TC-7) the days under each button equal applyReview with the current srs; B sends mode B, A sends mode A', async () => {
    const srs = SrsSettingsSchema.parse({ step_days: [2, 5, 10], after_last_days: 10, forgot_days: 1 });
    const { cards, items } = threeKinds();
    const { review } = renderNoon({ plan: makePlan(items), cards, srs });
    await screen.findByText('你要排出句子。');
    for (const text of ['I', 'push back', 'on the plan.']) {
      fireEvent.click(within(screen.getByRole('list', { name: '題庫' })).getByRole('button', { name: text }));
    }
    click('檢查答案');
    const expectNext = (card: Card) => {
      for (const [rating, label] of [['fast', '秒答'], ['hesitant', '猶豫'], ['forgot', '忘記']] as const) {
        const outcome = applyReview(card.schedule, rating, TODAY, srs);
        if (!outcome.ok) throw new Error('applyReview failed');
        const days = outcome.value.intervalDaysApplied;
        expect(screen.getByRole('button', { name: new RegExp(label, 'u') }).textContent).toContain(days === 1 ? '明天' : `${String(days)} 天後`);
      }
    };
    expectNext(cards[0] as Card);
    expect(screen.getByRole('button', { name: /秒答/u }).textContent).toContain('5 天後');
    click(/秒答/u);
    await waitFor(() => {
      expect(review).toHaveBeenCalledWith({ cardId: cardId(1), mode: 'B', rating: 'fast' });
    });

    await screen.findByText('We finish at noon.');
    click(optionNames()[0] ?? '');
    expectNext(cards[1] as Card);
    expect(screen.getByRole('button', { name: /猶豫/u }).textContent).toContain('2 天後');
    click(/猶豫/u);
    await waitFor(() => {
      expect(review).toHaveBeenCalledWith({ cardId: cardId(2), mode: 'A', rating: 'hesitant' });
    });

    await screen.findByText('Let us ____ soon.');
    click('看答案');
    expectNext(cards[2] as Card);
    expect(screen.getByRole('button', { name: /秒答/u }).textContent).toContain('明天');
    click(/忘記/u);
    await waitFor(() => {
      expect(review).toHaveBeenCalledWith({ cardId: cardId(3), mode: 'A', rating: 'forgot' });
    });
  });

  it('(AC-T33-6) (TC-8) conflict shows no error and moves on; another error shows its reason and the same button works again', async () => {
    const calls: string[] = [];
    let second = 0;
    const review: NonNullable<ApiClient['review']> = (req) => {
      calls.push(req.cardId);
      if (req.cardId === cardId(1)) return Promise.resolve(err({ kind: 'conflict', entity: 'card', message: 'x' }));
      second += 1;
      return Promise.resolve(second === 1 ? err(rejected('unavailable')) : ok(makeCard(2)));
    };
    renderNoon({
      plan: makePlan([makeItem(1), makeItem(2)]),
      cards: [makeCard(1, { chunk: 'alpha beta' }), makeCard(2, { chunk: 'gamma delta' })],
      review,
    });
    await screen.findByText('中午｜複習 1／2', { selector: 'h1' });
    click('看答案');
    click(/秒答/u);
    await screen.findByText('中午｜複習 2／2', { selector: 'h1' });
    expect(screen.queryByRole('alert')).toBeNull();

    click('看答案');
    click(/猶豫/u);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('暫時連不上服務');
    expect(screen.getByRole('button', { name: /猶豫/u })).toBeTruthy();
    click(/猶豫/u);
    await screen.findByText('今天的複習都答完了');
    expect(calls).toEqual([cardId(1), cardId(2), cardId(2)]);
  });
});

describe('NoonPage progress and check-ins', () => {
  const twentyFive = () => {
    const cards = Array.from({ length: 25 }, (_, i) => makeCard(i + 1, { schedule: i < 15 ? learning() : collected() }));
    return { cards, plan: makePlan(cards.map((c, i) => makeItem(i + 1, { card_id: c.id }))) };
  };

  it('(AC-T33-6) (TC-9) cards already reviewed today are skipped, so a reload continues from the first unreviewed card', async () => {
    const { cards, plan } = twentyFive();
    renderNoon({ plan, cards, reviewed: cards.slice(0, 8).map((c) => c.id) });
    await screen.findByText('中午｜複習 9／25', { selector: 'h1' });
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('8');
  });

  it('(AC-T33-7) (TC-10) sends noon opened on open and cards completed after the last answer', async () => {
    const { checkin } = renderNoon({ plan: makePlan([makeItem(1)]), cards: [makeCard(1)] });
    await screen.findByText('中午｜複習 1／1', { selector: 'h1' });
    await waitFor(() => {
      expect(checkin.mock.calls.map(([e]) => [e.slot, e.step, e.status])).toEqual([['noon', 'slot', 'opened']]);
    });
    click('看答案');
    click(/秒答/u);
    await screen.findByText('今天的複習都答完了');
    await waitFor(() => {
      expect(checkin.mock.calls.map(([e]) => [e.planDate, e.slot, e.step, e.status])).toEqual([
        [TODAY, 'noon', 'slot', 'opened'],
        [TODAY, 'noon', 'cards', 'completed'],
      ]);
    });
    expect(heading()).toBe('中午｜複習 1／1');
  });

  it('(AC-T33-7) (TC-10) zero cards: both events on open, and the zero-card screen', async () => {
    const { checkin } = renderNoon({ plan: makePlan([], { seedRemaining: 0 }) });
    await screen.findByText('中午這段算完成了');
    await waitFor(() => {
      expect(checkin.mock.calls.map(([e]) => e.status)).toEqual(['opened', 'completed']);
    });
    expect(heading()).toBe('中午｜複習 0／0');
    expect(screen.getByText('今天只有 0 張')).toBeTruthy();
    expect(screen.getByText('種子庫剩餘 0 條')).toBeTruthy();
  });

  it('(AC-T33-7) (TC-10) a failed check-in only adds one line at the bottom; answering still works', async () => {
    const { review } = renderNoon({
      plan: makePlan([makeItem(1)]),
      cards: [makeCard(1)],
      checkin: () => Promise.resolve(err(rejected('internal'))),
    });
    await screen.findByText(/打卡沒有送出/u);
    click('看答案');
    click(/忘記/u);
    await screen.findByText('今天的複習都答完了');
    expect(review).toHaveBeenCalledTimes(1);
  });

  it('(AC-T33-8) (TC-11) fewer than 25 cards: notice and composition 14／4／0, header shows i／N', async () => {
    const cards = [
      ...Array.from({ length: 14 }, (_, i) => makeCard(i + 1, { schedule: learning() })),
      ...Array.from({ length: 4 }, (_, i) => makeCard(i + 15, { schedule: collected() })),
    ];
    const plan = makePlan(cards.map((c, i) => makeItem(i + 1, { card_id: c.id })), { seedRemaining: 0 });
    renderNoon({ plan, cards });
    await screen.findByText('今天只有 18 張');
    expect(heading()).toBe('中午｜複習 1／18');
    expect(screen.getByText('到期舊卡 14')).toBeTruthy();
    expect(screen.getByText('新卡 4')).toBeTruthy();
    expect(screen.getByText('種子庫剩餘 0 條')).toBeTruthy();
  });

  it('(AC-T33-8) (TC-11) a null seedRemaining hides the seed-library item', async () => {
    renderNoon({ plan: makePlan([makeItem(1)], { seedRemaining: null }), cards: [makeCard(1)] });
    await screen.findByText('今天只有 1 張');
    expect(screen.queryByText(/種子庫/u)).toBeNull();
  });

  it('(AC-T33-8) 25 cards show no "only N" notice', async () => {
    const { cards, plan } = twentyFive();
    renderNoon({ plan, cards });
    await screen.findByText('中午｜複習 1／25', { selector: 'h1' });
    expect(screen.queryByText(/今天只有/u)).toBeNull();
  });
});

describe('NoonPage layout and loading', () => {
  it('(AC-T33-10) (TC-13) the rail appears only on a wide screen and carries progress, composition and the no-microphone line', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        media: query,
        matches: query === '(min-width: 900px)',
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
    renderNoon({ plan: makePlan([makeItem(1)], { seedRemaining: 512 }), cards: [makeCard(1)] });
    await screen.findByText('今日進度');
    expect(within(screen.getByRole('complementary')).getByText('種子庫剩餘 512 條')).toBeTruthy();
    expect(screen.getAllByText('不用出聲・不需要麥克風').length).toBeGreaterThanOrEqual(2);
  });

  it('(AC-T33-10) (TC-13) no rail on a narrow screen', async () => {
    renderNoon({ plan: makePlan([makeItem(1)]), cards: [makeCard(1)] });
    await screen.findByText('中午｜複習 1／1', { selector: 'h1' });
    expect(screen.queryByText('今日進度')).toBeNull();
    expect(screen.getAllByText('不用出聲・不需要麥克風')).toHaveLength(1);
  });

  it('(AC-T34-10) (TC-12) the wide-screen rail has a secondary "新增字卡" link to /cards/new; the narrow screen has none', async () => {
    renderNoon({ plan: makePlan([makeItem(1)]), cards: [makeCard(1)] });
    await screen.findByText('中午｜複習 1／1', { selector: 'h1' });
    expect(screen.queryByRole('link', { name: '新增字卡' })).toBeNull();
    cleanup();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        media: query,
        matches: query === '(min-width: 900px)',
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
    renderNoon({ plan: makePlan([makeItem(1)]), cards: [makeCard(1)] });
    await screen.findByText('今日進度');
    expect(within(screen.getByRole('complementary')).getByRole('link', { name: '新增字卡' }).getAttribute('href')).toBe('/cards/new');
  });

  it('(AC-T33-9) the whole flow never asks for the microphone', async () => {
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    const { cards, items } = threeKinds();
    renderNoon({ plan: makePlan(items), cards });
    await screen.findByText('你要排出句子。');
    expect(screen.getAllByText('不用出聲・不需要麥克風').length).toBeGreaterThanOrEqual(1);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('(AC-T33-7) a plan that is not ready shows an error card with a retry that asks again', async () => {
    const planToday = vi.fn<NonNullable<ApiClient['planToday']>>(() => Promise.resolve(ok(failedPlan())));
    const noonToday = vi.fn<ApiClient['noonToday']>(() => Promise.resolve(ok(noonFailedList())));
    renderNoon({ planToday, noonToday });
    await screen.findByText('中午的字卡沒備好');
    expect(noonToday.mock.calls).toEqual([[false]]);
    click('重試');
    await waitFor(() => {
      expect(noonToday).toHaveBeenCalledWith(true, expect.anything());
    });
  });

  it('(AC-T33-6) a failed load shows the reason and a retry', async () => {
    renderNoon({ planToday: () => Promise.resolve(err(rejected('unavailable'))) });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('暫時連不上服務');
    expect(screen.getByRole('button', { name: '重試' })).toBeTruthy();
  });
});

describe('NoonPage: the noon list states (T-062)', () => {
  const nCards = (n: number) => {
    const cards = Array.from({ length: n }, (_, i) => makeCard(i + 1, { schedule: i < 15 ? learning() : collected() }));
    return { cards, items: cards.map((c, i) => makeItem(i + 1, { card_id: c.id })) };
  };
  const frozenSetup = (n: number, noonFallbackReason: ReadyPlan['noonFallbackReason']) => {
    const { cards, items } = nCards(n);
    return { cards, plan: makePlan(items, { noonFallbackReason, seedRemaining: 0 }) };
  };
  const failedList = (): Pick<Setup, 'planToday' | 'noonToday'> => ({
    planToday: () => Promise.resolve(ok(failedPlan())),
    noonToday: () => Promise.resolve(ok(noonFailedList())),
  });
  const heading2 = (name: string) => screen.findByRole('heading', { level: 2, name });

  it('(AC-T62-5) (AC-T62-6) (TC-11) (TC-12) a failed list shows the card, starts no question, sends no check-in, and has one retry', async () => {
    const { checkin } = renderNoon({ ...failedList() });
    await heading2('中午的字卡沒備好');
    expect(screen.getByRole('alert').textContent).toBe('中午的字卡名單還沒備好。');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getAllByRole('button', { name: '重試' })).toHaveLength(1);
    expect(checkin).not.toHaveBeenCalled();
  });

  it('(AC-T62-5) (AC-T62-6) (TC-11) (TC-12) a pending list shows the waiting card without any button or check-in', async () => {
    const { checkin } = renderNoon({
      planToday: () => Promise.resolve(ok(failedPlan())),
      noonToday: () => Promise.resolve(ok({ status: 'pending', planDate: TODAY })),
    });
    await heading2('中午的字卡還在準備');
    expect(screen.queryByRole('button', { name: /重試/u })).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(checkin).not.toHaveBeenCalled();
  });

  it('(AC-T62-5) (TC-11) while retrying: one disabled busy button and still no check-in', async () => {
    const noonToday = vi.fn<ApiClient['noonToday']>((retry) =>
      retry ? new Promise(() => undefined) : Promise.resolve(ok(noonFailedList())),
    );
    const { checkin } = renderNoon({ planToday: () => Promise.resolve(ok(failedPlan())), noonToday });
    await heading2('中午的字卡沒備好');
    click('重試');
    const busy = await screen.findByRole('button', { name: '重試中…' });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    expect(checkin).not.toHaveBeenCalled();
  });

  it('(AC-T62-4) (AC-T62-8) (TC-15) a successful retry freezes the list, then opened is sent once', async () => {
    const { cards, plan } = frozenSetup(3, null);
    const noonToday = vi.fn<ApiClient['noonToday']>((retry) =>
      Promise.resolve(ok(retry ? noonReadyFrom(plan) : noonFailedList())),
    );
    const { checkin } = renderNoon({ cards, planToday: () => Promise.resolve(ok(failedPlan())), noonToday });
    await heading2('中午的字卡沒備好');
    expect(checkin).not.toHaveBeenCalled();
    click('重試');
    await screen.findByText('中午｜複習 1／3', { selector: 'h1' });
    await waitFor(() => {
      expect(checkin.mock.calls.map(([e]) => e.status)).toEqual(['opened']);
    });
  });

  it('(AC-T62-6) (TC-12) a frozen list never shows 重試 (full, short, empty, answering, finished) and never sends retry: true', async () => {
    const noonToday = vi.fn<ApiClient['noonToday']>(() => Promise.resolve(ok(noonFailedList())));
    for (const n of [25, 12, 0]) {
      renderNoon({ ...frozenSetup(n, 'llm_batch_failed'), noonToday });
      await screen.findByRole('heading', { level: 1 });
      await screen.findByText(n === 0 ? '中午這段算完成了' : /簡化版/u);
      expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
      cleanup();
    }
    const one = renderNoon({ ...frozenSetup(1, null), noonToday });
    await screen.findByText('中午｜複習 1／1', { selector: 'h1' });
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    click('看答案');
    click(/秒答/u);
    await screen.findByText('今天的複習都答完了');
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    expect(one.review).toHaveBeenCalledTimes(1);
    expect(noonToday).not.toHaveBeenCalled();
  });

  it('(AC-T62-6) (TC-12) when the cards fail to load after freezing, the button says 重新載入, only re-reads cards and never sends retry: true', async () => {
    const { cards, plan } = frozenSetup(1, null);
    let first = true;
    const listCards = vi.fn<NonNullable<ApiClient['listCards']>>(() => {
      const answer = first ? Promise.resolve(err(rejected('unavailable'))) : Promise.resolve(ok(cards));
      first = false;
      return answer;
    });
    const noonToday = vi.fn<ApiClient['noonToday']>(() => Promise.resolve(ok(noonFailedList())));
    const planToday = vi.fn<NonNullable<ApiClient['planToday']>>(() => Promise.resolve(ok(plan)));
    renderNoon({ planToday, noonToday, listCards });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('暫時連不上服務');
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    click('重新載入');
    await screen.findByText('中午｜複習 1／1', { selector: 'h1' });
    expect(listCards).toHaveBeenCalledTimes(2);
    expect(planToday).toHaveBeenCalledTimes(1);
    expect(noonToday).not.toHaveBeenCalled();
  });

  const note = (text: string) => screen.findByText(text);
  const after = (a: HTMLElement, b: HTMLElement) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

  it('(AC-T62-7) (AC-T62-8) (TC-14) 25 simplified cards show only the simplified sentence', async () => {
    renderNoon(frozenSetup(25, 'llm_batch_failed'));
    await note('今天題目是簡化版：語言模型沒有回應。');
    expect(screen.queryByText(/今天只有/u)).toBeNull();
  });

  it('(AC-T62-8) (TC-14) fewer than 25 simplified cards show both sentences, the simplified one above', async () => {
    renderNoon(frozenSetup(12, 'resolve_failed'));
    const simplified = await note('今天題目是簡化版：沒有可用的語言模型。');
    const only = await screen.findByText('今天只有 12 張');
    expect(after(simplified, only)).toBe(true);
  });

  it('(AC-T62-8) (TC-14) zero simplified cards: simplified first, then the zero-card notice and the completion text', async () => {
    renderNoon(frozenSetup(0, 'no_consent'));
    const simplified = await note('今天題目是簡化版：還沒同意使用付費供應商。');
    const zero = await screen.findByText('今天只有 0 張');
    expect(after(simplified, zero)).toBe(true);
    expect(screen.getByText('中午這段算完成了')).toBeTruthy();
  });

  it('(AC-T62-8) (TC-14) a null reason shows no simplified sentence, same as before', async () => {
    renderNoon(frozenSetup(25, null));
    await screen.findByText('中午｜複習 1／25', { selector: 'h1' });
    expect(screen.queryByText(/簡化版/u)).toBeNull();
  });

  it('(AC-T62-8) (TC-14) the reason from /noon/today is shown the same way as from /plan/today', async () => {
    const { cards, plan } = frozenSetup(12, 'usage_read_failed');
    renderNoon({
      cards,
      planToday: () => Promise.resolve(ok(failedPlan())),
      noonToday: () => Promise.resolve(ok(noonReadyFrom(plan))),
    });
    await note('今天題目是簡化版：無法確認本月用量。');
    expect(screen.getByText('今天只有 12 張')).toBeTruthy();
  });

  it('(AC-T62-8) (TC-15) zero cards: opened then completed, in that order, after the list is frozen', async () => {
    const { checkin } = renderNoon(frozenSetup(0, 'llm_batch_failed'));
    await screen.findByText('中午這段算完成了');
    await waitFor(() => {
      expect(checkin.mock.calls.map(([e]) => [e.slot, e.step, e.status])).toEqual([
        ['noon', 'slot', 'opened'],
        ['noon', 'cards', 'completed'],
      ]);
    });
  });

  it('(AC-T62-10) (TC-17) a frozen list never reads the settings', async () => {
    const getSettings = vi.fn<ApiClient['getSettings']>(() => Promise.resolve(err({ kind: 'internal', message: 'x' })));
    renderNoon({ ...frozenSetup(1, null), getSettings });
    await screen.findByText('中午｜複習 1／1', { selector: 'h1' });
    expect(getSettings).not.toHaveBeenCalled();
  });

  it('(AC-T62-10) (TC-17) a not-ready card reads the settings once and shows the slot eyebrow; a failure falls back to the defaults', async () => {
    const getSettings = vi.fn<ApiClient['getSettings']>(() => Promise.resolve(err({ kind: 'internal', message: 'x' })));
    renderNoon({ ...failedList(), getSettings });
    await heading2('中午的字卡沒備好');
    await waitFor(() => {
      expect(getSettings).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText(/ · \d\d:\d\d$/u)).not.toBeNull();
  });
});
