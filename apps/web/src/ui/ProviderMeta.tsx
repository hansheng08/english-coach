import type { LlmModelId, ProviderId, SttModelId } from '@english-coach/contracts';
import { MODEL_LABELS, PROVIDER_LABELS } from './provider-labels';

/**
 * 把 `meta` 的 ID 轉成「Gemini・Gemini 3.5 Flash-Lite」（AC-24、§5.9.4）。
 * 「（付費）」跟著供應商（`gemini-paid`），不跟模型；`model` 省略時只顯示供應商。
 */
export function providerMetaText(provider: ProviderId, model?: LlmModelId | SttModelId | null): string {
  const providerLabel = PROVIDER_LABELS[provider];
  return model === undefined || model === null ? providerLabel : `${providerLabel}・${MODEL_LABELS[model]}`;
}

export function ProviderMeta({ provider, model }: { readonly provider: ProviderId; readonly model?: LlmModelId | SttModelId | null }) {
  return <span>{providerMetaText(provider, model)}</span>;
}
