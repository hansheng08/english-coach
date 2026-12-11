// @vitest-environment jsdom
import { ok } from '@english-coach/contracts';
import type { CardStreamEvent } from '@english-coach/contracts';
import { SettingsResponseSchema } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { AddCardPage } from './AddCardPage';
import { controlledStream } from './test/stream';
import type { ControlledStream } from './test/stream';

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      media: query,
      matches: false,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
});

afterEach(cleanup);

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

async function failFirstEvent(event: CardStreamEvent): Promise<void> {
  let stream: ControlledStream | undefined;
  const generateCard = vi.fn<ApiClient['generateCard']>((_input, signal) => {
    stream = controlledStream(signal);
    return stream.iterable;
  });
  const client: Partial<ApiClient> = {
    getSettings: () => Promise.resolve(ok(SettingsResponseSchema.parse({ settings: { cards: { prefetch: false } }, slotStart: {}, paidUsageThisMonthNtd: 0 }))),
    listRecentManualCards: () => Promise.resolve(ok([])),
    generateCard,
  };
  render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/cards/new']}>
        <AddCardPage />
      </MemoryRouter>
    </ApiProvider>,
  );
  await flush();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ramp up' } });
  await flush();
  fireEvent.click(screen.getByRole('button', { name: '產生字卡' }));
  await flush();
  stream?.push(event);
  await flush();
}

describe('AddCardPage: error card names the cause', () => {
  it('(AC-T34-6) (TC-19) first event is unavailable: the card says the provider is unavailable, the no-fallback sentence, the settings link, input kept', async () => {
    await failFirstEvent({ type: 'error', error: { kind: 'unavailable', message: 'x', retryable: true, provider: 'gemini', capability: 'llm' } });
    const text = screen.getByRole('alert').textContent;
    expect(text).toContain('Gemini暫時無法使用。');
    expect(text).toContain('不會自動改用其他或付費供應商。');
    expect(text).not.toContain('發生未預期的錯誤');
    expect(screen.getByRole('link', { name: '到設定改用其他供應商' }).getAttribute('href')).toBe('/settings#providers');
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('ramp up');
  });

  it('(AC-T34-6) (TC-19) first event is rate_limited: the card says busy with the retry seconds and the no-fallback sentence', async () => {
    await failFirstEvent({
      type: 'error',
      error: { kind: 'rate_limited', message: 'x', retryable: true, provider: 'gemini', capability: 'llm', retryAfterSec: 30 },
    });
    const text = screen.getByRole('alert').textContent;
    expect(text).toContain('Gemini暫時太忙（每分鐘次數上限），約 30 秒後可重送。');
    expect(text).toContain('不會自動改用其他或付費供應商。');
    expect(screen.getByRole('link', { name: '到設定改用其他供應商' }).getAttribute('href')).toBe('/settings#providers');
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('ramp up');
  });
});
