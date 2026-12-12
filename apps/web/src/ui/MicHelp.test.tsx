// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../test/setup';
import { MicHelp } from './MicHelp';

const NOTE = '不開麥克風也能完成早上：每唸完一遍，按「手動 +1」。';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function stubMatchMedia(desktopFirst: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: desktopFirst && query.includes('min-width: 900px'),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

const openHelp = () => {
  fireEvent.click(screen.getByRole('button', { name: '怎麼開麥克風' }));
  return screen.getByRole('dialog', { name: '怎麼開麥克風' });
};

describe('T-028c 共用說明 MicHelp', () => {
  it('(AC-T28-21) (TC-3) 只有按「怎麼開麥克風」才打開；標題、說明、兩組步驟、情境一句、「知道了」都照 errors.md §4', () => {
    render(<MicHelp note={NOTE} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    const dialog = openHelp();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe(within(dialog).getByRole('heading', { name: '怎麼開麥克風' }).id);
    expect(within(dialog).getByText('這個網站的麥克風權限被關掉了。照下面的步驟改成「允許」，回到這一頁再按一次就可以。')).toBeTruthy();
    const lists = within(dialog).getAllByRole('list');
    expect(lists.map((l) => l.tagName)).toEqual(['OL', 'OL']);
    expect(within(lists[0] as HTMLElement).getAllByRole('listitem')).toHaveLength(4);
    expect(within(lists[1] as HTMLElement).getAllByRole('listitem')).toHaveLength(3);
    expect(within(dialog).getByText('點 Chrome 右上角的 ⋮，選「設定」→「網站設定」→「麥克風」。')).toBeTruthy();
    expect(within(dialog).getByText('重新整理這一頁，再按一次。')).toBeTruthy();
    expect(within(dialog).getByText(NOTE)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '知道了' })).toBeTruthy();
    expect(dialog.textContent).not.toContain('NotAllowedError');
  });

  it('(AC-T28-21) (TC-3) 觸控先列 Android、≥900px 滑鼠先列電腦；兩段都顯示', () => {
    stubMatchMedia(false);
    const touch = render(<MicHelp note={NOTE} />);
    const touchTitles = within(openHelp()).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(touchTitles).toEqual(['Android 手機（Chrome）', '電腦（Chrome 或 Edge）']);
    touch.unmount();

    stubMatchMedia(true);
    render(<MicHelp note={NOTE} />);
    const mouseTitles = within(openHelp()).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(mouseTitles).toEqual(['電腦（Chrome 或 Edge）', 'Android 手機（Chrome）']);
  });

  it('(AC-T28-21) (TC-3) 打開時焦點到標題；Esc 與「知道了」都關閉，焦點回到「怎麼開麥克風」', async () => {
    render(<MicHelp note={NOTE} />);
    const trigger = screen.getByRole('button', { name: '怎麼開麥克風' });
    const dialog = openHelp();
    expect(document.activeElement).toBe(within(dialog).getByRole('heading', { name: '怎麼開麥克風' }));
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
      await Promise.resolve();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    openHelp();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '知道了' }));
      await Promise.resolve();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
