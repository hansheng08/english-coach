// @vitest-environment jsdom
import { AnswerIdSchema, CardIdSchema, err, ok } from '@english-coach/contracts';
import type { AppError, Card, EveningUpgradeResponse, Result, UpgradeChunk } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api/client';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { EveningUpgrade } from './EveningUpgrade';

afterEach(cleanup);

const ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');
const CHUNKS: readonly UpgradeChunk[] = [
  { chunk: 'spend my evenings', meaning_zh: '把晚上時間花在', example_en: 'I spend my evenings reading.', senior_index: 0 },
  { chunk: 'keep my speaking sharp', meaning_zh: '讓口說維持敏銳', example_en: 'It keeps my speaking sharp.', senior_index: 1 },
  { chunk: 'practice every day', meaning_zh: '每天練習', example_en: 'I practice every day.', senior_index: 0 },
  { chunk: 'make progress', meaning_zh: '有進步', example_en: 'I make progress.', senior_index: 0 },
  { chunk: 'stay consistent', meaning_zh: '保持穩定', example_en: 'I stay consistent.', senior_index: 1 },
];

const cardOf = (n: number, chunk: string): Card => ({
  id: CardIdSchema.parse(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`),
  chunk,
  meaningZh: null,
  exampleEn: null,
  synonyms: [],
  sourceSentence: null,
  sourceType: 'evening',
  schedule: { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null },
  priorityNew: true,
  ttsPath: null,
  generatedBy: null,
  createdAt: '2026-11-29T13:00:00Z',
  masteredAt: null,
});

type Upgrade = ApiClient['upgradeEvening'];

function renderList(count: number, upgrade: Upgrade = () => Promise.resolve(ok({ answerId: ANSWER_ID, items: [] }))) {
  const upgradeEvening = vi.fn<Upgrade>(upgrade);
  const enrichCard = vi.fn<ApiClient['enrichCard']>((id) => Promise.resolve(ok({ ...cardOf(1, 'x'), id })));
  const runtime = makeTestApiRuntime({ client: { upgradeEvening, enrichCard } });
  render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<EveningUpgrade answerId={ANSWER_ID} chunks={CHUNKS.slice(0, count)} />} />
          <Route path="/login" element={<p>LOGIN</p>} />
        </Routes>
      </MemoryRouter>
    </ApiProvider>,
  );
  return { upgradeEvening, enrichCard };
}

const boxes = (): HTMLInputElement[] => within(screen.getByRole('list', { name: '可勾選的語塊' })).getAllByRole('checkbox');
const confirmButton = (n: number): HTMLElement => screen.getByRole('button', { name: `加入明天的新卡（${String(n)}）` });
const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('EveningUpgrade (AC-16)', () => {
  it('(AC-T40-7) (TC-7) lists 3 or 5 chunks with the title and help, none ticked, and 0 can be confirmed', () => {
    for (const count of [3, 5]) {
      cleanup();
      renderList(count);
      expect(screen.getByRole('heading', { level: 2, name: '勾選要加入的語塊（最多 5 個）' })).toBeTruthy();
      expect(screen.getByText('確認後變成字卡，明天中午優先出現在新卡。')).toBeTruthy();
      expect(boxes()).toHaveLength(count);
      expect(boxes().every((b) => !b.checked)).toBe(true);
      expect(screen.getByText('spend my evenings')).toBeTruthy();
      expect(screen.getByText('把晚上時間花在')).toBeTruthy();
      expect((confirmButton(0) as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it('(AC-T40-7) (AC-T40-8) (TC-7) the number keys 1～5 toggle the matching chunk and the button count follows; keys past the list or with a modifier do nothing', () => {
    renderList(3);
    fireEvent.keyDown(window, { key: '2' });
    expect(boxes().map((b) => b.checked)).toEqual([false, true, false]);
    expect(confirmButton(1)).toBeTruthy();
    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '3', ctrlKey: true });
    expect(boxes().map((b) => b.checked)).toEqual([true, true, false]);
    expect(confirmButton(2)).toBeTruthy();
    fireEvent.keyDown(window, { key: '2' });
    expect(boxes().map((b) => b.checked)).toEqual([true, false, false]);
    fireEvent.click(boxes()[2] as HTMLElement);
    expect(confirmButton(2)).toBeTruthy();
  });

  it('(AC-T40-8) (AC-T40-9) (TC-8) sends the ticked indexes; only the newly created card is enriched; the button locks until the ticks change; a second confirm sends again', async () => {
    const created = cardOf(5, 'spend my evenings');
    const existing = cardOf(6, 'practice every day');
    const { upgradeEvening, enrichCard } = renderList(3, () =>
      Promise.resolve(
        ok<EveningUpgradeResponse>({
          answerId: ANSWER_ID,
          items: [
            { index: 0, card: created, alreadyCollected: false },
            { index: 2, card: existing, alreadyCollected: true },
          ],
        }),
      ),
    );
    fireEvent.click(boxes()[2] as HTMLElement);
    fireEvent.click(boxes()[0] as HTMLElement);
    fireEvent.click(confirmButton(2));
    await flush();
    expect(upgradeEvening).toHaveBeenCalledTimes(1);
    expect(upgradeEvening).toHaveBeenCalledWith({ answerId: ANSWER_ID, chunkIndexes: [0, 2] });
    expect(enrichCard).toHaveBeenCalledTimes(1);
    expect(enrichCard).toHaveBeenCalledWith(created.id);
    expect(screen.getByRole('status').textContent).toBe('已加入 2 個');
    expect((confirmButton(2) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(boxes()[1] as HTMLElement);
    expect((confirmButton(3) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirmButton(3));
    await flush();
    expect(upgradeEvening).toHaveBeenCalledTimes(2);
    expect(upgradeEvening).toHaveBeenLastCalledWith({ answerId: ANSWER_ID, chunkIndexes: [0, 1, 2] });
    expect(screen.getByRole('status').textContent).toBe('已加入 3 個');
  });

  it('(AC-T40-8) (TC-8) confirming 0 sends an empty list; while sending the button cannot be pressed again', async () => {
    let release: (r: Result<EveningUpgradeResponse, AppError>) => void = () => undefined;
    const { upgradeEvening } = renderList(
      3,
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    fireEvent.click(confirmButton(0));
    fireEvent.click(confirmButton(0));
    expect(upgradeEvening).toHaveBeenCalledTimes(1);
    expect(upgradeEvening).toHaveBeenCalledWith({ answerId: ANSWER_ID, chunkIndexes: [] });
    expect((confirmButton(0) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      release(ok({ answerId: ANSWER_ID, items: [] }));
      await Promise.resolve();
    });
    expect(screen.getByRole('status').textContent).toBe('已加入 0 個');
  });

  it('(AC-T40-9) (TC-8) a failing enrichCard shows nothing', async () => {
    const { enrichCard } = renderList(3, () =>
      Promise.resolve(ok({ answerId: ANSWER_ID, items: [{ index: 0, card: cardOf(5, 'spend my evenings'), alreadyCollected: false }] })),
    );
    enrichCard.mockResolvedValue(err({ kind: 'timeout', provider: 'gemini', capability: 'llm', message: 'x' }));
    fireEvent.click(boxes()[0] as HTMLElement);
    fireEvent.click(confirmButton(1));
    await flush();
    await flush();
    expect(enrichCard).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('已加入 1 個');
  });

  it('(AC-T40-10) (TC-9) a db_failed upgrade shows the error card with the reason, keeps the ticks, and can be confirmed again', async () => {
    let fail = true;
    const { upgradeEvening } = renderList(3, () =>
      Promise.resolve(fail ? err({ kind: 'db_failed', message: 'x' }) : ok({ answerId: ANSWER_ID, items: [] })),
    );
    fireEvent.click(boxes()[1] as HTMLElement);
    fireEvent.click(confirmButton(1));
    await flush();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: '沒有存到' })).toBeTruthy();
    expect(boxes().map((b) => b.checked)).toEqual([false, true, false]);
    expect(screen.queryByRole('status')).toBeNull();
    expect((confirmButton(1) as HTMLButtonElement).disabled).toBe(false);

    fail = false;
    fireEvent.click(confirmButton(1));
    await flush();
    expect(upgradeEvening).toHaveBeenCalledTimes(2);
    expect(upgradeEvening).toHaveBeenLastCalledWith({ answerId: ANSWER_ID, chunkIndexes: [1] });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('已加入 1 個');
  });

  it('(AC-T40-10) (TC-9) the error card’s own retry button also sends again', async () => {
    const { upgradeEvening } = renderList(3, () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })));
    fireEvent.click(confirmButton(0));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: '再試一次' }));
    await flush();
    expect(upgradeEvening).toHaveBeenCalledTimes(2);
  });

  it('(AC-T40-10) (TC-9) an unauthenticated upgrade goes to /login', async () => {
    renderList(3, () => Promise.resolve(err({ kind: 'unauthenticated', message: 'x' })));
    fireEvent.click(confirmButton(0));
    await flush();
    expect(screen.getByText('LOGIN')).toBeTruthy();
  });
});
