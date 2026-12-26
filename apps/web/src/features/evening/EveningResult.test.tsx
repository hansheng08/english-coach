// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { AnswerIdSchema, CardIdSchema, err, NtdSchema, ok, PlanDateSchema, SettingsSchema, SlotStartSchema } from '@english-coach/contracts';
import type { AppError, CardState, CheckinRecord, ChunkHitEntry, Settings, SettingsResponse, Slot } from '@english-coach/contracts';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient, EveningChunkRead } from '../../api/client';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { EveningResultPage } from './EveningResultPage';

const NO_SCRIPT_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e02');
const TODAY = PlanDateSchema.parse('2026-11-29');
const CARD_ID = CardIdSchema.parse('00000000-0000-4000-8000-0000000000c1');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-29T21:30:00+08:00'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const hit = (target: string, level: ChunkHitEntry['level']): ChunkHitEntry => ({ target, level, matchedText: level === 'none' ? null : target });
const ev = (slot: Slot, step: string, status: CheckinRecord['status']): CheckinRecord => ({ planDate: TODAY, slot, step, status, recordedAt: '2026-11-29T13:00:00.000Z' });

const ALL_DONE: readonly CheckinRecord[] = [
  ev('morning', 'slot', 'opened'),
  ev('morning', 'reading', 'completed'),
  ev('morning', 'shadowing', 'completed'),
  ev('noon', 'slot', 'opened'),
  ev('noon', 'cards', 'completed'),
  ev('evening', 'slot', 'opened'),
  ev('evening', 'first_answer', 'completed'),
  ev('evening', 'rewrite_shadow', 'completed'),
  ev('evening', 'no_script', 'completed'),
];
const NOON_SKIPPED: readonly CheckinRecord[] = ALL_DONE.map((e) => (e.slot === 'noon' && e.status === 'completed' ? { ...e, status: 'skipped' as const } : e));

type Options = {
  readonly hits?: readonly ChunkHitEntry[];
  readonly mastered?: number;
  readonly seen?: readonly (15 | 60)[];
  readonly events?: readonly CheckinRecord[];
  readonly promoted?: boolean;
  readonly saveFails?: boolean;
};

const settingsOf = (seen: readonly (15 | 60)[]): SettingsResponse => {
  const settings: Settings = { ...SettingsSchema.parse({}), ui: { ...SettingsSchema.parse({}).ui, m2_seen: [...seen] } };
  return { settings, slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(0) };
};

function mount(options: Options = {}) {
  const hits = options.hits ?? [hit('spend my evenings', 'full')];
  const events = options.events ?? ALL_DONE;
  const stored: EveningChunkRead = { hits, targetCount: hits.length, fullHitCount: hits.filter((h) => h.level === 'full').length, sttProvider: 'groq' };
  const checkin = vi.fn<ApiClient['checkin']>(() => Promise.resolve(ok(null)));
  const saveSettings = vi.fn<ApiClient['saveSettings']>(() =>
    Promise.resolve(options.saveFails === true ? err<AppError>({ kind: 'db_failed', message: 'x' }) : ok(settingsOf([]))),
  );
  const counts: Readonly<Record<CardState, number>> = { collected: 0, learning: 0, reviewing: 0, mastered: options.mastered ?? 48 };
  const runtime = makeTestApiRuntime({
    client: {
      readEveningChunkResult: () => Promise.resolve(ok(stored)),
      checkin,
      saveSettings,
      listCheckins: () => Promise.resolve(ok(events)),
      listCheckinsBetween: () => Promise.resolve(ok(events)),
      countCardsByState: () => Promise.resolve(ok(counts)),
      getSettings: () => Promise.resolve(ok(settingsOf(options.seen ?? []))),
      noonCardCounts: () => Promise.resolve(ok(new Map([[TODAY, 25]]))),
      listEveningHintSources: () =>
        Promise.resolve(
          ok({
            reviewedToday:
              options.promoted === true ? [{ cardId: CARD_ID, chunk: 'dug into', state: 'reviewing' as const, intervalStep: 2, reviewedAtMs: 1 }] : [],
            reviewingFallback: [],
            states: new Map<typeof CARD_ID, CardState>([[CARD_ID, 'mastered']]),
          }),
        ),
    },
  });
  render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter initialEntries={[`/evening/result/${NO_SCRIPT_ID}`]}>
        <Routes>
          <Route path="/evening/result/:answerId" element={<EveningResultPage />} />
          <Route path="/evening" element={<p>EVENING PAGE</p>} />
          <Route path="/" element={<p>HOME</p>} />
        </Routes>
      </MemoryRouter>
    </ApiProvider>,
  );
  return { checkin, saveSettings };
}

describe('EveningResultPage: chunk results', () => {
  it('(AC-T42-10) (TC-11) shows each target in order: one tick, two 這次沒講到，下次再試, and 目標語塊 1／3 講出', async () => {
    mount({ hits: [hit('spend my evenings', 'full'), hit('keep it sharp', 'partial'), hit('practice every day', 'none')] });
    expect(await screen.findByRole('heading', { level: 2, name: '目標語塊 1／3 講出' })).toBeTruthy();
    const items = within(screen.getByRole('list', { name: '目標語塊' })).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('[lang="en"]')?.textContent)).toEqual(['spend my evenings', 'keep it sharp', 'practice every day']);
    expect(items.map((li) => li.getAttribute('data-level'))).toEqual(['full', 'missed', 'missed']);
    expect(within(items[0] as HTMLElement).getByText('講出')).toBeTruthy();
    expect(screen.getAllByText('這次沒講到，下次再試')).toHaveLength(2);
  });
});

describe('EveningResultPage: Mastered', () => {
  it('(AC-T42-11) (TC-12) shows 49 with +1 and the promoted chunk sentence', async () => {
    mount({ mastered: 49, promoted: true, hits: [hit('dug into', 'full')] });
    expect(await screen.findByText('『dug into』講出來了，升到 Mastered。')).toBeTruthy();
    const panel = screen.getByRole('region', { name: 'Mastered 語塊' });
    expect(within(panel).getByText('49')).toBeTruthy();
    expect(within(panel).getByText('+1')).toBeTruthy();
    expect(panel.querySelector('[data-tick="15"]')?.getAttribute('data-hit')).toBe('true');
    expect(panel.querySelector('[data-tick="60"]')?.getAttribute('data-hit')).toBe('false');
  });

  it('(AC-T42-11) (TC-12) without a promoted card there is no +N and no promoted sentence', async () => {
    mount({ mastered: 49 });
    const panel = await screen.findByRole('region', { name: 'Mastered 語塊' });
    await waitFor(() => {
      expect(within(panel).getByText('49')).toBeTruthy();
    });
    expect(within(panel).queryByText('+1')).toBeNull();
    expect(screen.queryByText(/升到 Mastered/u)).toBeNull();
  });
});

describe('EveningResultPage: M2 milestone', () => {
  it('(AC-T42-12) (TC-13) 15 not seen: shows the first milestone as a status and sends m2_seen [15]', async () => {
    const { saveSettings } = mount({ mastered: 15, seen: [] });
    const milestone = await screen.findByRole('status', { name: 'Mastered 跨過 15 個' });
    expect(within(milestone).getByText('M2 第一個刻度')).toBeTruthy();
    expect(within(milestone).getByText('M2 的目標是第 4 週 15 個。下一個刻度：第 12 週 60 個。')).toBeTruthy();
    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith({ ui: { m2_seen: [15] } });
    });
    expect(saveSettings).toHaveBeenCalledTimes(1);
  });

  it('(AC-T42-12) (TC-13) 15 already in m2_seen: no milestone, nothing sent, tick still gold', async () => {
    const { saveSettings } = mount({ mastered: 15, seen: [15] });
    const panel = await screen.findByRole('region', { name: 'Mastered 語塊' });
    await waitFor(() => {
      expect(within(panel).getByText('15', { selector: '[class*="num"]' })).toBeTruthy();
    });
    expect(screen.queryByRole('status')).toBeNull();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(panel.querySelector('[data-tick="15"]')?.getAttribute('data-hit')).toBe('true');
  });

  it('(AC-T42-12) (TC-13) the 60 milestone says both ticks are passed', async () => {
    mount({ mastered: 60, seen: [15] });
    const milestone = await screen.findByRole('status', { name: 'Mastered 跨過 60 個' });
    expect(within(milestone).getByText('M2 第二個刻度')).toBeTruthy();
    expect(within(milestone).getByText('M2 的目標是第 12 週 60 個，兩個刻度都過了。')).toBeTruthy();
  });

  it('(AC-T42-12) (TC-13) a failed save does not block the page; the milestone stays on screen', async () => {
    const { saveSettings } = mount({ mastered: 15, seen: [], saveFails: true });
    expect(await screen.findByRole('status', { name: 'Mastered 跨過 15 個' })).toBeTruthy();
    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('heading', { level: 1, name: '今天三段都完成了' })).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Mastered 跨過 15 個' })).toBeTruthy();
  });
});

describe('EveningResultPage: three slots and check-in', () => {
  it('(AC-T42-13) (TC-14) all done: title, the step line, the streak, the home link, and no_script completed sent once', async () => {
    const { checkin } = mount();
    expect(await screen.findByRole('heading', { level: 1, name: '今天三段都完成了' })).toBeTruthy();
    expect(screen.getByText('早上 2／2 步、中午 25／25 張、晚上 3／3 步。')).toBeTruthy();
    const slots = within(screen.getByRole('list', { name: '三段完成情形' })).getAllByRole('listitem');
    expect(slots.map((li) => li.getAttribute('data-look'))).toEqual(['done', 'done', 'done']);
    expect(screen.getByText('連續')).toBeTruthy();
    expect(screen.getByRole('link', { name: '回今天' }).getAttribute('href')).toBe('/');
    expect(screen.getByText('語音轉文字：Groq・Whisper Large v3 Turbo')).toBeTruthy();
    expect(checkin).toHaveBeenCalledTimes(1);
    expect(checkin).toHaveBeenCalledWith({ planDate: TODAY, slot: 'evening', step: 'no_script', status: 'completed' });
  });

  it('(AC-T42-13) (TC-14) noon skipped: 今天三段都打開了, the skipped step is named, the noon slot says 有跳過', async () => {
    mount({ events: NOON_SKIPPED });
    expect(await screen.findByRole('heading', { level: 1, name: '今天三段都打開了' })).toBeTruthy();
    expect(screen.getByText('中午跳過了「複習字卡」，連續天數照算。')).toBeTruthy();
    const slots = within(screen.getByRole('list', { name: '三段完成情形' })).getAllByRole('listitem');
    expect(slots.map((li) => li.getAttribute('data-look'))).toEqual(['done', 'skipped', 'done']);
    expect(within(slots[1] as HTMLElement).getByText('有跳過')).toBeTruthy();
    expect(screen.queryByText('今天三段都完成了')).toBeNull();
  });
});

describe('EveningResultPage: presentation', () => {
  it('(AC-T42-15) (TC-16) the milestone is a status region; every animation sits inside prefers-reduced-motion: no-preference', async () => {
    mount({ mastered: 15, seen: [] });
    expect(await screen.findByRole('status', { name: 'Mastered 跨過 15 個' })).toBeTruthy();
    const cssSource = readFileSync('apps/web/src/features/evening/EveningResult.module.css', 'utf8');
    const marker = '@media (prefers-reduced-motion: no-preference)';
    expect(cssSource).toContain(marker);
    const outside = cssSource.slice(0, cssSource.indexOf(marker));
    expect(outside).not.toMatch(/animation|@keyframes|transition/u);
  });

  it('(AC-T42-15) (TC-16) hit state is conveyed by text, not colour alone', async () => {
    mount({ hits: [hit('a b', 'none')] });
    const item = (await screen.findByText('這次沒講到，下次再試')).closest('li');
    expect(item?.getAttribute('data-level')).toBe('missed');
    expect(item?.textContent).toContain('a b');
  });
});
