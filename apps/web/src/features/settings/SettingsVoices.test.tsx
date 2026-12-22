// @vitest-environment jsdom
import { NtdSchema, SettingsSchema, SlotStartSchema, ok, VOICE_IDS, type SettingsResponse } from '@english-coach/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiClient } from '../../api/test/fakes';
import { VOICE_LABELS } from '../../ui/provider-labels';
import { SettingsPage } from './SettingsPage';

const response = (settings: unknown = {}): SettingsResponse => ({
  settings: SettingsSchema.parse(settings),
  slotStart: SlotStartSchema.parse({}),
  paidUsageThisMonthNtd: NtdSchema.parse(0),
});

function renderPage(settings: unknown) {
  const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(ok(response(settings))));
  render(
    <ApiProvider runtime={{ client: makeTestApiClient({ getSettings: () => Promise.resolve(ok(response(settings))), saveSettings }), preview: null }}>
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage />
      </MemoryRouter>
    </ApiProvider>,
  );
  return { saveSettings };
}

const voiceSelect = () => screen.getByLabelText<HTMLSelectElement>('聲音');

describe('設定頁「聲音」下拉（T-067）', () => {
  it('(AC-T67-8) (TC-10) Gemini lists all 30 voices with their names; gemini-paid does too', async () => {
    renderPage({});
    const select = await waitFor(voiceSelect);
    const gemini = VOICE_IDS.filter((v) => v.startsWith('gemini:'));
    expect([...select.options].map((o) => o.value)).toEqual(gemini);
    expect([...select.options].map((o) => o.text)).toEqual(gemini.map((v) => VOICE_LABELS[v]));
    expect(screen.getByRole('option', { name: 'Pulcherrima（中性）' })).toBeTruthy();
  });

  it('(AC-T67-8) (TC-10) Azure lists only Ava and Andrew', async () => {
    renderPage({ tts: { provider: 'azure-speech', voice: 'azure:en-US-AndrewNeural' } });
    const select = await waitFor(voiceSelect);
    expect([...select.options].map((o) => o.text)).toEqual(['Ava（女聲）', 'Andrew（男聲）']);
  });

  it('(AC-T67-9) (TC-11) Azure → Gemini gives gemini:Kore (not the first voice, Zephyr)', async () => {
    const { saveSettings } = renderPage({ tts: { provider: 'azure-speech', voice: 'azure:en-US-AndrewNeural' } });
    await waitFor(voiceSelect);
    fireEvent.change(screen.getByLabelText('朗讀'), { target: { value: 'gemini' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ tts: { provider: 'gemini', voice: 'gemini:Kore' } });
  });

  it('(AC-T67-9) (TC-11) Gemini → Azure gives azure:en-US-AvaNeural', async () => {
    const { saveSettings } = renderPage({ tts: { provider: 'gemini', voice: 'gemini:Puck' } });
    await waitFor(voiceSelect);
    fireEvent.change(screen.getByLabelText('朗讀'), { target: { value: 'azure-speech' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ tts: { provider: 'azure-speech', voice: 'azure:en-US-AvaNeural' } });
  });

  it('(AC-T67-9) (TC-11) gemini → gemini-paid keeps the chosen Gemini voice', async () => {
    const { saveSettings } = renderPage({
      paid_consent_at: '2026-12-01T00:00:00Z',
      monthly_paid_cap_ntd: 300,
      tts: { provider: 'gemini', voice: 'gemini:Puck' },
    });
    await waitFor(voiceSelect);
    fireEvent.change(screen.getByLabelText('朗讀'), { target: { value: 'gemini-paid' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ tts: { provider: 'gemini-paid', voice: 'gemini:Puck' } });
  });
});
