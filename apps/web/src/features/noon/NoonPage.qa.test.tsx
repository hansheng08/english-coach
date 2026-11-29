// @vitest-environment jsdom
import { err, ok } from '@english-coach/contracts';
import type { AppError, Card, CheckinEvent, DailyPlan, ReviewRequest, SrsSettings } from '@english-coach/contracts';
import { SrsSettingsSchema } from '@english-coach/contracts';
import { applyReview, sampleWithSeed } from '@english-coach/domain';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { NoonPage } from './NoonPage';
import { collected, learning, makeCard, makeItem, makePlan, threeKinds, TODAY } from './test/builders';

afterEach(() => {
  vi.restoreAllMocks();
});

const DEFAULT_SRS = SrsSettingsSchema.parse({});

type Setup = {
  readonly plan?: DailyPlan;
  readonly cards?: readonly Card[];
  readonly reviewed?: readonly Card['id'][];
  readonly srs?: SrsSettings;
  readonly review?: ApiClient['review'];
  readonly checkin?: ApiClient['checkin'];
};

function renderNoon(s: Setup) {
  const review = vi.fn<(req: ReviewRequest) => ReturnType<NonNullable<ApiClient['review']>>>(
    s.review ?? ((req) => Promise.resolve(ok(makeCard(1, { id: req.cardId })))),
  );
  const checkin = vi.fn<(e: CheckinEvent) => ReturnType<NonNullable<ApiClient['checkin']>>>(
    s.checkin ?? (() => Promise.resolve(ok(null))),
  );
  const client: Partial<ApiClient> = {
    planToday: () => Promise.resolve(ok(s.plan ?? makePlan([]))),
    listCards: () => Promise.resolve(ok(s.cards ?? [])),
    listReviewedCardIds: () => Promise.resolve(ok(s.reviewed ?? [])),
    getSrsSettings: () => Promise.resolve(ok(s.srs ?? DEFAULT_SRS)),
    review,
    checkin,
  };
  render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/noon']}>
        <NoonPage />
      </MemoryRouter>
    </ApiProvider>,
  );
  return { review, checkin };
}

const stubSeeds = (...seeds: readonly number[]) => {
  let call = 0;
  vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
    if (array instanceof Uint32Array) array[0] = seeds[Math.min(call, seeds.length - 1)] ?? 0;
    call += 1;
    return array;
  });
};

const click = (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
};

describe('T-033 QA NoonPage', () => {
  it('(QA-5) (AC-T33-3) (TC-5) reveal cannot be undone: the look-answer button disappears and the chunk stays visible', async () => {
    const card = makeCard(3, { chunk: 'touch base', schedule: collected(), exampleEn: 'Let us touch base soon.', meaningZh: '聯絡一下' });
    const item = makeItem(3, { cloze_en: 'Let us ____ soon.' });
    renderNoon({ plan: makePlan([item]), cards: [card] });
    await screen.findByRole('button', { name: '看答案' });
    expect(screen.queryByRole('button', { name: '秒答' })).toBeNull();
    expect(screen.queryByText('touch base', { exact: true })).toBeNull();
    click('看答案');
    expect(screen.queryByRole('button', { name: '看答案' })).toBeNull();
    expect(screen.getAllByText('touch base', { exact: true }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /秒答/ })).toBeTruthy();
  });

  it('(QA-6) (AC-T33-3) (TC-4) a meaning prompt never shows the chunk in the stem, and does not repeat the meaning after reveal', async () => {
    const card = makeCard(4, { chunk: 'take ownership of', schedule: collected(), exampleEn: null, meaningZh: '負起責任' });
    const item = makeItem(4);
    renderNoon({ plan: makePlan([item]), cards: [card] });
    const stem = await screen.findByText('負起責任');
    expect(stem.className).not.toMatch(/answerChunk/u);
    expect(screen.queryByText('take ownership of')).toBeNull();
    click('看答案');
    expect(screen.getByText('take ownership of', { exact: true })).toBeTruthy();
    expect(screen.getAllByText('負起責任')).toHaveLength(1);
  });

  it('(QA-7) (AC-T33-2) (TC-3) four options include the chunk and the three distractors, in sampleWithSeed order', async () => {
    stubSeeds(7);
    const card = makeCard(2, { chunk: 'wrap up', schedule: learning() });
    const item = makeItem(2, { plain_en: 'We finish at noon.', cloze_en: 'We ____ at noon.', distractors: ['give up', 'show off', 'step in'] });
    renderNoon({ plan: makePlan([item]), cards: [card] });
    const buttons = await waitFor(() => within(screen.getByRole('list', { name: '選項' })).getAllByRole('button'));
    const labels = buttons.map((b) => b.textContent.replace(/[✓✕]/gu, '').trim());
    expect(labels).toHaveLength(4);
    expect(new Set(labels)).toEqual(new Set(['wrap up', 'give up', 'show off', 'step in']));
    expect(labels).toEqual(sampleWithSeed(['give up', 'show off', 'step in', 'wrap up'], 4, 7));
    expect(screen.queryByRole('button', { name: /秒答/ })).toBeNull();
  });

  it('(QA-8) (AC-T33-5) (TC-7) mode B sends review mode B; intervals under the buttons match applyReview', async () => {
    const srs = SrsSettingsSchema.parse({ learningStepsDays: [2, 5, 10], afterDays: 10, forgotDays: 1 });
    const { cards, items } = threeKinds();
    const b = cards[0];
    expect(b).toBeDefined();
    if (b === undefined) return;
    const { review } = renderNoon({ plan: makePlan(items), cards, srs });
    await screen.findByRole('button', { name: 'on the plan.' });
    click('I');
    click('push back');
    click('on the plan.');
    click('檢查答案');
    for (const rating of ['fast', 'hesitant', 'forgot'] as const) {
      const outcome = applyReview(b.schedule, rating, TODAY, srs);
      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        const label = outcome.value.intervalDaysApplied === 1 ? '明天' : `${String(outcome.value.intervalDaysApplied)} 天後`;
        expect(screen.getByRole('button', { name: new RegExp(label) })).toBeTruthy();
      }
    }
    click(/秒答/);
    await waitFor(() => {
      expect(review).toHaveBeenCalledTimes(1);
    });
    expect(review.mock.calls[0]?.[0]).toMatchObject({ cardId: b.id, mode: 'B', rating: 'fast' });
  });

  it('(QA-9) (AC-T33-7) (TC-10) open sends noon opened; the last rating then sends cards completed; a check-in error does not block the rating', async () => {
    const { cards, items } = threeKinds();
    const checkin = vi.fn<(e: CheckinEvent) => ReturnType<NonNullable<ApiClient['checkin']>>>();
    checkin.mockImplementation((e) =>
      e.status === 'opened'
        ? Promise.resolve(err({ kind: 'unavailable', provider: 'gemini', capability: 'llm', message: 'down' } satisfies AppError))
        : Promise.resolve(ok(null)),
    );
    const firstItem = items[0];
    const firstCard = cards[0];
    expect(firstItem).toBeDefined();
    expect(firstCard).toBeDefined();
    if (firstItem === undefined || firstCard === undefined) return;
    const { review } = renderNoon({ plan: makePlan([firstItem]), cards: [firstCard], checkin });
    await screen.findByText('打卡沒有送出：暫時連不上服務，稍後再試一次。');
    expect(checkin.mock.calls.map((c) => [c[0].status, c[0].slot, c[0].step])).toEqual([['opened', 'noon', 'slot']]);
    click('I');
    click('push back');
    click('on the plan.');
    click('檢查答案');
    click(/秒答/);
    await waitFor(() => {
      expect(review).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(checkin.mock.calls.map((c) => c[0].status)).toEqual(['opened', 'completed']);
    });
    expect(checkin.mock.calls[1]?.[0]).toMatchObject({ slot: 'noon', step: 'cards', status: 'completed' });
  });

  it('(QA-10) (AC-T33-7) (AC-T33-8) (TC-10) (TC-11) zero cards: opened then completed, the only-0 notice, and a hidden seed-library item when seedRemaining is null', async () => {
    const { checkin } = renderNoon({ plan: makePlan([], { seedRemaining: null }), cards: [] });
    await screen.findByRole('heading', { name: '今天只有 0 張' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('中午｜複習 0／0');
    expect(screen.queryByText(/種子庫剩餘/)).toBeNull();
    await waitFor(() => {
      expect(checkin.mock.calls.map((c) => [c[0].status, c[0].step])).toEqual([
        ['opened', 'slot'],
        ['completed', 'cards'],
      ]);
    });
  });
});
