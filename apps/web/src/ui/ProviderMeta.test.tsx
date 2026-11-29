// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../../test/setup';
import { ProviderMeta, providerMetaText } from './ProviderMeta';

describe('ProviderMeta (AC-T20-14)', () => {
  it('(AC-T20-14) (TC-21) the paid mark follows the provider, not the model', () => {
    expect(providerMetaText('gemini-paid', 'gemini-3.5-flash-lite')).toBe('Gemini（付費）・Gemini 3.5 Flash-Lite');
    expect(providerMetaText('gemini', 'gemini-3.8-flash')).toBe('Gemini・Gemini 3.8 Flash');
    expect(providerMetaText('gemini', 'gemini-3.8-flash')).not.toContain('付費');
    expect(providerMetaText('azure-speech')).toBe('Azure 語音');
  });

  it('(AC-T20-14) renders the text', () => {
    render(<ProviderMeta provider="groq" model="whisper-large-v3-turbo" />);
    expect(screen.getByText('Groq・Whisper Large v3 Turbo')).toBeTruthy();
  });
});
