import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { loadAzureSpeechConfig, loadGeminiKey, loadGroqKey } from './provider-keys.ts';

// QA probes for T-017b AC-T17-14：金鑰回傳 trim 後的值；「沒有／空白」的判斷與訊息不變。假金鑰刻意是低熵的假字串。
const SECRET = 'k-qa-secret-qa-secret-qa-secret';
const WRAPS: ReadonlyArray<readonly [string, string]> = [
  ['', ''],
  [' ', ''],
  ['', ' '],
  ['\n', ''],
  ['', '\r\n'],
  ['\t', '\t'],
  ['  \r\n\t ', ' \n '],
];

const gemini = (value: string | undefined) => loadGeminiKey((n) => (n === 'GEMINI_API_KEY' ? value : undefined));
const azure = (key: string | undefined, region: string | undefined) =>
  loadAzureSpeechConfig((n) => (n === 'AZURE_SPEECH_KEY' ? key : n === 'AZURE_SPEECH_REGION' ? region : undefined));

describe('T-017b QA key loaders trim', () => {
  it('(AC-T17-14) (QA-13) loadGeminiKey returns exactly the trimmed key for every kind of surrounding whitespace; inner whitespace is kept', () => {
    for (const [head, tail] of WRAPS) expect(expectOk(gemini(`${head}${SECRET}${tail}`))).toBe(SECRET);
    expect(expectOk(gemini('  k-qa a b\tc \n'))).toBe('k-qa a b\tc');
  });

  it('(AC-T17-14) (QA-14) loadAzureSpeechConfig returns the trimmed key and still trims + lowercases the region', () => {
    for (const [head, tail] of WRAPS) {
      expect(expectOk(azure(`${head}${SECRET}${tail}`, ' JapanEast\n'))).toEqual({ key: SECRET, region: 'japaneast' });
    }
    expect(expectOk(azure(' k-qa a b ', 'westus2'))).toEqual({ key: 'k-qa a b', region: 'westus2' });
  });

  it('(AC-T17-14) (QA-15) "missing / blank" conditions and messages are unchanged: names only, never a value', () => {
    for (const blank of [undefined, '', ' ', '\n', ' \t\r\n ']) {
      expect(expectErr(gemini(blank))).toEqual({
        kind: 'not_configured',
        provider: 'gemini',
        capability: 'llm',
        message: 'missing env GEMINI_API_KEY',
      });
    }
    const base = { kind: 'not_configured', provider: 'azure-speech', capability: 'pronunciation' } as const;
    expect(expectErr(azure(' \n', 'japaneast'))).toEqual({ ...base, message: 'missing env AZURE_SPEECH_KEY' });
    expect(expectErr(azure(SECRET, '\t'))).toEqual({ ...base, message: 'missing env AZURE_SPEECH_REGION' });
    expect(expectErr(azure(undefined, undefined))).toEqual({ ...base, message: 'missing env AZURE_SPEECH_KEY, AZURE_SPEECH_REGION' });
    expect(expectErr(azure(SECRET, 'japan east'))).toEqual({ ...base, message: 'invalid env AZURE_SPEECH_REGION' });
    expect(JSON.stringify(expectErr(azure(` ${SECRET} `, 'bad region!')))).not.toContain(SECRET);
  });

  it('(AC-T17-16) (QA-16) loadGroqKey is untouched by T-017b: still trimmed, same blank handling', () => {
    expect(expectOk(loadGroqKey((n) => (n === 'GROQ_API_KEY' ? `\n${SECRET} ` : undefined)))).toBe(SECRET);
    expect(expectErr(loadGroqKey(() => '  ')).message).toBe('missing env GROQ_API_KEY');
  });
});
