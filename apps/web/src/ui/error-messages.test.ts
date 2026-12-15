import { describe, expect, it } from 'vitest';
import { toApiErrorBody } from '@english-coach/contracts';
import type { PlanFailure } from '@english-coach/contracts';
import { fallbackReasonMessage, planFailureMessage } from './error-messages';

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
  });

  const NF = '不會自動改用其他或付費供應商。';

  it('(AC-T34-6) (TC-17) rate_limited, unavailable, invalid_response, auth, not_configured, paid_not_allowed each give their cause plus the no-fallback sentence', () => {
    const g = { provider: 'gemini', capability: 'llm' } as const;
    expect(planFailureMessage(failure({ kind: 'rate_limited', ...g, retryAfterSec: 30 }))).toBe(`Gemini暫時太忙（每分鐘次數上限），約 30 秒後可重送。${NF}`);
    expect(planFailureMessage(failure({ kind: 'rate_limited', ...g }))).toBe(`Gemini暫時太忙（每分鐘次數上限）。${NF}`);
    expect(planFailureMessage(failure({ kind: 'unavailable', ...g }))).toBe(`Gemini暫時無法使用。${NF}`);
    expect(planFailureMessage(failure({ kind: 'invalid_response', ...g }))).toBe(`AI 回傳的內容格式不對（已重試 1 次）。${NF}`);
    expect(planFailureMessage(failure({ kind: 'auth', ...g }))).toBe(`Gemini的金鑰無效或沒有權限，請 Hansheng 檢查 Supabase secrets。${NF}`);
    expect(planFailureMessage(failure({ kind: 'not_configured', ...g }))).toBe(`Gemini還沒設定金鑰。${NF}`);
    expect(planFailureMessage(failure({ kind: 'paid_not_allowed', reason: 'no_consent', provider: 'gemini-paid', capability: 'llm' }))).toBe(
      `付費供應商要先在設定頁同意並設定每月上限。${NF}`,
    );
  });

  it('(AC-T34-6) (TC-18) the remaining kinds are unchanged, and monthly_cap_reached with an amount keeps its sentence', () => {
    expect(planFailureMessage(failure({ kind: 'quota_exhausted', provider: 'groq', capability: 'stt' }))).toBe(`Groq的免費額度用完了（語音轉文字），明天再試。${NF}`);
    expect(planFailureMessage(failure({ kind: 'timeout', provider: 'gemini' }, { timeout_sec: 60 }))).toBe('Gemini超過 60 秒沒有回應。');
    expect(planFailureMessage(failure({ kind: 'internal' }))).toBe('發生未預期的錯誤。');
    expect(planFailureMessage(failure({ kind: 'validation' }))).toBe('發生未預期的錯誤。');
    expect(planFailureMessage(failure({ kind: 'paid_not_allowed', reason: 'monthly_cap_reached' }), new Date(), 300)).toBe('本月付費上限 NT$300 已用完。');
  });

  it('(AC-T34-6) (TC-20) monthly_cap_reached without an amount (not passed, or null) drops the amount', () => {
    const f = failure({ kind: 'paid_not_allowed', reason: 'monthly_cap_reached' });
    expect(planFailureMessage(f)).toBe(`本月付費上限已用完。${NF}`);
    expect(planFailureMessage(f, new Date(), null)).toBe(`本月付費上限已用完。${NF}`);
  });

  it('(AC-T34-6) (TC-21) paid_not_allowed without a reason points to the settings page', () => {
    expect(planFailureMessage(failure({ kind: 'paid_not_allowed' }))).toBe(`付費供應商要先在設定頁同意並設定每月上限。${NF}`);
  });

  it('(AC-T34-6) (TC-22) rate_limited with retryAfterSec null omits the seconds', () => {
    // 線上 `retryAfterSec: null` 經 toApiErrorBody 變成省略欄位，畫面端只會看到沒有秒數。
    const body = toApiErrorBody({ kind: 'rate_limited', provider: 'gemini', capability: 'llm', message: 'x', retryAfterSec: null });
    const msg = planFailureMessage(failure(body.error));
    expect(msg).toBe(`Gemini暫時太忙（每分鐘次數上限）。${NF}`);
    expect(msg).not.toContain('秒後可重送');
  });

  it('(AC-T26-6) (TC-24) monthly_cap_reached names the cap only when the caller passes one', () => {
    const f = failure({ kind: 'paid_not_allowed', reason: 'monthly_cap_reached', provider: 'gemini-paid', capability: 'llm' });
    expect(planFailureMessage(f, new Date(), 300)).toBe('本月付費上限 NT$300 已用完。');
    expect(planFailureMessage(f, new Date(), 0)).toBe('本月付費上限 NT$0 已用完。');
    expect(planFailureMessage(f, new Date(), null)).toBe('本月付費上限已用完。不會自動改用其他或付費供應商。');
    expect(planFailureMessage(f)).toBe('本月付費上限已用完。不會自動改用其他或付費供應商。');
    const noConsent = failure({ kind: 'paid_not_allowed', reason: 'no_consent', provider: 'gemini-paid', capability: 'llm' });
    expect(planFailureMessage(noConsent, new Date(), 300)).toBe('付費供應商要先在設定頁同意並設定每月上限。不會自動改用其他或付費供應商。');
  });
});

describe('fallbackReasonMessage', () => {
  const g = { provider: 'gemini', capability: 'llm' } as const;

  it('(AC-T58-3) (TC-3) each provider kind gives its 「原因：…。」 sentence with spaces at CJK/Latin borders', () => {
    expect(fallbackReasonMessage(failure({ kind: 'quota_exhausted', ...g, retryAfterSec: 600 }))).toBe('原因：Gemini 的免費額度用完了（語言模型）。');
    expect(fallbackReasonMessage(failure({ kind: 'rate_limited', ...g }))).toBe('原因：Gemini 暫時太忙。');
    expect(fallbackReasonMessage(failure({ kind: 'unavailable', ...g }))).toBe('原因：Gemini 暫時無法使用。');
    expect(fallbackReasonMessage(failure({ kind: 'invalid_response', ...g }))).toBe('原因：語言模型回傳的內容格式不對。');
    expect(fallbackReasonMessage(failure({ kind: 'not_configured', ...g }))).toBe('原因：Gemini 還沒設定金鑰。');
    expect(fallbackReasonMessage(failure({ kind: 'auth', ...g }))).toBe('原因：Gemini 的金鑰無效或沒有權限。');
    expect(fallbackReasonMessage(failure({ kind: 'region_blocked', ...g }))).toBe('原因：Gemini 不支援目前的伺服器地區。');
  });

  it('(AC-T58-3) (TC-3) timeout uses timeout_sec when present, otherwise no seconds', () => {
    expect(fallbackReasonMessage(failure({ kind: 'timeout', ...g }, { timeout_sec: 8 }))).toBe('原因：Gemini 超過 8 秒沒有回應。');
    expect(fallbackReasonMessage(failure({ kind: 'timeout', ...g }, { timeout_sec: null }))).toBe('原因：Gemini 沒有回應。');
  });

  it('(AC-T58-3) (TC-3) a missing provider is written as 服務; paid providers keep 「（付費）」', () => {
    expect(fallbackReasonMessage(failure({ kind: 'unavailable' }))).toBe('原因：服務暫時無法使用。');
    expect(fallbackReasonMessage(failure({ kind: 'unavailable', provider: 'gemini-paid' }))).toBe('原因：Gemini（付費）暫時無法使用。');
  });

  it('(AC-T58-3) (TC-3) other kinds, including paid_not_allowed and news_unavailable, never hide the reason', () => {
    for (const kind of ['db_failed', 'internal', 'storage_failed', 'paid_not_allowed', 'news_unavailable'] as const) {
      expect(fallbackReasonMessage(failure({ kind }))).toBe('原因：發生未預期的錯誤。');
    }
  });

  it('(AC-T58-3) (TC-3) does not change planFailureMessage for the failed card', () => {
    expect(planFailureMessage(failure({ kind: 'unavailable', ...g }))).toBe('Gemini暫時無法使用。不會自動改用其他或付費供應商。');
  });
});
