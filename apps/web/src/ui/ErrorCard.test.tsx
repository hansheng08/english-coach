// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorCard } from './ErrorCard';

afterEach(cleanup);

describe('ErrorCard', () => {
  it('(AC-T34-6) (TC-8) shows the title, a role=alert reason and a link as the primary action', () => {
    render(
      <MemoryRouter>
        <ErrorCard title="沒有產生字卡" reason="原因一句話" primary={{ label: '到設定改用其他供應商', to: '/settings#providers' }} secondary={{ label: '回今天', to: '/' }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: '沒有產生字卡' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('原因一句話');
    expect(screen.getByRole('link', { name: '到設定改用其他供應商' }).getAttribute('href')).toBe('/settings#providers');
    expect(screen.getByRole('link', { name: '回今天' }).getAttribute('href')).toBe('/');
  });

  it('(AC-T34-6) (TC-8) a click action renders a button and calls onClick; the note is optional', () => {
    const onClick = vi.fn();
    render(
      <MemoryRouter>
        <ErrorCard title="t" reason="r" primary={{ label: '重試', onClick }} note="按了只會重送" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByText('按了只會重送')).toBeTruthy();
  });
});
