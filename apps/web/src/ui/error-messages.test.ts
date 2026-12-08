import { describe, expect, it } from 'vitest';
import type { PlanFailure } from '@english-coach/contracts';
import { planFailureMessage } from './error-messages';

type ErrorBody = PlanFailure['error'];

function failure(error: Partial<ErrorBody> & Pick<ErrorBody, 'kind'>, over: Partial<PlanFailure> = {}): PlanFailure {
  return {
    step: 'noon',
    error: { message: 'x', retryable: true, ...error },
    timeout_sec: null,
    failed_at: '2026-12-03T04:30:00+08:00',
    ...over,
  };
}

const WINTER = new Date('2026-12-03T04:30:00.000Z');
const SUMMER = new Date('2026-07-03T04:30:00.000Z');

describe('planFailureMessage', () => {
  it('(AC-T62-11) (TC-18) plan_not_ready depends on the step', () => {
    expect(planFailureMessage(failure({ kind: 'plan_not_ready' }, { step: 'noon' }))).toBe('中午的字卡名單還沒備好。');
    expect(planFailureMessage(failure({ kind: 'plan_not_ready' }, { step: 'news' }))).toBe('今天的素材沒備好。');
  });

  it('(AC-T62-11) (TC-18) db_failed, internal, news_unavailable', () => {
    expect(planFailureMessage(failure({ kind: 'db_failed' }, { step: 'save' }))).toBe('伺服器暫時存不了資料。');
    expect(planFailureMessage(failure({ kind: 'internal' }, { step: 'cards' }))).toBe('發生未預期的錯誤。');
    expect(planFailureMessage(failure({ kind: 'news_unavailable' }, { step: 'news' }))).toBe(
      'AI、軟體工程、半導體產業三類都沒有新文章，也沒有還沒讀過的舊文章。',
    );
  });

  it('(AC-T62-11) (TC-18) timeout takes the provider name and seconds from the fields', () => {
    expect(planFailureMessage(failure({ kind: 'timeout', provider: 'gemini' }, { step: 'rewrite', timeout_sec: 60 }))).toBe(
      'Gemini超過 60 秒沒有回應。',
    );
    expect(planFailureMessage(failure({ kind: 'timeout', provider: 'groq' }, { step: 'rewrite', timeout_sec: 30 }))).toBe(
      'Groq超過 30 秒沒有回應。',
    );
  });

  it('(AC-T62-11) (TC-19) quota_exhausted with retryAfterSec', () => {
    const f = failure({ kind: 'quota_exhausted', provider: 'groq', capability: 'stt', retryAfterSec: 2520 });
    expect(planFailureMessage(f)).toBe('Groq的免費額度用完了（語音轉文字），約 42 分鐘後可重送。不會自動改用其他或付費供應商。');
    const short = failure({ kind: 'quota_exhausted', provider: 'groq', capability: 'stt', retryAfterSec: 40 });
    expect(planFailureMessage(short)).toContain('約 40 秒後可重送');
  });

  it('(AC-T62-11) (TC-19) quota_exhausted without seconds: Groq says tomorrow', () => {
    const f = failure({ kind: 'quota_exhausted', provider: 'groq', capability: 'stt' });
    expect(planFailureMessage(f)).toBe('Groq的免費額度用完了（語音轉文字），明天再試。不會自動改用其他或付費供應商。');
  });

  it('(AC-T62-11) (TC-19) quota_exhausted without seconds: Gemini follows Pacific daylight saving', () => {
    const f = failure({ kind: 'quota_exhausted', provider: 'gemini', capability: 'llm' });
    expect(planFailureMessage(f, WINTER)).toContain('台北時間 16:00 後可重送');
    expect(planFailureMessage(f, SUMMER)).toContain('台北時間 15:00 後可重送');
  });

  it('(AC-T62-11) (TC-19) the other kinds fall back to the generic sentence', () => {
    expect(planFailureMessage(failure({ kind: 'validation' }))).toBe('發生未預期的錯誤。');
    expect(planFailureMessage(failure({ kind: 'paid_not_allowed', reason: 'monthly_cap_reached' }))).toBe('發生未預期的錯誤。');
  });

  it('(AC-T26-6) (TC-24) monthly_cap_reached names the cap only when the caller passes one', () => {
    const f = failure({ kind: 'paid_not_allowed', reason: 'monthly_cap_reached', provider: 'gemini-paid', capability: 'llm' });
    expect(planFailureMessage(f, new Date(), 300)).toBe('本月付費上限 NT$300 已用完。');
    expect(planFailureMessage(f, new Date(), 0)).toBe('本月付費上限 NT$0 已用完。');
    expect(planFailureMessage(f, new Date(), null)).toBe('發生未預期的錯誤。');
    expect(planFailureMessage(f)).toBe('發生未預期的錯誤。');
    const noConsent = failure({ kind: 'paid_not_allowed', reason: 'no_consent', provider: 'gemini-paid', capability: 'llm' });
    expect(planFailureMessage(noConsent, new Date(), 300)).toBe('發生未預期的錯誤。');
  });
});
