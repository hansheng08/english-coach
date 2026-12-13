// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOAD_RETRY_LABEL, LoadError, SkelLine, SkelValue } from './LoadState';

afterEach(cleanup);

describe('LoadState', () => {
  it('(AC-T44-8) (TC-12) LoadError is a status line with a bold title, an optional note and a retry button', () => {
    const onRetry = vi.fn();
    render(<LoadError title="連續天數和 Mastered 沒有載入" note="今天的練習照常可以做。" onRetry={onRetry} />);
    const status = screen.getByRole('status');
    expect(status.querySelector('strong')?.textContent).toBe('連續天數和 Mastered 沒有載入');
    expect(status.textContent).toContain('今天的練習照常可以做。');
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(screen.getByRole('button', { name: LOAD_RETRY_LABEL }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('(AC-T44-16) (TC-28) the note can be left out', () => {
    render(<LoadError title="Mastered 沒有載入" note={null} onRetry={() => undefined} />);
    expect(screen.getByRole('status').textContent).toBe(`Mastered 沒有載入${LOAD_RETRY_LABEL}`);
  });

  it('(AC-T44-8) (TC-12) skeletons are hidden from assistive technology and carry no text', () => {
    const { container } = render(
      <>
        <SkelValue />
        <SkelLine />
      </>,
    );
    const parts = Array.from(container.children);
    expect(parts).toHaveLength(2);
    expect(parts.every((p) => p.getAttribute('aria-hidden') === 'true' && p.textContent === '')).toBe(true);
  });
});
