import { err, ok } from '@english-coach/contracts';
import type { AppError, Card, CardId, CheckinEvent, CheckinRecord, DailyPlan, NoonToday, Result, SettingsResponse } from '@english-coach/contracts';
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { ApiProvider } from '../../../api';
import type { ApiClient } from '../../../api';
import { makeTestApiRuntime } from '../../../api/test/fakes';
import { HomePage } from '../HomePage';
import { makeCard, makePlan, noonReadyFrom, settingsOk } from './builders';
import type { ReadyPlan } from './builders';

export type Setup = {
  /** 每次 `planToday` 依序回的答案；用完後一直回最後一個。 */
  readonly plans?: readonly (DailyPlan | Result<DailyPlan, AppError>)[];
  /** 要精確控制每次回答的時機時用（例如先擋住再放行）；有給就不看 `plans`。 */
  readonly planToday?: () => Promise<Result<DailyPlan, AppError>>;
  readonly noonToday?: ApiClient['noonToday'];
  readonly settings?: Result<SettingsResponse, AppError>;
  readonly events?: readonly CheckinRecord[];
  readonly cards?: readonly Card[];
  readonly reviewed?: readonly CardId[];
};

const isResult = (v: DailyPlan | Result<DailyPlan, AppError>): v is Result<DailyPlan, AppError> => 'ok' in v;

/** 前 `newCount` 張是 `collected`（新卡）。 */
export function cardsFor(plan: ReadyPlan, newCount: number): readonly Card[] {
  return plan.cardIds.map((_, i) => makeCard(i + 1, i < newCount ? 'collected' : 'learning'));
}

export function makeHomeClient(s: Setup) {
  const plans = s.plans ?? [makePlan()];
  let n = 0;
  const planToday = vi.fn(
    s.planToday ??
      (() => {
        const next = plans[Math.min(n, plans.length - 1)] ?? makePlan();
        n += 1;
        return Promise.resolve(isResult(next) ? next : ok<DailyPlan>(next));
      }),
  );
  const first = plans[0];
  const fallbackPlan = first !== undefined && !isResult(first) && first.status === 'ready' ? first : makePlan();
  const noonToday = vi.fn<ApiClient['noonToday']>(s.noonToday ?? (() => Promise.resolve(ok<NoonToday>(noonReadyFrom(fallbackPlan)))));
  const checkin = vi.fn<(e: CheckinEvent) => Promise<Result<null, AppError>>>(() => Promise.resolve(ok(null)));
  const getSettings = vi.fn(() => Promise.resolve(s.settings ?? settingsOk()));
  const listCheckins = vi.fn(() => Promise.resolve(ok<readonly CheckinRecord[]>(s.events ?? [])));
  const client: Partial<ApiClient> = {
    planToday,
    noonToday,
    checkin,
    getSettings,
    listCheckins,
    listCards: () => Promise.resolve(ok(s.cards ?? cardsFor(fallbackPlan, 10))),
    listReviewedCardIds: () => Promise.resolve(ok(s.reviewed ?? [])),
  };
  return { client, planToday, noonToday, checkin, getSettings, listCheckins };
}

export async function renderHome(s: Setup) {
  const parts = makeHomeClient(s);
  const runtime = makeTestApiRuntime({ client: parts.client });
  render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter initialEntries={['/']}>
        <HomePage />
      </MemoryRouter>
    </ApiProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return parts;
}

export const failedResult = (message: string): Result<DailyPlan, AppError> => err({ kind: 'internal', message });
