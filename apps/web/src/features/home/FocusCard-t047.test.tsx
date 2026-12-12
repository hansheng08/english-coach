// @vitest-environment jsdom
import type { CheckinRecord, Slot } from '@english-coach/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import '../../../test/setup';
import { FocusCard } from './FocusCard';
import { checkin, makePlan, opened } from './test/builders';

afterEach(cleanup);

function renderCard(slot: Slot, events: readonly CheckinRecord[]) {
  render(
    <MemoryRouter>
      <FocusCard
        slot={slot}
        start={null}
        events={events}
        capNtd={null}
        prep={null}
        plan={makePlan(12)}
        frozen={null}
        noonCard={null}
        stats={{ collected: null, answered: null }}
        onRetryPlan={() => undefined}
        onRetryNoon={() => undefined}
      />
    </MemoryRouter>,
  );
}

describe('FocusCard after a skipped first step', () => {
  it('(AC-T47-10) (TC-16) morning: step 1 skipped, step 2 not done → the card moves to step 2, not back to step 1', () => {
    renderCard('morning', [opened('morning'), checkin('morning', 'reading', 'skipped')]);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('第 2 步：跟讀闖關 5 句');
    expect(screen.queryByText(/第 1 步/u)).toBeNull();
  });

  it('(AC-T47-10) (TC-16) evening: step 1 skipped → the card shows the next undone step, not step 1', () => {
    renderCard('evening', [opened('evening'), checkin('evening', 'first_answer', 'skipped')]);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('第 2 步：看診斷、勾選升級語塊');
    expect(screen.queryByText('第 1 步：錄音回答')).toBeNull();
  });
});
