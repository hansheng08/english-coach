// @vitest-environment jsdom
import { SettingsSchema, SlotStartSchema, NtdSchema, err, ok, type AppError, type SettingsResponse } from '@english-coach/contracts';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiClient } from '../../api/test/fakes';
import { SettingsPage } from './SettingsPage';

const response = (settings: unknown = {}, usage = 42): SettingsResponse => ({
  settings: SettingsSchema.parse(settings),
  slotStart: SlotStartSchema.parse({}),
  paidUsageThisMonthNtd: NtdSchema.parse(usage),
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

const field = (name: RegExp) => screen.getByLabelText<HTMLInputElement>(name);

describe('SettingsPage', () => {
  it('(AC-T20-8) (TC-12) an out-of-order interval is marked on the field, summarized in an alert, focused, and nothing is sent', async () => {
    const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(ok(response())));
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings });
    const second = await waitFor(() => field(/第 2 階/u));
    fireEvent.change(second, { target: { value: '2' } });
    fireEvent.click(screen.getAllByRole('button', { name: '儲存' })[0] as HTMLElement);
    expect(second.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('要比第 1 階（3 天）長。')).toBeTruthy();
    expect(screen.getByText('有 1 個欄位不符合規則，改好才能儲存。').getAttribute('role')).toBe('alert');
    expect(document.activeElement).toBe(second);
    expect(second.getAttribute('aria-describedby')).toBeTruthy();
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('(AC-T20-8) (TC-12) 還原預設 fills 3/7/14/14/1 from the schema without saving', async () => {
    const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(ok(response())));
    renderPage({ getSettings: () => Promise.resolve(ok(response({ srs: { step_days: [2, 5, 9], after_last_days: 10, forgot_days: 1 } }))), saveSettings });
    const first = await waitFor(() => field(/第 1 階/u));
    expect(first.value).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: '還原預設' }));
    expect([/第 1 階（/u, /第 2 階（/u, /第 3 階（/u, /第 3 階之後/u, /忘記後/u].map((n) => field(n).value)).toEqual(['3', '7', '14', '14', '1']);
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('(AC-T20-8) (TC-13) a server validation issue marks the matching field', async () => {
    const error: AppError = { kind: 'validation', message: 'bad', issues: [{ path: 'srs.step_days.2', message: 'x' }] };
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings: () => Promise.resolve(err(error)) });
    await waitFor(() => field(/第 3 階（/u));
    fireEvent.click(screen.getAllByRole('button', { name: '儲存' })[0] as HTMLElement);
    await waitFor(() => {
      expect(field(/第 3 階（/u).getAttribute('aria-invalid')).toBe('true');
    });
  });

  it('(AC-T20-9) (TC-14) choosing a model saves it; a failure keeps the old choice and shows the reason', async () => {
    const saveSettings = vi
      .fn<ApiClient['saveSettings']>()
      .mockResolvedValueOnce(ok(response({ llm: { model: 'gemini-3.8-flash' } })))
      .mockResolvedValueOnce(err({ kind: 'internal', message: 'down' }));
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings });
    const select = await waitFor(() => screen.getByLabelText<HTMLSelectElement>('AI 模型'));
    fireEvent.change(select, { target: { value: 'gemini-3.8-flash' } });
    expect(await screen.findByText('✓ 已儲存')).toBeTruthy();
    expect(select.value).toBe('gemini-3.8-flash');
    fireEvent.change(select, { target: { value: 'gemini-3.1-flash-lite' } });
    expect(await screen.findByText(/沒有存成功/u)).toBeTruthy();
    expect(select.value).toBe('gemini-3.8-flash');
  });

  it('(AC-T20-9) (TC-15) the voice list follows the provider and scoring off sends only that patch', async () => {
    const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(ok(response())));
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings });
    const voice = await waitFor(() => screen.getByLabelText<HTMLSelectElement>('聲音'));
    // v1.33（ADR-024）：預設朗讀是 Gemini，下拉列 30 個 Gemini 語音，Kore 是目前選項。
    expect(voice.options).toHaveLength(30);
    expect(voice.value).toBe('gemini:Kore');
    fireEvent.click(screen.getByLabelText('評發音分數'));
    expect(saveSettings).toHaveBeenCalledWith({ pronunciation: { scoring: false } });
    fireEvent.change(screen.getByLabelText('朗讀'), { target: { value: 'azure-speech' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ tts: { provider: 'azure-speech', voice: 'azure:en-US-AvaNeural' } });
  });

  it('(AC-T72-2) (TC-3) the auto-shadow switch is off by default, sends ui.shadow_auto_listen, and shows the saved value', async () => {
    const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(ok(response({ ui: { shadow_auto_listen: true } }))));
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings });
    const sw = await waitFor(() => field(/語音播完後自動開始跟唸/u));
    expect(sw.checked).toBe(false);
    fireEvent.click(sw);
    expect(saveSettings).toHaveBeenCalledWith({ ui: { shadow_auto_listen: true } });
    expect(await screen.findByText('✓ 已儲存')).toBeTruthy();
  });

  it('(AC-T20-10) (TC-16) paid options are disabled until consent; turning the switch on only prefills 300; usage is shown', async () => {
    const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(ok(response())));
    renderPage({ getSettings: () => Promise.resolve(ok(response({}, 42))), saveSettings });
    const llm = await waitFor(() => screen.getByLabelText<HTMLSelectElement>('AI 供應商'));
    expect([...llm.options].find((o) => o.value === 'gemini-paid')?.disabled).toBe(true);
    expect(screen.getAllByText('先在下方「付費」開啟同意並設定每月上限').length).toBeGreaterThan(0);
    expect(field(/每月上限/u).disabled).toBe(true);
    expect(screen.getByText('NT$42（估算，實際費用以供應商帳單為準）')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('允許使用付費供應商'));
    expect(field(/每月上限/u).value).toBe('300');
    expect(saveSettings).not.toHaveBeenCalled();
    fireEvent.change(field(/每月上限/u), { target: { value: '1001' } });
    fireEvent.click(screen.getAllByRole('button', { name: '儲存' }).at(-1) as HTMLElement);
    expect(await screen.findByText(/0～1000 的整數/u)).toBeTruthy();
    expect(saveSettings).not.toHaveBeenCalled();
    fireEvent.change(field(/每月上限/u), { target: { value: '0' } });
    fireEvent.click(screen.getAllByRole('button', { name: '儲存' }).at(-1) as HTMLElement);
    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith({ paid: { consent: true, monthly_cap_ntd: 0 } });
    });
  });

  it('(AC-T20-10) (TC-16) withdrawing consent sends the free defaults for groups that were paid', async () => {
    const paid = response({ llm: { provider: 'gemini-paid' }, paid_consent_at: '2026-11-01T00:00:00Z', monthly_paid_cap_ntd: 300 });
    const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(ok(response())));
    renderPage({ getSettings: () => Promise.resolve(ok(paid)), saveSettings });
    fireEvent.click(await screen.findByLabelText('允許使用付費供應商'));
    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith({ llm: { provider: 'gemini' }, paid: { consent: false } });
    });
  });

  it('(AC-T20-11) (TC-18) while saving the button reads 儲存中…, is disabled and aria-busy; the flag clears after 3 seconds', async () => {
    let release: (r: ReturnType<typeof ok<SettingsResponse>>) => void = () => undefined;
    const pending = new Promise<ReturnType<typeof ok<SettingsResponse>>>((resolve) => {
      release = resolve;
    });
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings: () => pending });
    await waitFor(() => field(/第 1 階（/u));
    fireEvent.click(screen.getAllByRole('button', { name: '儲存' })[0] as HTMLElement);
    const busy = await screen.findByRole('button', { name: '儲存中…' });
    expect(busy.hasAttribute('disabled')).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    vi.useFakeTimers();
    try {
      await act(async () => {
        release(ok(response()));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText('✓ 已儲存')).toBeTruthy();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3100);
      });
      expect(screen.queryByText('✓ 已儲存')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('(AC-T20-12) the sections appear in the specified order, and the page has a table of contents', async () => {
    renderPage({ getSettings: () => Promise.resolve(ok(response())) });
    await waitFor(() => field(/第 1 階（/u));
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['外觀', '時段開始時間', '複習間隔', '模型與供應商', '付費', '履歷', '帳號']);
    expect(screen.getByRole('navigation', { name: '設定目錄' })).toBeTruthy();
    expect(screen.queryByText('新聞輪替')).toBeNull();
  });
});
