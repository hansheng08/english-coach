// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import '../../test/setup';
import { AccountMenu } from './AccountMenu';

// QA probe for T-020 AC-T20-12 (TC-19): the account menu is an entry to the settings page (settings.md §1).
describe('QA T-020 account menu entry', () => {
  it('(AC-T20-12) (TC-19) the opened menu has a 設定 link to /settings and following it shows that route', () => {
    render(
      createElement(
        MemoryRouter,
        { initialEntries: ['/'] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/', element: createElement(AccountMenu) }),
          createElement(Route, { path: '/settings', element: createElement('p', null, 'settings route') }),
        ),
      ),
    );
    expect(screen.queryByRole('link', { name: '設定' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '帳號與外觀' }));
    const link = screen.getByRole('link', { name: '設定' });
    expect(link.getAttribute('href')).toBe('/settings');
    fireEvent.click(link);
    expect(screen.getByText('settings route')).toBeTruthy();
    cleanup();
  });
});
