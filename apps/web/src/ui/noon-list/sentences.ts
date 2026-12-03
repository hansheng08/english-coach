import type { NoonFallbackReasonParsed, Slot, SlotStart } from '@english-coach/contracts';

// 簡化版一句與時段小標（`noon.md` §0b 對表、`home.md` §2.3）。

const REASONS: Readonly<Record<Exclude<NoonFallbackReasonParsed, null>, string>> = {
  settings_read_failed: '讀不到你的設定',
  usage_read_failed: '無法確認本月用量',
  no_consent: '還沒同意使用付費供應商',
  monthly_cap_reached: '本月付費上限已用完',
  resolve_failed: '沒有可用的語言模型',
  llm_batch_failed: '語言模型沒有回應',
  unknown: '改用基本題型',
};

/** 「今天題目是簡化版：{原因}。」；沒有原因（沒走簡化版）回 `null`。 */
export function noonFallbackSentence(reason: NoonFallbackReasonParsed | undefined): string | null {
  if (reason === undefined || reason === null) return null;
  return `今天題目是簡化版：${REASONS[reason]}。`;
}

const SLOT_NAMES: Readonly<Record<Slot, string>> = { morning: '早上', noon: '中午', evening: '今晚' };

/** 「中午 · 12:30」「早上 · 07:30」「今晚 · 21:00」：時間讀設定，不寫死。 */
export function slotEyebrow(slot: Slot, start: SlotStart): string {
  return `${SLOT_NAMES[slot]} · ${start[slot]}`;
}
