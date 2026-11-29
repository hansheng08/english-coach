// 付費用量估算用的常數（ARCHITECTURE §4.15.6、ADR-019 決定 4）：單價表與匯率；變更時只改這裡。
import type { LlmModelId, SttModelId } from './ids.ts';

/** 匯率（Hansheng 2026-11-28 決定）。要改只改這個常數。 */
export const USD_TO_NTD = 35;

/** 美元／百萬 token（輸入、輸出；輸出含思考 token，與 §5.4 的 usage 定義一致）。 */
export type TokenPriceUsd = { readonly inputPerMillion: number; readonly outputPerMillion: number };

/** 付費供應商的 LLM 單價表（引自官方定價頁；估算用，實際費用以供應商帳單為準）。 */
export const LLM_PRICE_USD_PER_MILLION: Readonly<Record<LlmModelId, TokenPriceUsd>> = {
  'gemini-3.5-flash-lite': { inputPerMillion: 0.1, outputPerMillion: 0.4 },
  'gemini-3.8-flash': { inputPerMillion: 0.3, outputPerMillion: 2.5 },
  'gemini-3.1-flash-lite': { inputPerMillion: 0.1, outputPerMillion: 0.4 },
};

/** 付費 STT（Gemini 轉錄）的單價表；其他 STT 模型沒有 token 單價，付費時走「沒有 usage」的保守底。 */
export const STT_PRICE_USD_PER_MILLION: Readonly<Partial<Record<SttModelId, TokenPriceUsd>>> = {
  'gemini-3.5-transcribe': { inputPerMillion: 1, outputPerMillion: 2.5 },
};
