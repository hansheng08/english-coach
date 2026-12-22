// @vitest-environment jsdom
import { NtdSchema, SettingsSchema, SlotStartSchema, err, ok, type SettingsResponse } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiClient } from '../../api/test/fakes';
import { SettingsPage } from './SettingsPage';

// QA probes for T-020 AC-T20-8, AC-T20-9, AC-T20-10, AC-T20-11 on the settings page (component level, fake ApiClient).
const CONSENT = { paid_consent_at: '2026-11-01T00:00:00.000Z', monthly_paid_cap_ntd: 300 };
const response = (settings: unknown = {}, usage = 0): SettingsResponse => ({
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
const select = (name: string) => screen.getByLabelText<HTMLSelectElement>(name);
const cap = () => screen.getByLabelText<HTMLInputElement>(/每月上限/u);
const paidSave = () => screen.getAllByRole('button', { name: '儲存' }).at(-1) as HTMLElement;
const saver = () => vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(ok(response())));

describe('QA T-020 settings page: model and provider groups', () => {
  it('(AC-T20-9) (TC-14) each group sends only its own patch: model, diagnose model (empty = null), llm provider, stt provider+model, prefetch', async () => {
    const saveSettings = saver();
    renderPage({ getSettings: () => Promise.resolve(ok(response(CONSENT))), saveSettings });
    await waitFor(() => select('AI 模型'));
    fireEvent.change(select('AI 模型'), { target: { value: 'gemini-3.1-flash-lite' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ llm: { model: 'gemini-3.1-flash-lite' } });
    fireEvent.change(select('晚上診斷用的模型'), { target: { value: 'gemini-3.8-flash' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ llm: { diagnose_model: 'gemini-3.8-flash' } });
    fireEvent.change(select('晚上診斷用的模型'), { target: { value: '' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ llm: { diagnose_model: null } });
    fireEvent.change(select('AI 供應商'), { target: { value: 'gemini-paid' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ llm: { provider: 'gemini-paid' } });
    fireEvent.change(select('語音轉文字'), { target: { value: 'azure-speech|azure-stt-short' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ stt: { provider: 'azure-speech', model: 'azure-stt-short' } });
    fireEvent.change(select('發音評分的供應商'), { target: { value: 'azure-speech-paid' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ pronunciation: { provider: 'azure-speech-paid' } });
    fireEvent.click(screen.getByLabelText('打字停下就先開始產生'));
    expect(saveSettings).toHaveBeenLastCalledWith({ cards: { prefetch: false } });
    expect(saveSettings).toHaveBeenCalledTimes(7);
  });

  it('(AC-T20-9) (TC-15) the model lists use the §5.9.4 names; the 3.8 model carries the free-tier note; the tts provider keeps a voice that already fits', async () => {
    const saveSettings = saver();
    renderPage({
      getSettings: () => Promise.resolve(ok(response({ ...CONSENT, tts: { provider: 'gemini', voice: 'gemini:Puck' } }))),
      saveSettings,
    });
    await waitFor(() => select('AI 模型'));
    expect([...select('AI 模型').options].map((o) => o.text)).toEqual([
      'Gemini 3.5 Flash-Lite',
      'Gemini 3.8 Flash（免費層每天約 20 次）',
      'Gemini 3.1 Flash-Lite',
    ]);
    expect([...select('AI 供應商').options].map((o) => o.text)).toEqual(['Gemini', 'Gemini（付費）']);
    expect([...select('語音轉文字').options].map((o) => o.text)).toEqual([
      'Groq・Whisper Large v3 Turbo',
      'Gemini・Gemini 3.5 Transcribe',
      'Azure 語音・Azure 短語音辨識',
    ]);
    // T-067（AC-T67-8、ARCH v1.33 §5.9.4）：選 Gemini 時「聲音」下拉列 30 個 Gemini 語音，順序與名稱照 §5.9.4。
    expect([...select('聲音').options].map((o) => o.text)).toEqual([
      'Zephyr（女聲）',
      'Puck（男聲）',
      'Charon（男聲）',
      'Kore（女聲）',
      'Fenrir（男聲）',
      'Leda（女聲）',
      'Orus（男聲）',
      'Aoede（女聲）',
      'Callirrhoe（女聲）',
      'Autonoe（女聲）',
      'Enceladus（男聲）',
      'Iapetus（男聲）',
      'Umbriel（男聲）',
      'Algieba（男聲）',
      'Despina（女聲）',
      'Erinome（女聲）',
      'Algenib（男聲）',
      'Rasalgethi（男聲）',
      'Laomedeia（女聲）',
      'Achernar（女聲）',
      'Alnilam（男聲）',
      'Schedar（男聲）',
      'Gacrux（女聲）',
      'Pulcherrima（中性）',
      'Achird（男聲）',
      'Zubenelgenubi（男聲）',
      'Vindemiatrix（女聲）',
      'Sadachbia（男聲）',
      'Sadaltager（男聲）',
      'Sulafat（女聲）',
    ]);
    expect(select('聲音').value).toBe('gemini:Puck');
    // moving to the paid sibling of the same family keeps the chosen Puck voice
    fireEvent.change(select('朗讀'), { target: { value: 'gemini-paid' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ tts: { provider: 'gemini-paid', voice: 'gemini:Puck' } });
    // moving to the other family takes that family's default voice (T-067 AC-T67-9: azure:en-US-AvaNeural)
    fireEvent.change(select('朗讀'), { target: { value: 'azure-speech' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ tts: { provider: 'azure-speech', voice: 'azure:en-US-AvaNeural' } });
    fireEvent.change(select('聲音'), { target: { value: 'gemini:Kore' } });
    expect(saveSettings).toHaveBeenLastCalledWith({ tts: { voice: 'gemini:Kore' } });
  });

  it('(AC-T20-9) (TC-14) with consent every paid option is enabled; without it the paid ones are disabled and the free ones are not', async () => {
    renderPage({ getSettings: () => Promise.resolve(ok(response(CONSENT))), saveSettings: saver() });
    await waitFor(() => select('朗讀'));
    for (const name of ['AI 供應商', '發音評分的供應商', '朗讀']) {
      expect([...select(name).options].every((o) => !o.disabled)).toBe(true);
    }
    expect(screen.queryByText('先在下方「付費」開啟同意並設定每月上限')).toBeNull();
  });

  it('(AC-T20-9) (TC-14) without consent the paid options are disabled for every group, the free ones stay selectable', async () => {
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings: saver() });
    await waitFor(() => select('朗讀'));
    for (const name of ['AI 供應商', '發音評分的供應商', '朗讀']) {
      const options = [...select(name).options];
      expect(options.filter((o) => o.value.endsWith('-paid')).length).toBeGreaterThan(0);
      for (const o of options) expect(o.disabled).toBe(o.value.endsWith('-paid'));
    }
    expect(screen.getAllByText('先在下方「付費」開啟同意並設定每月上限')).toHaveLength(3);
  });

  it('(AC-T20-9) (TC-14) a failed save of a switch shows its reason and the saved flag is not shown', async () => {
    const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(err({ kind: 'validation', message: 'x', issues: [{ path: 'tts.voice', message: 'tts.voice must belong to tts.provider' }] })));
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings });
    fireEvent.click(await screen.findByLabelText('評發音分數'));
    expect(await screen.findByText(/有欄位不符合規則：tts\.voice must belong to tts\.provider/u)).toBeTruthy();
    expect(screen.queryByText('✓ 已儲存')).toBeNull();
  });
});

describe('QA T-020 settings page: paid section', () => {
  it('(AC-T20-10) (TC-16) turning the switch on prefills 300 only when the field is empty, saves nothing, and Save sends consent with that cap', async () => {
    const saveSettings = saver();
    renderPage({ getSettings: () => Promise.resolve(ok(response({}, 9))), saveSettings });
    await waitFor(cap);
    expect(cap().disabled).toBe(true);
    expect(cap().value).toBe('');
    expect(screen.getByLabelText<HTMLInputElement>('允許使用付費供應商').checked).toBe(false);
    fireEvent.click(screen.getByLabelText('允許使用付費供應商'));
    expect(cap().disabled).toBe(false);
    expect(cap().value).toBe('300');
    expect(saveSettings).not.toHaveBeenCalled();
    fireEvent.click(paidSave());
    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith({ paid: { consent: true, monthly_cap_ntd: 300 } });
    });
    expect(saveSettings).toHaveBeenCalledTimes(1);
  });

  it('(AC-T20-10) (TC-16) an empty, fractional, negative or too large cap is refused on the page with a note and nothing is sent; 0 and 1000 are sent', async () => {
    const saveSettings = saver();
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings });
    await waitFor(cap);
    fireEvent.click(screen.getByLabelText('允許使用付費供應商'));
    for (const bad of ['', '1.5', '-1', '1001', 'abc']) {
      fireEvent.change(cap(), { target: { value: bad } });
      fireEvent.click(paidSave());
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(cap().getAttribute('aria-invalid')).toBe('true');
      expect(cap().getAttribute('aria-describedby')).toBeTruthy();
    }
    expect(saveSettings).not.toHaveBeenCalled();
    for (const good of ['1000', '0']) {
      fireEvent.change(cap(), { target: { value: good } });
      fireEvent.click(paidSave());
      await waitFor(() => {
        expect(saveSettings).toHaveBeenLastCalledWith({ paid: { consent: true, monthly_cap_ntd: Number(good) } });
      });
    }
  });

  it('(AC-T20-10) (TC-16) switching on and off again before saving writes nothing; the usage line shows the estimate and the cap-0 note appears only for a saved 0', async () => {
    const saveSettings = saver();
    renderPage({ getSettings: () => Promise.resolve(ok(response({ paid_consent_at: CONSENT.paid_consent_at, monthly_paid_cap_ntd: 0 }, 17))), saveSettings });
    await waitFor(cap);
    expect(screen.getByText('NT$17（估算，實際費用以供應商帳單為準）')).toBeTruthy();
    expect(screen.getByText('上限為 0 時，付費供應商這個月都無法使用。')).toBeTruthy();
    expect(cap().value).toBe('0');
    expect(screen.getByLabelText<HTMLInputElement>('允許使用付費供應商').checked).toBe(true);
  });

  it('(AC-T20-10) (TC-16) with no consent saved, switching on then off does not call the server', async () => {
    const saveSettings = saver();
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings });
    await waitFor(cap);
    fireEvent.click(screen.getByLabelText('允許使用付費供應商'));
    fireEvent.click(screen.getByLabelText('允許使用付費供應商'));
    expect(cap().disabled).toBe(true);
    expect(saveSettings).not.toHaveBeenCalled();
    expect(screen.queryByText('上限為 0 時，付費供應商這個月都無法使用。')).toBeNull();
  });

  it('(AC-T20-10) (TC-16) withdrawing resets every paid group to its free default in one patch, and keeps the free ones out of it', async () => {
    const paid = response({
      ...CONSENT,
      llm: { provider: 'gemini-paid', model: 'gemini-3.8-flash' },
      stt: { provider: 'gemini-paid', model: 'gemini-3.5-transcribe' },
      pronunciation: { provider: 'azure-speech-paid' },
      tts: { provider: 'gemini-paid', voice: 'gemini:Kore' },
    });
    const saveSettings = saver();
    renderPage({ getSettings: () => Promise.resolve(ok(paid)), saveSettings });
    fireEvent.click(await screen.findByLabelText('允許使用付費供應商'));
    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith({
        llm: { provider: 'gemini' },
        stt: { provider: 'groq', model: 'whisper-large-v3-turbo' },
        pronunciation: { provider: 'azure-speech' },
        // T-067（ADR-024）：免費預設 TTS 改為 gemini＋gemini:Kore。
        tts: { provider: 'gemini', voice: 'gemini:Kore' },
        paid: { consent: false },
      });
    });
    const free = response({ ...CONSENT, llm: { provider: 'gemini' }, tts: { provider: 'azure-speech', voice: 'azure:en-US-AvaNeural' } });
    saveSettings.mockClear();
    cleanupAndRender(free, saveSettings);
    fireEvent.click(await screen.findByLabelText('允許使用付費供應商'));
    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith({ paid: { consent: false } });
    });
  });

  it('(AC-T20-10) (TC-16) when the withdrawal fails the switch goes back on and the reason is shown', async () => {
    const saveSettings = vi.fn<ApiClient['saveSettings']>(() => Promise.resolve(err({ kind: 'internal', message: 'secret client unavailable' })));
    renderPage({ getSettings: () => Promise.resolve(ok(response(CONSENT))), saveSettings });
    fireEvent.click(await screen.findByLabelText('允許使用付費供應商'));
    expect(await screen.findByText(/沒有存成功/u)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('允許使用付費供應商').checked).toBe(true);
    expect(cap().disabled).toBe(false);
    expect(screen.queryByText('✓ 已儲存')).toBeNull();
  });

  it('(AC-T20-11) (TC-18) a successful save replaces the page state with the response (the new cap and usage show), and a failed one keeps the typed value', async () => {
    const saveSettings = vi
      .fn<ApiClient['saveSettings']>()
      .mockResolvedValueOnce(err({ kind: 'internal', message: 'down' }))
      .mockResolvedValueOnce(ok(response({ ...CONSENT, monthly_paid_cap_ntd: 500 }, 33)));
    renderPage({ getSettings: () => Promise.resolve(ok(response({}, 1))), saveSettings });
    await waitFor(cap);
    fireEvent.click(screen.getByLabelText('允許使用付費供應商'));
    fireEvent.change(cap(), { target: { value: '500' } });
    fireEvent.click(paidSave());
    expect(await screen.findByText(/沒有存成功/u)).toBeTruthy();
    expect(cap().value).toBe('500');
    expect(screen.getByText('NT$1（估算，實際費用以供應商帳單為準）')).toBeTruthy();
    fireEvent.click(paidSave());
    expect(await screen.findByText('NT$33（估算，實際費用以供應商帳單為準）')).toBeTruthy();
    expect(await screen.findByText('✓ 已儲存')).toBeTruthy();
    expect(screen.queryByText(/沒有存成功/u)).toBeNull();
  });
});

describe('QA T-020 settings page: paid section details', () => {
  it('(AC-T20-10) (TC-16) a stored cap without consent is shown as is when the switch is turned on (the 300 prefill is only for an empty field)', async () => {
    renderPage({ getSettings: () => Promise.resolve(ok(response({ monthly_paid_cap_ntd: 200 }))), saveSettings: saver() });
    await waitFor(cap);
    fireEvent.click(screen.getByLabelText('允許使用付費供應商'));
    expect(cap().value).toBe('200');
  });

  it('(AC-T20-11) (TC-18) the saved flag stays for about three seconds and then goes away; an expired login is reported as such', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings: saver() });
      fireEvent.click(await screen.findByLabelText('評發音分數'));
      expect(await screen.findByText('✓ 已儲存')).toBeTruthy();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2800);
      });
      expect(screen.queryByText('✓ 已儲存')).not.toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(screen.queryByText('✓ 已儲存')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    cleanup();
    renderPage({ getSettings: () => Promise.resolve(ok(response())), saveSettings: () => Promise.resolve(err({ kind: 'unauthenticated', message: 'x' })) });
    fireEvent.click(await screen.findByLabelText('評發音分數'));
    expect(await screen.findByText('登入已失效，請重新登入。')).toBeTruthy();
  });

  it('(AC-T20-5) (TC-7) the table of contents lists the seven sections in order and links to their anchors', async () => {
    renderPage({ getSettings: () => Promise.resolve(ok(response())) });
    await waitFor(cap);
    const links = screen.getByRole('navigation', { name: '設定目錄' }).querySelectorAll('a');
    expect([...links].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['外觀', '#appearance'],
      ['時段開始時間', '#slots'],
      ['複習間隔', '#srs'],
      ['模型與供應商', '#providers'],
      ['付費', '#paid'],
      ['履歷', '#resume'],
      ['帳號', '#account'],
    ]);
  });
});

describe('QA T-020 settings page: loading and load failure', () => {
  it('(AC-T20-5) (TC-7) while loading only a hint shows; a failed load shows an alert with the kind and no interval or provider controls', () => {
    renderPage({ getSettings: () => new Promise(() => undefined) });
    expect(screen.getByText('載入設定中…')).toBeTruthy();
    expect(screen.queryByLabelText('AI 模型')).toBeNull();
  });

  it('(AC-T20-5) (TC-7) a failed load shows an alert with the kind and no interval or provider controls', async () => {
    renderPage({ getSettings: () => Promise.resolve(err({ kind: 'unauthenticated', message: 'x' })) });
    expect(await screen.findByText(/讀不到設定.*unauthenticated/u)).toBeTruthy();
    expect(screen.queryByLabelText('AI 模型')).toBeNull();
    expect(screen.queryByLabelText(/第 1 階/u)).toBeNull();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['外觀', '履歷', '帳號']);
  });
});

function cleanupAndRender(settings: SettingsResponse, saveSettings: ApiClient['saveSettings']) {
  cleanup();
  renderPage({ getSettings: () => Promise.resolve(ok(settings)), saveSettings });
}
