import { z } from 'zod';

/** = `question_category_check`（ARCHITECTURE §4.20）。 */
export const QUESTION_CATEGORIES = ['intro', 'behavioral', 'technical'] as const;

export const BankQuestionSchema = z.object({
  id: z.uuid(),
  category: z.enum(QUESTION_CATEGORIES),
  text: z.string(),
});

export const QuestionBankBatchSchema = z.object({
  batch: z.number().int().min(1),
  items: z.array(BankQuestionSchema),
});

export type BankQuestion = z.infer<typeof BankQuestionSchema>;
export type QuestionBankBatch = z.infer<typeof QuestionBankBatchSchema>;
