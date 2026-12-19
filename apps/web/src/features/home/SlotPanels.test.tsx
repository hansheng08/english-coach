// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { SlotPanels } from './SlotPanels';
import type { SlotPanelsProps } from './SlotPanels';

afterEach(cleanup);

const base: SlotPanelsProps = {
  start: null,
  settingsError: null,
  onRetrySettings: () => undefined,
  events: [],
  noonRow: 'ready',
  planReady: true,
  noonCount: 25,
};

function renderPanels(p: Partial<SlotPanelsProps>) {
  render(
    <MemoryRouter>
      <SlotPanels {...base} {...p} />
    </MemoryRouter>,
  );
}

describe('SlotPanels: "隨時可用" panel', () => {
  it('(AC-T34-10) (TC-12) has a "新增字卡" link to /cards/new and the title note "不算步驟，不影響打勾與連續"', () => {
    renderPanels({});
    const panel = screen.getByRole('region', { name: '隨時可用' });
    expect(within(panel).getByRole('link', { name: /新增字卡/u }).getAttribute('href')).toBe('/cards/new');
    expect(within(panel).getByText('不算步驟，不影響打勾與連續')).toBeTruthy();
  });

  it('(AC-T34-10) (TC-12) the entry stays enabled when the plan failed or the noon list is missing', () => {
    renderPanels({ planReady: false, noonRow: 'missing', noonCount: null });
    const link = within(screen.getByRole('region', { name: '隨時可用' })).getByRole('link', { name: /新增字卡/u });
    expect(link.getAttribute('aria-disabled')).toBeNull();
    expect(link.getAttribute('href')).toBe('/cards/new');
  });

  it('(AC-T43-10) (TC-11) a failed first answer puts the 待重送 tag beside the failing evening step, and the step still links to /evening', () => {
    renderPanels({ eveningRetryStep: 0 });
    const evening = screen.getByRole('region', { name: /^晚上/u });
    expect(within(evening).getAllByText('待重送')).toHaveLength(1);
    const first = within(evening).getAllByRole('link')[0];
    expect(first?.textContent).toContain('待重送');
    expect(first?.getAttribute('href')).toBe('/evening');
    // 另外兩個時段沒有標籤。
    expect(within(screen.getByRole('region', { name: /^早上/u })).queryByText('待重送')).toBeNull();
    expect(within(screen.getByRole('region', { name: /^中午/u })).queryByText('待重送')).toBeNull();
  });

  it('(AC-T43-10) (TC-11) a failed diagnosis tags the second step; no failure or a plan that is not ready shows no tag', () => {
    renderPanels({ eveningRetryStep: 1, diagnosisTo: '/evening' });
    const evening = screen.getByRole('region', { name: /^晚上/u });
    expect(within(evening).getAllByRole('link')[1]?.textContent).toContain('待重送');
    expect(within(evening).getAllByRole('link')[0]?.textContent).not.toContain('待重送');
    cleanup();
    renderPanels({ eveningRetryStep: null });
    expect(screen.queryByText('待重送')).toBeNull();
    cleanup();
    renderPanels({ eveningRetryStep: 0, planReady: false });
    expect(screen.queryByText('待重送')).toBeNull();
  });

  it('(AC-T34-10) (TC-12) the panel is not a step: it adds no state label and does not change the three slot panels', () => {
    renderPanels({});
    const panel = screen.getByRole('region', { name: '隨時可用' });
    expect(within(panel).queryByText(/完成|下一步|未做/u)).toBeNull();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(4);
  });
});
