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

  it('(QA-T62-15) (AC-T62-11) every other kind (including paid_not_allowed and validation) is the unexpected sentence; all 18 kinds return a non-empty string', () => {
    const locked = new Set(['plan_not_ready', 'db_failed', 'internal', 'timeout', 'news_unavailable', 'quota_exhausted']);
    for (const kind of APP_ERROR_KINDS) {
      const msg = planFailureMessage(f({ kind, message: 'x', retryable: false }, 'rewrite', 10), WINTER);
      expect(msg.length).toBeGreaterThan(0);
      if (!locked.has(kind)) expect(msg, kind).toBe('發生未預期的錯誤。');
    }
    expect(planFailureMessage(f({ kind: 'paid_not_allowed', message: 'x', retryable: true, reason: 'monthly_cap_reached' }, 'rewrite'))).toBe('發生未預期的錯誤。');
    expect(planFailureMessage(f({ kind: 'news_unavailable', message: 'x', retryable: true }, 'news'))).toBe('AI、軟體工程、半導體產業三類都沒有新文章，也沒有還沒讀過的舊文章。');
  });
});
