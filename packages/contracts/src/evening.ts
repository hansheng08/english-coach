// 晚上作答的診斷形狀（ARCHITECTURE §4.16.1）。存 evening_answer.diagnosis／upgrade_chunks；只檢查形狀，內容檢查在 _shared/ai/diagnose.ts。
import { z } from 'zod';
import { CardSchema, ChunkTextSchema } from './card.ts';
import { AnswerIdSchema, LlmModelIdSchema, QuestionIdSchema } from './ids.ts';

/** `audio` bucket 的 `file_size_limit`，也是 `POST /evening/answers` 讀回物件後的大小上限（§4.16.0、§5.7.2）。 */
export const EVENING_AUDIO_MAX_BYTES = 5_242_880;

/** `POST /evening/answers` 的請求（§4.16.0）：錄音已先上傳，`uploadId` 只當檔名；多的欄位去掉。 */
export const EveningAnswerRequestSchema = z.object({
  uploadId: z.uuid(),
  questionId: QuestionIdSchema,
  kind: z.enum(['first', 'no_script']),
});
export type EveningAnswerRequest = z.infer<typeof EveningAnswerRequestSchema>;

export const EveningAnswerResponseSchema = z.object({ answerId: AnswerIdSchema, transcript: z.string() });
export type EveningAnswerResponse = z.infer<typeof EveningAnswerResponseSchema>;

/** 標記的位置用「逐字稿的字序號」：[start, end)。 */
export const WordSpanSchema = z.object({ start: z.number().int().min(0), end: z.number().int().min(1) }).refine((s) => s.end > s.start);
export type WordSpan = z.infer<typeof WordSpanSchema>;

export const DIAGNOSIS_MARK_TYPES = ['grammar', 'filler', 'plain'] as const;
export const DiagnosisMarkSchema = z.object({
  type: z.enum(DIAGNOSIS_MARK_TYPES),
  span: WordSpanSchema,
  suggestion: z.string().nullable(),
});
export type DiagnosisMark = z.infer<typeof DiagnosisMarkSchema>;

export const SeniorSentenceSchema = z.object({
  text: z.string().min(1),
  source: WordSpanSchema.nullable(),
});
export type SeniorSentence = z.infer<typeof SeniorSentenceSchema>;

export const UpgradeChunkSchema = z.object({
  chunk: ChunkTextSchema,
  meaning_zh: z.string(),
  example_en: z.string(),
  senior_index: z.number().int().min(0),
});
export type UpgradeChunk = z.infer<typeof UpgradeChunkSchema>;

/** 贅詞「候選」詞組與判斷依據（§4.23.2、§4.23.5）。值只在這裡定義一次。 */
export const FILLER_CANDIDATE_PHRASES = [
  'like',
  'so',
  'you know',
  'i mean',
  'well',
  'actually',
  'basically',
  'kind of',
  'sort of',
  'right',
  'okay',
] as const;
export const FILLER_BASES = ['punctuation_and_gaps', 'punctuation_only', 'gaps_only', 'none'] as const;
export type FillerCandidatePhrase = (typeof FILLER_CANDIDATE_PHRASES)[number];
export type FillerBasis = (typeof FILLER_BASES)[number];

export const FillerCandidatesSchema = z
  .object({
    rules: z.literal('filler-rules-v1'),
    basis: z.enum(FILLER_BASES),
    count: z.number().int().min(0),
    items: z.array(z.object({ phrase: z.enum(FILLER_CANDIDATE_PHRASES), span: WordSpanSchema })).max(1000),
  })
  .refine((v) => v.count === v.items.length, { path: ['count'], message: 'count must equal items.length' });
export type FillerCandidates = z.infer<typeof FillerCandidatesSchema>;

export const DiagnosisStatsSchema = z.object({
  pause_count: z.number().int().min(0),
  filler_count: z.number().int().min(0),
  wpm: z.number().min(0),
});

export const DiagnosisSchema = z.object({
  marks: z.array(DiagnosisMarkSchema).max(60),
  senior: z.array(SeniorSentenceSchema).min(1).max(40),
  upgrade_chunks: z.array(UpgradeChunkSchema).min(3).max(5),
  stats: DiagnosisStatsSchema,
});
export type Diagnosis = z.infer<typeof DiagnosisSchema>;

/** 寫進 evening_answer.diagnosis jsonb 的形狀（§4.23.5）；API 回應不帶 filler_candidates。 */
export const StoredDiagnosisSchema = DiagnosisSchema.omit({ upgrade_chunks: true, stats: true }).extend({
  stats: DiagnosisStatsSchema.extend({ filler_candidates: FillerCandidatesSchema }),
});
export type StoredDiagnosis = z.infer<typeof StoredDiagnosisSchema>;

/** chunk 命中（§4.16.6 第 4 點）；形狀與 domain 的 `ChunkHit` 相同（contracts 不能 import domain，測試驗欄位一致）。 */
export const ChunkHitSchema = z.object({
  target: z.string().min(1),
  level: z.enum(['full', 'partial', 'none']),
  matchedText: z.string().nullable(),
});
export type ChunkHitEntry = z.infer<typeof ChunkHitSchema>;

/** `POST /evening/answers/:id/chunks` 的回應（§4.16.6 第 4 點）。 */
export const ChunkHitsSchema = z.object({
  answerId: AnswerIdSchema,
  kind: z.enum(['first', 'no_script']),
  hits: z.array(ChunkHitSchema),
  score: z.number().int().min(0),
  targetCount: z.number().int().min(0),
  fullHitCount: z.number().int().min(0),
});
export type ChunkHits = z.infer<typeof ChunkHitsSchema>;

/** `POST /evening/upgrade` 的請求（§4.16.6 第 1 點、§5.1）：`chunkIndexes` 是首答 `upgrade_chunks` 的索引（0 起算），可為空。 */
export const EveningUpgradeRequestSchema = z.strictObject({
  answerId: AnswerIdSchema,
  chunkIndexes: z.array(z.number().int()),
});
export type EveningUpgradeRequest = z.infer<typeof EveningUpgradeRequestSchema>;

/** `POST /evening/upgrade` 的回應：`items` 依索引遞增；不帶 `selected_upgrade_indexes`。 */
export const EveningUpgradeResponseSchema = z.strictObject({
  answerId: AnswerIdSchema,
  items: z.array(z.strictObject({ index: z.number().int().min(0), card: CardSchema, alreadyCollected: z.boolean() })),
});
export type EveningUpgradeResponse = z.infer<typeof EveningUpgradeResponseSchema>;

/** `POST /evening/answers/:id/diagnose` 的完整回應（§4.16.1）。 */
export const DiagnoseResponseSchema = z.object({
  answerId: AnswerIdSchema,
  transcript: z.string(),
  words: z.array(z.string()),
  diagnosis: DiagnosisSchema,
  meta: z.object({ llmModel: LlmModelIdSchema }),
});
export type DiagnoseResponse = z.infer<typeof DiagnoseResponseSchema>;

/**
 * `POST /retry/:answerId` 的回應（§4.16.3 重做表、§5.1）：以 `step` 區分。
 * `upload` 成功回 `stt` 的形狀（重做的是同一件事），所以沒有 `upload` 這個分支。
 */
export const RetryResponseSchema = z.discriminatedUnion('step', [
  z.object({ step: z.literal('stt'), result: EveningAnswerResponseSchema }),
  z.object({ step: z.literal('diagnose'), result: DiagnoseResponseSchema }),
  z.object({ step: z.literal('chunks'), result: ChunkHitsSchema }),
]);
export type RetryResponse = z.infer<typeof RetryResponseSchema>;
