// @vitest-environment jsdom
// QA 探針（T-062）：三張卡、簡化版一句與 useNoonList 的 enabled（AC-T62-5、7、2）。
import { ok } from '@english-coach/contracts';
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { NoonListCard } from './NoonListCard';
import { SimplifiedNote } from './SimplifiedNote';
import { useNoonList } from './useNoonList';
import { failure, noonReady, planReady } from './test/helpers';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('T-062 QA: cards and note', () => {
  it('(QA-T62-35) (AC-T62-5) retrying: the only button is 重試中…, disabled and aria-busy; clicking it never calls onRetry; there is no alert', () => {
    const onRetry = vi.fn();
    render(<NoonListCard state={{ kind: 'retrying' }} eyebrow="中午 · 12:30" onRetry={onRetry} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    const b = buttons[0];
    expect(b?.textContent).toBe('重試中…');
    expect(b?.hasAttribute('disabled')).toBe(true);
    expect(b?.getAttribute('aria-busy')).toBe('true');
    if (b !== undefined) fireEvent.click(b);
    expect(onRetry).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('正在重算中午的字卡名單，好了會自動開始。最多等 170 秒；逾時會再顯示原因和『重試』。');
    expect(screen.getByRole('heading', { name: '中午的字卡還在準備' })).toBeTruthy();
  });

  it('(QA-T62-36) (AC-T62-5) failed with a db_failed reason: alert says 伺服器暫時存不了資料。; the retry button is enabled and not busy; a null eyebrow renders nothing extra', () => {
    const { container } = render(
      <NoonListCard
        state={{ kind: 'failed', failure: failure({ step: 'save', error: { kind: 'db_failed', message: 'x', retryable: true } }) }}
        eyebrow={null}
        onRetry={() => undefined}
      />,
    );
    expect(screen.getByRole('alert').textContent).toBe('伺服器暫時存不了資料。');
    const b = screen.getByRole('button', { name: '重試' });
    expect(b.hasAttribute('disabled')).toBe(false);
    expect(b.getAttribute('aria-busy')).toBeNull();
    expect(container.textContent).not.toMatch(/·/u);
  });

  it('(QA-T62-37) (AC-T62-7) SimplifiedNote renders nothing for null and undefined, and one status line with no button otherwise', () => {
    const a = render(<SimplifiedNote reason={null} />);
    expect(a.container.childNodes).toHaveLength(0);
    cleanup();
    const b = render(<SimplifiedNote reason={undefined} />);
    expect(b.container.childNodes).toHaveLength(0);
    cleanup();
    const c = render(<SimplifiedNote reason="unknown" />);
    expect(screen.getByRole('status').textContent).toBe('今天題目是簡化版：改用基本題型。');
    expect(c.container.querySelectorAll('button')).toHaveLength(0);
  });

  it('(QA-T62-38) (AC-T62-2) useNoonList(false) sends no request and stays checking; turning it on starts the flow', async () => {
    const planToday = vi.fn(() => Promise.resolve(ok(planReady('usage_read_failed'))));
    const noonToday = vi.fn(() => Promise.resolve(ok(noonReady())));
    const runtime = makeTestApiRuntime({ client: { planToday, noonToday } });
    const wrapper = ({ children }: { readonly children: ReactNode }) => <ApiProvider runtime={runtime}>{children}</ApiProvider>;
    const { result, rerender } = renderHook(({ on }: { on: boolean }) => useNoonList(on), { wrapper, initialProps: { on: false } });
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.state).toEqual({ kind: 'checking' });
    result.current.retry();
    expect(planToday).not.toHaveBeenCalled();
    expect(noonToday).not.toHaveBeenCalled();
    rerender({ on: true });
    await vi.waitFor(() => {
      expect(result.current.state.kind).toBe('frozen');
    });
    expect(planToday).toHaveBeenCalledTimes(1);
    expect(noonToday).not.toHaveBeenCalled();
  });
});
