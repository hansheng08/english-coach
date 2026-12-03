// QA 探針（T-062）：簡化版一句的對表與時段小標（noon.md §0b、home.md §2.3）。
import { NoonFallbackReasonFieldSchema } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { noonFallbackSentence, slotEyebrow } from './sentences';

const TABLE = {
  settings_read_failed: '今天題目是簡化版：讀不到你的設定。',
  usage_read_failed: '今天題目是簡化版：無法確認本月用量。',
  no_consent: '今天題目是簡化版：還沒同意使用付費供應商。',
  monthly_cap_reached: '今天題目是簡化版：本月付費上限已用完。',
  resolve_failed: '今天題目是簡化版：沒有可用的語言模型。',
  llm_batch_failed: '今天題目是簡化版：語言模型沒有回應。',
  unknown: '今天題目是簡化版：改用基本題型。',
} as const;

describe('T-062 QA: noonFallbackSentence and slotEyebrow (AC-T62-7, AC-T62-10)', () => {
  it('(QA-T62-16) (AC-T62-7) each reason maps to its own table sentence; all seven are distinct and none says 改用免費 or 重試', () => {
    for (const [reason, sentence] of Object.entries(TABLE)) {
      expect(noonFallbackSentence(reason as keyof typeof TABLE)).toBe(sentence);
    }
    const all = Object.keys(TABLE).map((r) => noonFallbackSentence(r as keyof typeof TABLE));
    expect(new Set(all).size).toBe(7);
    for (const s of all) {
      expect(s).not.toContain('改用免費');
      expect(s).not.toContain('重試');
    }
    expect(noonFallbackSentence(null)).toBeNull();
    expect(noonFallbackSentence(undefined)).toBeNull();
  });

  it('(QA-T62-17) (AC-T62-7) an unrecognised or empty server value parses to unknown and then reads 改用基本題型', () => {
    for (const raw of ['', 'something_new', 'LLM_BATCH_FAILED']) {
      const parsed = NoonFallbackReasonFieldSchema.safeParse(raw);
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(noonFallbackSentence(parsed.data)).toBe(TABLE.unknown);
    }
  });

  it('(QA-T62-18) (AC-T62-10) eyebrow follows the slot name and the custom start time; evening is 今晚', () => {
    const start = { morning: '06:05', noon: '11:45', evening: '19:30' };
    expect(slotEyebrow('morning', start)).toBe('早上 · 06:05');
    expect(slotEyebrow('noon', start)).toBe('中午 · 11:45');
    expect(slotEyebrow('evening', start)).toBe('今晚 · 19:30');
  });
});
