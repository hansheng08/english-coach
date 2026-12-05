import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import { loadAzureSpeechConfig, loadGeminiKey, loadGroqKey } from './provider-keys.ts';

const run = (value: string | undefined) => {
  const read: string[] = [];
  const result = loadGeminiKey((name) => {
    read.push(name);
    return value;
  });
  return { result, read };
};

describe('loadGeminiKey（NFR-05；ARCHITECTURE §5.4.2）', () => {
  it('(AC-T15-1) (TC-1) undefined、空字串、只有空白 → not_configured，訊息只有變數名稱', () => {
    for (const value of [undefined, '', '   ']) {
      const { result, read } = run(value);
      const e = expectErr(result);
      expect(e).toEqual({
        kind: 'not_configured',
        provider: 'gemini',
        capability: 'llm',
        message: 'missing env GEMINI_API_KEY',
      });
      expect(read).toEqual(['GEMINI_API_KEY']);
    }
  });

  it('(AC-T15-1) (TC-1) 有值 → 原樣回傳，且只讀過 GEMINI_API_KEY', () => {
    const { result, read } = run('k-1');
    expect(expectOk(result)).toBe('k-1');
    expect(read).toEqual(['GEMINI_API_KEY']);
  });
});

const azure = (env: Record<string, string | undefined>) => loadAzureSpeechConfig((name) => env[name]);

describe('loadAzureSpeechConfig（ARCHITECTURE §5.5）', () => {
  it('(AC-T17-1) (TC-1) 缺變數 → not_configured，訊息只有名稱', () => {
    const base = { kind: 'not_configured', provider: 'azure-speech', capability: 'pronunciation' } as const;
    expect(expectErr(azure({}))).toEqual({ ...base, message: 'missing env AZURE_SPEECH_KEY, AZURE_SPEECH_REGION' });
    expect(expectErr(azure({ AZURE_SPEECH_KEY: 'k-1' }))).toEqual({ ...base, message: 'missing env AZURE_SPEECH_REGION' });
    expect(expectErr(azure({ AZURE_SPEECH_KEY: '   ', AZURE_SPEECH_REGION: 'japaneast' }))).toEqual({
      ...base,
      message: 'missing env AZURE_SPEECH_KEY',
    });
  });

  it('(AC-T17-1) (TC-2) region 先 trim、轉小寫，格式不符 → invalid env', () => {
    expect(expectOk(azure({ AZURE_SPEECH_KEY: 'k-1', AZURE_SPEECH_REGION: ' JapanEast ' }))).toEqual({
      key: 'k-1',
      region: 'japaneast',
    });
    for (const region of ['japan-east', 'east.evil.com']) {
      const e = expectErr(azure({ AZURE_SPEECH_KEY: 'k-1', AZURE_SPEECH_REGION: region }));
      expect(e.kind).toBe('not_configured');
      expect(e.message).toBe('invalid env AZURE_SPEECH_REGION');
    }
  });
});

describe('金鑰回傳 trim 後的值（T-017b）', () => {
  it('(AC-T17-14) (TC-24) Gemini 與 Azure 的金鑰前後空白或換行會被去掉，region 處理不變', () => {
    expect(expectOk(loadGeminiKey(() => '  k-1\n'))).toBe('k-1');
    expect(expectOk(azure({ AZURE_SPEECH_KEY: '\tk-2 ', AZURE_SPEECH_REGION: 'japaneast' }))).toEqual({
      key: 'k-2',
      region: 'japaneast',
    });
  });
});

describe('loadGroqKey（ARCHITECTURE §5.5）', () => {
  it('(AC-T16-1) (TC-1) undefined、空字串、只有空白 → not_configured，只讀 GROQ_API_KEY', () => {
    for (const value of [undefined, '', '   ']) {
      const read: string[] = [];
      const e = expectErr(
        loadGroqKey((name) => {
          read.push(name);
          return value;
        }),
      );
      expect(e).toEqual({
        kind: 'not_configured',
        provider: 'groq',
        capability: 'stt',
        message: 'missing env GROQ_API_KEY',
      });
      expect(read).toEqual(['GROQ_API_KEY']);
    }
  });

  it('(AC-T16-1) (TC-1) 有值 → 回傳 trim 後的值', () => {
    for (const value of ['test-key', '  test-key\n']) {
      expect(expectOk(loadGroqKey(() => value))).toBe('test-key');
    }
  });
});
