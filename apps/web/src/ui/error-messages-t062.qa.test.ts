// QA 探針（T-062）：planFailureMessage 的原因句與重送時間（ARCHITECTURE §5.9.2、§5.9.3；errors.md §3；noon.md §0b）。
import { APP_ERROR_KINDS } from '@english-coach/contracts';
import type { PlanFailure } from '@english-coach/contracts';

type FailureError = PlanFailure['error'];
import { describe, expect, it } from 'vitest';
import { planFailureMessage } from './error-messages';

const WINTER = new Date('2026-12-03T04:00:00Z');
const SUMMER = new Date('2026-07-01T04:00:00Z');

function f(error: FailureError, step: PlanFailure['step'] = 'noon', timeout_sec: number | null = null): PlanFailure {
  return { step, error, timeout_sec, failed_at: '2026-12-03T05:00:00+08:00' };
}

describe('T-062 QA: planFailureMessage (AC-T62-11)', () => {
  it('(QA-T62-11) (AC-T62-11) plan_not_ready says the noon sentence only for step noon; cards/save/news steps get the plan sentence', () => {
    const e: FailureError = { kind: 'plan_not_ready', message: 'x', retryable: true };
    expect(planFailureMessage(f(e, 'noon'))).toBe('中午的字卡名單還沒備好。');
    for (const step of ['cards', 'save', 'news', 'rewrite'] as const) {
      expect(planFailureMessage(f(e, step))).toBe('今天的素材沒備好。');
    }
    expect(planFailureMessage(f({ kind: 'db_failed', message: 'x', retryable: true }, 'save'))).toBe('伺服器暫時存不了資料。');
    expect(planFailureMessage(f({ kind: 'internal', message: 'x', retryable: true }, 'cards'))).toBe('發生未預期的錯誤。');
  });

  it('(QA-T62-12) (AC-T62-11) timeout uses the provider label and timeout_sec from the fields (Groq 45 s, Azure 語音 30 s)', () => {
    expect(planFailureMessage(f({ kind: 'timeout', message: 'x', retryable: true, provider: 'groq' }, 'rewrite', 45))).toBe('Groq超過 45 秒沒有回應。');
    expect(planFailureMessage(f({ kind: 'timeout', message: 'x', retryable: true, provider: 'gemini-paid' }, 'rewrite', 90))).toBe('Gemini（付費）超過 90 秒沒有回應。');
    expect(planFailureMessage(f({ kind: 'timeout', message: 'x', retryable: true, provider: 'azure-speech' }, 'rewrite', 30))).toBe('Azure 語音超過 30 秒沒有回應。');
  });

  it('(QA-T62-13) (AC-T62-11) quota retryAfterSec: under 60 s writes seconds, 60 s is 1 minute, minutes otherwise; the time part follows errors.md §3', () => {
    const q = (retryAfterSec: number) =>
      planFailureMessage(f({ kind: 'quota_exhausted', message: 'x', retryable: true, provider: 'groq', capability: 'llm', retryAfterSec }, 'rewrite'), WINTER);
    expect(q(59)).toContain('約 59 秒後可重送');
    expect(q(60)).toContain('約 1 分鐘後可重送');
    expect(q(2_520)).toContain('約 42 分鐘後可重送');
    expect(q(2_520)).not.toContain('明天再試');
    const gem = planFailureMessage(f({ kind: 'quota_exhausted', message: 'x', retryable: true, provider: 'gemini', retryAfterSec: 120 }, 'rewrite'), WINTER);
    expect(gem).toContain('約 2 分鐘後可重送');
    expect(gem).not.toContain('台北時間');
  });

  it('(QA-T62-14) (AC-T62-11) quota without seconds: Gemini 16:00 in winter and 15:00 in summer, Groq tomorrow, Azure 語音 next month', () => {
    const noSec = (provider: 'gemini' | 'groq' | 'azure-speech', now: Date) =>
      planFailureMessage(f({ kind: 'quota_exhausted', message: 'x', retryable: true, provider }, 'rewrite'), now);
    expect(noSec('gemini', WINTER)).toContain('台北時間 16:00 後可重送');
    expect(noSec('gemini', SUMMER)).toContain('台北時間 15:00 後可重送');
    expect(noSec('gemini', new Date('2027-01-15T10:00:00Z'))).toContain('16:00');
    expect(noSec('gemini', new Date('2027-08-15T10:00:00Z'))).toContain('15:00');
    expect(noSec('groq', SUMMER)).toContain('明天再試');
    expect(noSec('groq', SUMMER)).not.toMatch(/\d\d:\d\d/);
    expect(noSec('azure-speech', WINTER)).toContain('下個月再試');
    for (const p of ['gemini', 'groq', 'azure-speech'] as const) {
      expect(noSec(p, WINTER)).not.toContain('改用免費');
    }
  });

  it('(QA-T62-15) (AC-T62-11) every kind that is still unlisted (validation, region_blocked, storage_failed, …; the kinds defined by T-034-fix1 are checked in QA-T62-15a～g) is the unexpected sentence; all 18 kinds return a non-empty string', () => {
    // T-034-fix1（docs/tasks/T-034-fix1.md AC-T34-6）：rate_limited、unavailable、invalid_response、auth、not_configured 與 paid_not_allowed 改由 QA-T62-15a～g 鎖各自的原因句。
    const locked = new Set(['plan_not_ready', 'db_failed', 'internal', 'timeout', 'news_unavailable', 'quota_exhausted', 'rate_limited', 'unavailable', 'invalid_response', 'auth', 'not_configured', 'paid_not_allowed']);
    for (const kind of APP_ERROR_KINDS) {
      const msg = planFailureMessage(f({ kind, message: 'x', retryable: false }, 'rewrite', 10), WINTER);
      expect(msg.length).toBeGreaterThan(0);
      if (!locked.has(kind)) expect(msg, kind).toBe('發生未預期的錯誤。');
    }
    // T-034-fix1 v1.1（AC-T34-6、TC-20）：monthly_cap_reached 沒有金額時改為不帶金額的原因句＋「不會自動改用其他或付費供應商。」，原本預期「發生未預期的錯誤。」，見 QA-T62-15h。
    expect(planFailureMessage(f({ kind: 'news_unavailable', message: 'x', retryable: true }, 'news'))).toBe('AI、軟體工程、半導體產業三類都沒有新文章，也沒有還沒讀過的舊文章。');
  });
  // T-034-fix1：以下 QA-T62-15a～g 依 docs/tasks/T-034-fix1.md 的 AC-T34-6、TC-17，文字照 ARCH §5.0.4 錯誤碼對照表與 errors.md §2；每句後面都接「不會自動改用其他或付費供應商。」。
  // 在修正前的 head 上這些案例應該失敗（目前都回「發生未預期的錯誤。」）。
  const NO_FALLBACK = '不會自動改用其他或付費供應商。';

  it('(QA-T62-15a) (AC-T34-6) rate_limited with retryAfterSec says the provider is busy and when it can be retried, then the no-fallback sentence', () => {
    const msg = planFailureMessage(f({ kind: 'rate_limited', message: 'x', retryable: true, provider: 'gemini', capability: 'llm', retryAfterSec: 30 }, 'rewrite'), WINTER);
    expect(msg).toBe('Gemini暫時太忙（每分鐘次數上限），約 30 秒後可重送。' + NO_FALLBACK);
    expect(msg).toContain(NO_FALLBACK);
  });

  it('(QA-T62-15b) (AC-T34-6) rate_limited without retryAfterSec omits the retry time and still ends with the no-fallback sentence', () => {
    const msg = planFailureMessage(f({ kind: 'rate_limited', message: 'x', retryable: true, provider: 'gemini', capability: 'llm' }, 'rewrite'), WINTER);
    expect(msg).toBe('Gemini暫時太忙（每分鐘次數上限）。' + NO_FALLBACK);
    expect(msg).not.toContain('秒後可重送');
    expect(msg).toContain(NO_FALLBACK);
  });

  it('(QA-T62-15c) (AC-T34-6) unavailable says the provider is temporarily unavailable, then the no-fallback sentence', () => {
    const msg = planFailureMessage(f({ kind: 'unavailable', message: 'x', retryable: true, provider: 'gemini', capability: 'llm' }, 'rewrite'), WINTER);
    expect(msg).toBe('Gemini暫時無法使用。' + NO_FALLBACK);
    expect(msg).toContain(NO_FALLBACK);
  });

  it('(QA-T62-15d) (AC-T34-6) invalid_response says the AI answer had the wrong format, then the no-fallback sentence', () => {
    const msg = planFailureMessage(f({ kind: 'invalid_response', message: 'x', retryable: true, provider: 'gemini', capability: 'llm' }, 'rewrite'), WINTER);
    expect(msg).toBe('AI 回傳的內容格式不對（已重試 1 次）。' + NO_FALLBACK);
    expect(msg).toContain(NO_FALLBACK);
  });

  it('(QA-T62-15e) (AC-T34-6) auth says the provider key is invalid or not permitted, then the no-fallback sentence', () => {
    const msg = planFailureMessage(f({ kind: 'auth', message: 'x', retryable: false, provider: 'gemini', capability: 'llm' }, 'rewrite'), WINTER);
    expect(msg).toBe('Gemini的金鑰無效或沒有權限，請 Hansheng 檢查 Supabase secrets。' + NO_FALLBACK);
    expect(msg).toContain(NO_FALLBACK);
  });

  it('(QA-T62-15f) (AC-T34-6) not_configured says the provider key is not set yet, then the no-fallback sentence', () => {
    const msg = planFailureMessage(f({ kind: 'not_configured', message: 'x', retryable: false, provider: 'gemini', capability: 'llm' }, 'rewrite'), WINTER);
    expect(msg).toBe('Gemini還沒設定金鑰。' + NO_FALLBACK);
    expect(msg).toContain(NO_FALLBACK);
  });

  it('(QA-T62-15g) (AC-T34-6) paid_not_allowed with reason no_consent says consent and a monthly cap must be set first, then the no-fallback sentence', () => {
    const msg = planFailureMessage(f({ kind: 'paid_not_allowed', message: 'x', retryable: false, provider: 'gemini-paid', capability: 'llm', reason: 'no_consent' }, 'rewrite'), WINTER);
    expect(msg).toBe('付費供應商要先在設定頁同意並設定每月上限。' + NO_FALLBACK);
    expect(msg).toContain(NO_FALLBACK);
  });
  // T-034-fix1 v1.1（docs/tasks/T-034-fix1.md AC-T34-6、TC-20）：monthly_cap_reached 沒有金額（未傳或 null）時「本月付費上限已用完。不會自動改用其他或付費供應商。」；有金額時維持「本月付費上限 NT$金額 已用完。」（TC-18）。
  it('(QA-T62-15h) (AC-T34-6) monthly_cap_reached without an amount (not passed, or null) says the cap is used up, then the no-fallback sentence', () => {
    const e = { kind: 'paid_not_allowed', message: 'x', retryable: true, reason: 'monthly_cap_reached' } as const;
    expect(planFailureMessage(f(e, 'rewrite'))).toBe('本月付費上限已用完。' + NO_FALLBACK);
    expect(planFailureMessage(f(e, 'rewrite'), WINTER, null)).toBe('本月付費上限已用完。' + NO_FALLBACK);
  });

  it('(QA-T62-15i) (AC-T34-6) monthly_cap_reached with an amount keeps the sentence with the amount and no no-fallback sentence', () => {
    const e = { kind: 'paid_not_allowed', message: 'x', retryable: true, reason: 'monthly_cap_reached' } as const;
    expect(planFailureMessage(f(e, 'rewrite'), WINTER, 300)).toBe('本月付費上限 NT$300 已用完。');
  });
});
