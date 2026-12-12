// @vitest-environment jsdom
import { err, NtdSchema, ok, SettingsSchema, SlotStartSchema, type AppError, type SettingsResponse, type SlotStart } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiClient } from '../../api/test/fakes';
import { SettingsPage } from './SettingsPage';

afterEach(cleanup);

const response = (slotStart: Partial<SlotStart> = {}): SettingsResponse => ({
  settings: SettingsSchema.parse({}),
  slotStart: { ...SlotStartSchema.parse({}), ...slotStart },
  paidUsageThisMonthNtd: NtdSchema.parse(0),
});

function renderPage(over: Partial<ApiClient>) {
  render(
    <ApiProvider runtime={{ client: makeTestApiClient(over), preview: null }}>
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage />
      </MemoryRouter>
    </ApiProvider>,
  );
}

const sel = (name: string) => screen.getByLabelText<HTMLSelectElement>(name);
const save = () => screen.getByRole('button', { name: '儲存時段開始時間' });

describe('SlotStartSection', () => {
  it('(AC-T47-3) (TC-6) three hour+minute groups, the hints, and the h2 / table of contents order', async () => {
    renderPage({ getSettings: () => Promise.resolve(ok(response())) });
    await waitFor(() => sel('早上 時'));
    expect([sel('早上 時').value, sel('早上 分').value, sel('中午 時').value, sel('中午 分').value, sel('晚上 時').value, sel('晚上 分').value]).toEqual([
      '07', '30', '12', '30', '21', '00',
    ]);
    expect([...sel('中午 分').options].map((o) => o.value)).toHaveLength(12);
    expect(screen.getByText('早上時段從 00:00 起算')).toBeTruthy();
    expect(screen.getByText('中午至少比早上晚 30 分')).toBeTruthy();
    expect(screen.getByText('晚上至少比中午晚 20 分')).toBeTruthy();
    expect(screen.getByText('晚上最晚 23:25')).toBeTruthy();
    expect(screen.getByText(/今天已記錄的「進入」不重新判定/u)).toBeTruthy();
    const h2 = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(h2).toEqual(['外觀', '時段開始時間', '複習間隔', '模型與供應商', '付費', '履歷', '帳號']);
    const toc = screen.getByRole('navigation', { name: '設定目錄' });
    expect([...toc.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['外觀', '時段開始時間', '複習間隔', '模型與供應商', '付費', '履歷', '帳號']);
  });

  it('(AC-T47-3) (TC-6) without settings there is no slot section', async () => {
    renderPage({ getSettings: () => Promise.resolve(err({ kind: 'internal', message: 'down' })) });
    await screen.findByRole('alert');
    expect(screen.queryByRole('heading', { name: '時段開始時間' })).toBeNull();
  });

  it('(AC-T47-4) (TC-7) 11:45 / 12:00 / 23:30 is not sent; noon and evening are marked, summarized, and noon gets focus', async () => {
    const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(ok(response())));
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings });
    await waitFor(() => sel('早上 時'));
    fireEvent.change(sel('早上 時'), { target: { value: '11' } });
    fireEvent.change(sel('早上 分'), { target: { value: '45' } });
    fireEvent.change(sel('中午 時'), { target: { value: '12' } });
    fireEvent.change(sel('中午 分'), { target: { value: '00' } });
    fireEvent.change(sel('晚上 時'), { target: { value: '23' } });
    fireEvent.change(sel('晚上 分'), { target: { value: '30' } });
    fireEvent.click(save());
    expect(saveSettings).not.toHaveBeenCalled();
    expect(sel('早上 時').getAttribute('aria-invalid')).toBeNull();
    expect(sel('中午 時').getAttribute('aria-invalid')).toBe('true');
    expect(sel('晚上 時').getAttribute('aria-invalid')).toBe('true');
    expect(sel('中午 時').getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText('中午至少要比早上晚 30 分。早上是 11:45，中午最早 12:15。')).toBeTruthy();
    const summary = screen.getByText('有 2 個欄位不符合規則，改好才能儲存。');
    expect(summary.getAttribute('role')).toBe('alert');
    expect(document.activeElement).toBe(sel('中午 時'));
  });

  it('(AC-T47-5) (TC-8) a valid change sends the whole slot_start, shows 儲存中…, then ✓ 已儲存 and the response replaces the fields', async () => {
    let release: (r: Awaited<ReturnType<ApiClient['saveSettings']>>) => void = () => undefined;
    const saveSettings = vi.fn<ApiClient['saveSettings']>(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings });
    await waitFor(() => sel('中午 時'));
    fireEvent.change(sel('中午 時'), { target: { value: '13' } });
    fireEvent.change(sel('中午 分'), { target: { value: '00' } });
    fireEvent.click(save());
    expect(saveSettings).toHaveBeenCalledWith({ slot_start: { morning: '07:30', noon: '13:00', evening: '21:00' } });
    const busy = screen.getByRole('button', { name: '儲存中…' });
    expect(busy.hasAttribute('disabled')).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      release(ok(response({ noon: '13:05' })));
      await Promise.resolve();
    });
    expect(await screen.findByText('✓ 已儲存')).toBeTruthy();
    expect(sel('中午 分').value).toBe('05');
  });

  it('(AC-T47-5) (TC-9) a server validation issue marks the evening field; 還原預設 only refills the fields', async () => {
    const error: AppError = { kind: 'validation', message: 'bad', issues: [{ path: 'slot_start.evening', message: 'x' }] };
    const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(err(error)));
    renderPage({ getSettings: () => Promise.resolve(ok(response({ noon: '13:00' }))), saveSettings });
    await waitFor(() => sel('晚上 時'));
    fireEvent.click(save());
    await waitFor(() => {
      expect(sel('晚上 時').getAttribute('aria-invalid')).toBe('true');
    });
    expect(saveSettings).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '還原預設時段開始時間' }));
    expect([sel('中午 時').value, sel('中午 分').value]).toEqual(['12', '30']);
    expect(saveSettings).toHaveBeenCalledTimes(1);
  });
});
