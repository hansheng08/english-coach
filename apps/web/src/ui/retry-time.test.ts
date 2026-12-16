import { describe, expect, it } from 'vitest';
import type { ApiErrorBody } from '@english-coach/contracts';
import { retryTimeText } from './retry-time';

type ErrorBody = ApiErrorBody['error'];

function error(over: Partial<ErrorBody>): ErrorBody {
  return { kind: 'quota_exhausted', message: 'x', retryable: true, ...over };
}

const WINTER = new Date('2026-11-27T02:00:00+08:00'); // 台北 10:00，太平洋標準時間
const SUMMER = new Date('2026-07-01T10:00:00+08:00'); // 台北 10:00，太平洋夏令時間

describe('retryTimeText', () => {
  it('(AC-T43-8) (TC-9) retryAfterSec 2520 → 約 42 分鐘後；30 → 約 30 秒後', () => {
    expect(retryTimeText(error({ provider: 'gemini', retryAfterSec: 2520 }), WINTER)).toBe('約 42 分鐘後');
    expect(retryTimeText(error({ provider: 'groq', retryAfterSec: 30 }), WINTER)).toBe('約 30 秒後');
  });

  it('(AC-T43-8) (TC-9) Gemini 沒有 retryAfterSec：冬令 16:00、夏令 15:00', () => {
    expect(retryTimeText(error({ provider: 'gemini' }), WINTER)).toBe('台北時間 16:00 後');
    expect(retryTimeText(error({ provider: 'gemini' }), SUMMER)).toBe('台北時間 15:00 後');
  });

  it('(AC-T43-8) (TC-9) Groq 沒有 retryAfterSec → 明天再試', () => {
    expect(retryTimeText(error({ provider: 'groq' }), WINTER)).toBe('明天再試');
  });

  it('(AC-T43-8) (TC-9) Azure 沒有 retryAfterSec：下個月再試、不寫日期', () => {
    expect(retryTimeText(error({ provider: 'azure-speech', capability: 'pronunciation' }), WINTER)).toBe(
      'Azure 語音的免費額度用完了（發音評分），下個月再試。不會自動改用其他或付費供應商。',
    );
  });

  it('(AC-T43-8) (TC-9) Azure tts 有 retryAfterSec 120 → 約 2 分鐘後可重送', () => {
    expect(retryTimeText(error({ provider: 'azure-speech', capability: 'tts', retryAfterSec: 120 }), WINTER)).toBe(
      'Azure 語音的免費額度用完了（朗讀），約 2 分鐘後可重送。不會自動改用其他或付費供應商。',
    );
  });

  it('(AC-T43-8) (TC-9) 沒有供應商也沒有 retryAfterSec → 空字串', () => {
    expect(retryTimeText(error({ kind: 'unavailable' }), WINTER)).toBe('');
  });
});
