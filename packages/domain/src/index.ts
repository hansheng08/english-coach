export { DOMAIN_PACKAGE_NAME } from './package-info.ts';
export { addDays, daysBetween, toTaipeiPlanDate } from './taipei-date.ts';
export { slotAt, slotWindow, taipeiMinuteOfDay } from './slots.ts';
export { dayAllOpened, slotDayStatus, streakDays, weeklyCompletedDays } from './checkin-days.ts';
export type { SlotDayStatus } from './checkin-days.ts';
export { forgotIntervalDays, nextSrsStep, srsIntervalDays } from './srs.ts';
export type { SrsStep } from './srs.ts';
export { PAUSE_THRESHOLD_MS, computeSpeechMetrics, speechDurationMs } from './speech-metrics.ts';
export type { EveningSpeechMetrics, FillerRulesConfig, SpeechMetrics } from './speech-metrics.ts';
export { FILLER_RULES_VERSION, SHORT_PAUSE_THRESHOLD_MS, analyzeFillers } from './filler-rules.ts';
export type { FillerAnalysis, FillerGapMode } from './filler-rules.ts';
export { applyReview, markMastered } from './card-state.ts';
export type { ReviewOutcome } from './card-state.ts';
export { categoryTryOrder, decideNewsCategory, plannedCategory } from './news-rotation.ts';
export type { NewsCategoryDecision, RotationOrder } from './news-rotation.ts';
export { normalizeWords } from './words.ts';
export { chunkKey } from './chunk-key.ts';
export { checkChunk, checkExampleEn, checkMeaningZh, checkSynonyms, toChunkText } from './text-rules.ts';
export { mulberry32, sampleWithSeed, seedFromString } from './prng.ts';
export { detectChunkHits, normalizeChunkWords, scoreChunkHits } from './chunk-hit.ts';
export type { ChunkHit, ChunkHitLevel } from './chunk-hit.ts';
export { SHADOW_MIN_ACCURACY, SHADOW_MIN_SPEED_RATIO, canUnlock, diffWords, maskWords, scoreShadowAttempt } from './shadowing.ts';
export type { ShadowScore, WordDiff, WordDiffKind } from './shadowing.ts';
export { buildNoonItem, recallPrompt, selectNoonMode, shuffleBlocks } from './noon.ts';
export type { NoonCardFields, NoonCardInput, NoonMode } from './noon.ts';
export { selectDailyCards, selectEveningHintChunks, selectShadowSentences, selectTonightQuestion } from './plan.ts';
export type {
  CardCandidate,
  DailyCardSelection,
  QuestionCandidate,
  ReviewedTodayCard,
  ReviewingFallbackCard,
  SeedCandidate,
  ShadowSentence,
  ShadowSentenceCandidate,
} from './plan.ts';
