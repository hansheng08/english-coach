// @vitest-environment jsdom
import { err, ok, type AppError, type CheckinRecord, type Result, type SlotStep } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { SlotPanels } from './SlotPanels';
import type { SlotPanelsProps } from './SlotPanels';
import { checkin, completed, opened } from './test/builders';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type SkipFn = NonNullable<SlotPanelsProps['onSkip']>;

const baseProps = {
  start: null,
  settingsError: null,
  onRetrySettings: () => undefined,
  noonRow: 'ready',
  planReady: true,
  noonCount: 25,
} as const satisfies Partial<SlotPanelsProps>;

/** 帶著打卡紀錄的外殼：`onSkip` 成功時把事件加進去，像 HomePage 重讀後的畫面。 */
function Harness({ initial, skip }: { readonly initial: readonly CheckinRecord[]; readonly skip: SkipFn | null }) {
  const [events, setEvents] = useState(initial);
  const onSkip: SkipFn | null =
    skip === null
      ? null
      : async (slot, step) => {
          const r = await skip(slot, step);
          if (r.ok) setEvents((prev) => [...prev, checkin(slot, step, 'skipped')]);
          return r;
        };
  return (
    <MemoryRouter>
      <SlotPanels {...baseProps} events={events} onSkip={onSkip} />
    </MemoryRouter>
  );
}

const panel = (title: string): HTMLElement => {
  const section = screen.getByRole('heading', { name: title }).closest('section');
  if (section === null) throw new Error(`no section for ${title}`);
  return section;
};

const ok$ = (): Promise<Result<null, AppError>> => Promise.resolve(ok(null));

describe('SlotPanels skip button', () => {
  it('(AC-T47-7) (TC-11) skipping the first morning step marks it 已跳過 with the note and the next row becomes 下一步', async () => {
    const skip = vi.fn<SkipFn>(ok$);
    render(<Harness initial={[opened('morning')]} skip={skip} />);
    const morning = panel('早上');
    fireEvent.click(within(morning).getByRole('button', { name: /跳過.*讀新聞並跟唸 5 句/u }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(skip).toHaveBeenCalledWith('morning', 'reading' satisfies SlotStep);
    const rows = within(morning).getAllByRole('listitem');
    expect(within(rows[0] as HTMLElement).getByText('已跳過')).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByText(/已跳過，不算完成/u).textContent).toContain('三段都在時段內進入過第一步，streak 就不中斷');
    expect(within(rows[1] as HTMLElement).getByText('下一步')).toBeTruthy();
    expect(within(rows[0] as HTMLElement).queryByRole('button', { name: /跳過/u })).toBeNull();
    expect(document.activeElement?.textContent).toBe('讀新聞並跟唸 5 句');
  });

  it('(AC-T47-7) (TC-12) no skip button on done rows, skipped rows, waiting rows, or without client.checkin', () => {
    const events = [completed('morning', 'reading'), checkin('evening', 'first_answer', 'skipped')];
    const { unmount } = render(<Harness initial={events} skip={ok$} />);
    expect(within(panel('早上')).queryByRole('button', { name: /跳過.*讀新聞/u })).toBeNull();
    expect(within(panel('晚上')).queryByRole('button', { name: /跳過.*錄音回答/u })).toBeNull();
    expect(within(panel('晚上')).getAllByRole('button', { name: /^跳過/u })).toHaveLength(2);
    unmount();
    render(
      <MemoryRouter>
        <SlotPanels {...baseProps} events={[]} planReady={false} onSkip={ok$} />
      </MemoryRouter>,
    );
    expect(screen.queryAllByRole('button', { name: /^跳過/u }).map((b) => b.getAttribute('aria-label'))).toEqual(['跳過：複習 25 張字卡']);
    cleanup();
    render(<Harness initial={[]} skip={null} />);
    expect(screen.queryAllByRole('button', { name: /^跳過/u })).toHaveLength(0);
  });

  it('(AC-T47-8) (TC-13) busy shows 跳過中 with aria-busy and aria-disabled and cannot be pressed twice; a db_failed returns the button and the row stays 下一步', async () => {
    let finish: (r: Result<null, AppError>) => void = () => undefined;
    const skip = vi.fn<SkipFn>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<Harness initial={[opened('morning')]} skip={skip} />);
    const morning = panel('早上');
    const first = within(morning).getAllByRole('listitem')[0] as HTMLElement;
    fireEvent.click(within(first).getByRole('button', { name: /^跳過/u }));
    const busy = within(first).getByRole('button', { name: '跳過中' });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(busy);
    expect(skip).toHaveBeenCalledTimes(1);
    expect(within(first).getByText('下一步')).toBeTruthy();
    expect(within(first).queryByText('已跳過')).toBeNull();
    expect(within(first).getByRole('link')).toBeTruthy();
    await act(async () => {
      finish(err({ kind: 'db_failed', message: 'x' }));
      await Promise.resolve();
    });
    expect(within(first).getByRole('status').textContent).toBe('這步還沒跳過，請再按一次「跳過」。');
    expect(within(first).getByText('下一步')).toBeTruthy();
    expect(within(first).getByRole('button', { name: /^跳過：/u })).toBeTruthy();
    expect(skip).toHaveBeenCalledWith('morning', 'reading');
    expect(skip).not.toHaveBeenCalledWith(expect.anything(), 'slot');
  });

  it('(AC-T47-8) (TC-17) offline, validation and unauthenticated produce the approved sentences (nothing for unauthenticated)', async () => {
    const cases: readonly (readonly [AppError, boolean, string | null])[] = [
      [{ kind: 'internal', message: 'x' }, false, '沒有連上網路，這步還沒跳過。'],
      [{ kind: 'validation', message: 'x', issues: [] }, true, '這步還沒跳過，請再按一次「跳過」。'],
      [{ kind: 'unauthenticated', message: 'x' }, true, null],
    ];
    for (const [error, online, line] of cases) {
      vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(online);
      const skip = vi.fn<SkipFn>(() => Promise.resolve(err(error)));
      const { unmount } = render(<Harness initial={[opened('morning')]} skip={skip} />);
      const first = within(panel('早上')).getAllByRole('listitem')[0] as HTMLElement;
      fireEvent.click(within(first).getByRole('button', { name: /^跳過/u }));
      await act(async () => {
        await Promise.resolve();
      });
      if (line === null) expect(within(first).queryByRole('status')).toBeNull();
      else expect(within(first).getByRole('status').textContent).toBe(line);
      unmount();
    }
  });
});
