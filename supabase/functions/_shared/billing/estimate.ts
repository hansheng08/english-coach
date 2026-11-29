import {
  LLM_PRICE_USD_PER_MILLION,
  STT_PRICE_USD_PER_MILLION,
  USD_TO_NTD,
  type Capability,
  type ProviderErrorKind,
  type Tier,
  type TokenPriceUsd,
} from '@english-coach/contracts';

/** `ProviderCallRecord` 的結構子集（不 import db，避免循環）。 */
type ProviderCallRecord = {
  readonly capability: Capability;
  readonly model: string | null;
  readonly tier: Tier;
  readonly errorKind: ProviderErrorKind | null;
  readonly inputTokens?: number | null;
  readonly outputTokens?: number | null;
};

/** 沒有 usage 的付費呼叫的保守底（ARCHITECTURE §4.15.6）。 */
export const PAID_NO_USAGE_COST_NTD = 1;

function priceOf(r: ProviderCallRecord): TokenPriceUsd | null {
  if (r.model === null) return null;
  switch (r.capability) {
    case 'llm':
      return (LLM_PRICE_USD_PER_MILLION as Readonly<Record<string, TokenPriceUsd | undefined>>)[r.model] ?? null;
    case 'stt':
      return (STT_PRICE_USD_PER_MILLION as Readonly<Record<string, TokenPriceUsd | undefined>>)[r.model] ?? null;
    case 'pronunciation':
    case 'tts':
      return null;
    default: {
      const unreachable: never = r.capability;
      return unreachable;
    }
  }
}

/**
 * 一次呼叫的估算費用（新台幣整數元）：免費 0；付費有 usage 照單價表與 `USD_TO_NTD` 無條件進位；
 * 付費沒有 usage（或沒有單價）→ 1。請求沒送出（`not_configured`、`paid_not_allowed`）→ 0。
 */
export function estimateCostNtd(r: ProviderCallRecord): number {
  if (r.tier === 'free') return 0;
  if (r.errorKind === 'not_configured' || r.errorKind === 'paid_not_allowed') return 0;
  const price = priceOf(r);
  const input = r.inputTokens ?? null;
  const output = r.outputTokens ?? null;
  if (input === null || output === null || price === null) return PAID_NO_USAGE_COST_NTD;
  const usd = (input * price.inputPerMillion + output * price.outputPerMillion) / 1_000_000;
  return Math.ceil(usd * USD_TO_NTD);
}
