// POST /shadow/attempts 的契約（ARCHITECTURE §4.18、§4.18.1）。音訊常數與 parser 在 audio.ts，這裡不重複定義。
import { z } from 'zod';
import { PlanDateSchema, ProviderIdSchema } from './ids.ts';

/** multipart 的 `meta` 欄位（UTF-8 JSON 字串）。多餘的鍵（例如 userId）一律擋下，不採用 body 裡的 id。 */
export const ShadowAttemptMetaSchema = z
  .object({
    planDate: PlanDateSchema,
    itemIndex: z.number().int().min(0).max(4),
  })
  .strict();
export type ShadowAttemptMeta = z.infer<typeof ShadowAttemptMetaSchema>;

export const ShadowResultSchema = z.object({
  recognizedText: z.string(),
  accuracy: z.number().min(0).max(1),
  speedRatio: z.number().min(0),
  /** 只有「不評分」模式是 null；一般模式一定有值。 */
  pronScore: z.number().min(0).max(100).nullable(),
  /** §4.6：accuracy ≥ 0.8 且 speedRatio ≥ 0.7；pronScore 不影響。 */
  passed: z.boolean(),
  /** 'off'＝這次是「不評分」模式。 */
  scoring: z.enum(['azure', 'off']),
  meta: z.object({ sttProvider: ProviderIdSchema, pronProvider: ProviderIdSchema.nullable() }),
});
export type ShadowResult = z.infer<typeof ShadowResultSchema>;
