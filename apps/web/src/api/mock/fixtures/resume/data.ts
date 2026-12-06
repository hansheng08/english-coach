// mock 模式的履歷假資料（只有示範用的虛構題目，不含任何真的履歷或新聞內容）。
import { QuestionIdSchema, ResumeViewSchema } from '@english-coach/contracts';
import type { ResumeCategory, ResumeQuestionRow, ResumeView } from '@english-coach/contracts';

const CATEGORIES: readonly ResumeCategory[] = ['intro', 'behavioral', 'technical'];

/** 15 題（三類各 5 題），id 固定，引用的經歷是虛構的。 */
export function mockResumeQuestions(): ResumeQuestionRow[] {
  return CATEGORIES.flatMap((category, k) =>
    Array.from({ length: 5 }, (_, i): ResumeQuestionRow => {
      const n = k * 5 + i + 1;
      return {
        id: QuestionIdSchema.parse(`00000000-0000-4000-8000-0000000036${String(n).padStart(2, '0')}`),
        category,
        text: `Mock question ${String(n)}: tell me about your work on this project in detail`,
        citedExperience: `Mock experience ${String(n)}`,
      };
    }),
  );
}

export const MOCK_RESUME_FILE_NAME = 'resume.pdf';

/** `?resume=has` 一開始就有的履歷。 */
export function mockResumeView(now: Date): ResumeView {
  return ResumeViewSchema.parse({
    fileName: MOCK_RESUME_FILE_NAME,
    piiRemoved: { phone: 2, email: 1, address: 0 },
    uploadedAt: now.toISOString(),
    questions: mockResumeQuestions(),
  });
}

/** `?resume=` 的值：沒有帶就是「還沒有履歷」；`has` 一開始就有；`fail`、`storage-fail`、`delete-fail` 讓對應的步驟失敗。 */
export const MOCK_RESUME_VARIANTS = ['has', 'fail', 'storage-fail', 'delete-fail'] as const;
export type MockResumeVariant = (typeof MOCK_RESUME_VARIANTS)[number];

export function resumeVariantOf(search: string): MockResumeVariant | null {
  const raw = new URLSearchParams(search).get('resume');
  return MOCK_RESUME_VARIANTS.find((v) => v === raw) ?? null;
}
