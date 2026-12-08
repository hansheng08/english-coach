import { err, ok, TtsSettingsSchema } from '@english-coach/contracts';
import { makeTestPlanStore, makeTestTtsStore } from '../../db/test/fakes.ts';
import type { PlanDeps } from '../prepare.ts';
import { toPlanLlmFailure } from '../prepare-noon.ts';

/**
 * 測試用 PlanDeps（ARCHITECTURE §5.1.1）：`store` 是全部回 not stubbed 的 `makeTestPlanStore()`；`llm` 是 `not_configured`（帶 `resolve` 階段，T-025b）；
 * `tts` 是 `not_configured`、`ttsStore` 是全部回 not stubbed 的 `makeTestTtsStore()`、`ttsVoice` 是設定的預設語音；
 * `fetch` reject `not stubbed: fetch`；`now` 固定 2026-11-28T00:00:00Z；`log` 不輸出。
 */
export function makeTestPlanDeps(overrides?: Partial<PlanDeps>): PlanDeps {
  return {
    store: makeTestPlanStore(),
    llm: err(toPlanLlmFailure('resolve', { kind: 'not_configured', provider: 'gemini', capability: 'llm', message: 'not stubbed: llm' })),
    tts: err({ kind: 'not_configured', provider: 'azure-speech', capability: 'tts', message: 'not stubbed: tts' }),
    ttsVoice: TtsSettingsSchema.parse({}).voice,
    ttsStore: makeTestTtsStore(),
    recordCall: () => Promise.resolve(ok(null)),
    fetch: () => Promise.reject(new Error('not stubbed: fetch')),
    now: () => new Date('2026-11-28T00:00:00Z'),
    log: () => undefined,
    logLine: () => undefined,
    ...overrides,
  };
}
