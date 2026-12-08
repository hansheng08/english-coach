// @vitest-environment jsdom
import { ok } from '@english-coach/contracts';
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { failedPlan, makeFailure, makePlan, noonReadyFrom, pendingPlan } from './test/builders';
import { renderHome } from './test/render';

// QA 探針 T-026：AC-T26-6「早上兩步、晚上三步用等待點、不可點」（prep.md §1 時段清單欄）。
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = (hhmm: string): void => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`2026-11-29T${hhmm}:00+08:00`));
};

const panel = (title: string): HTMLElement => {
  const section = screen.getByRole('heading', { name: title }).closest('section');
  if (section === null) throw new Error(`no section for ${title}`);
  return section;
};

describe('T-026 QA prep state slot rows', () => {
  it('(QA-T26-1) plan pending: morning rows wait and are not links', async () => {
    at('08:00');
    const plan = makePlan(3);
    await renderHome({ plans: [pendingPlan], noonToday: () => Promise.resolve(ok(noonReadyFrom(plan))) });
    await screen.findByText('今天的素材還在準備');
    const morning = panel('早上 07:30 開始');
    expect(within(morning).queryAllByRole('link')).toHaveLength(0);
    expect(morning.querySelectorAll('[data-state="wait"]')).toHaveLength(2);
  });

  it('(QA-T26-2) plan failed twice: morning and evening rows wait and are not links', async () => {
    at('08:00');
    const failure = makeFailure({ step: 'news', error: { kind: 'news_unavailable', message: 'x', retryable: true }, timeout_sec: null });
    const plan = makePlan(3);
    await renderHome({ plans: [failedPlan(failure), failedPlan(failure)], noonToday: () => Promise.resolve(ok(noonReadyFrom(plan))) });
    await screen.findByText('今天的素材沒備好');
    const morning = panel('早上 07:30 開始');
    const evening = panel('晚上 21:00 開始');
    expect(within(morning).queryAllByRole('link')).toHaveLength(0);
    expect(morning.querySelectorAll('[data-state="wait"]')).toHaveLength(2);
    expect(evening.querySelectorAll('[data-state="wait"]')).toHaveLength(3);
  });
});
