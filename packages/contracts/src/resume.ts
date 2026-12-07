// 履歷出題與上傳的契約（ARCHITECTURE §4.21、§5.8.6；T-036）。純函式、只 import zod 與同層檔案。
import { z } from 'zod';
import { LlmModelIdSchema, ProviderIdSchema, QuestionIdSchema, StoragePathSchema } from './ids.ts';

export const RESUME_CATEGORIES = ['intro', 'behavioral', 'technical'] as const;
export const ResumeCategorySchema = z.enum(RESUME_CATEGORIES);
export type ResumeCategory = z.infer<typeof ResumeCategorySchema>;

export const RESUME_QUESTIONS_MIN = 15;
export const RESUME_QUESTIONS_MAX = 20;
export const RESUME_CATEGORY_MIN = 3;
export const RESUME_FILENAME_MAX = 200;
/** `resume` bucket 的 `file_size_limit`（§4.12.1）：10 MB。 */
export const RESUME_FILE_MAX_BYTES = 10_485_760;

const HAN = /\p{Script=Han}/u;

/** 題目正規化（去重用）：小寫、只留字母與數字、空白收斂。 */
export function normalizeResumeQuestion(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const wordCount = (text: string): number => text.trim().split(/\s+/u).filter((w) => w !== '').length;

/** LLM 回的一題（snake_case，照 §5.8.6）。 */
export const ResumeQuestionSchema = z.object({
  category: ResumeCategorySchema,
  text: z
    .string()
    .refine((t) => {
      const n = wordCount(t);
      return n >= 5 && n <= 40;
    }, 'text must be 5 to 40 words')
    .refine((t) => !HAN.test(t), 'text must not contain Chinese'),
  cited_experience: z
    .string()
    .refine((t) => t.trim().length >= 1 && t.trim().length <= 200, 'cited_experience must be 1 to 200 characters'),
});
export type ResumeQuestion = z.infer<typeof ResumeQuestionSchema>;

/** 傳給 `generate` 的 schema：15～20 題、三類各 ≥ 3、正規化後不重複（adapter 重試 1 次即唯一的重試）。 */
export const ResumeQuestionsResponseSchema = z
  .object({ questions: z.array(ResumeQuestionSchema).min(RESUME_QUESTIONS_MIN).max(RESUME_QUESTIONS_MAX) })
  .superRefine((value, ctx) => {
    for (const category of RESUME_CATEGORIES) {
      if (value.questions.filter((q) => q.category === category).length < RESUME_CATEGORY_MIN) {
        ctx.addIssue({ code: 'custom', message: `need at least ${String(RESUME_CATEGORY_MIN)} ${category} questions`, path: ['questions'] });
      }
    }
    const seen = new Set<string>();
    value.questions.forEach((q, i) => {
      const key = normalizeResumeQuestion(q.text);
      if (seen.has(key)) ctx.addIssue({ code: 'custom', message: 'duplicate question', path: ['questions', i, 'text'] });
      seen.add(key);
    });
  });
export type ResumeQuestionsResponse = z.infer<typeof ResumeQuestionsResponseSchema>;

export const PiiCountsSchema = z
  .object({
    phone: z.number().int().nonnegative(),
    email: z.number().int().nonnegative(),
    address: z.number().int().nonnegative(),
  })
  .strict();
export type PiiCounts = z.infer<typeof PiiCountsSchema>;

const ALLOWED_EXTENSION = /\.(pdf|docx)$/i;
const isControl = (ch: string): boolean => {
  const code = ch.codePointAt(0) ?? 0;
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
};
const stripControl = (s: string): string => Array.from(s).filter((ch) => !isControl(ch)).join('');

/**
 * §4.21 的檔名清理：只取最後一個 `/` 或 `\` 之後、去控制字元、≤ 200 個字元（超出時保留副檔名）；
 * 清理後是空字串或副檔名不是 `.pdf`／`.docx`（大小寫不敏感）→ null。
 */
export function sanitizeResumeFilename(raw: string): string | null {
  const base = stripControl(raw.split(/[/\\]/u).pop() ?? '').trim();
  const match = ALLOWED_EXTENSION.exec(base);
  if (base === '' || match === null) return null;
  const chars = Array.from(base);
  if (chars.length <= RESUME_FILENAME_MAX) return base;
  const ext = match[0];
  const keep = chars.slice(0, RESUME_FILENAME_MAX - ext.length).join('');
  return `${keep}${ext}`;
}

const ResumeStoragePathSchema = StoragePathSchema.refine((p) => /^[^/]+\/resume\/[\w-]+\.(pdf|docx)$/.test(p), {
  message: 'storagePath must be <user_id>/resume/<name>.pdf or .docx',
});

/** `POST /resume` 的請求（§4.21）。`originalFilename` 先清理再驗證；伺服器另外檢查路徑屬於本人。 */
export const ResumeUploadSchema = z
  .object({
    storagePath: ResumeStoragePathSchema,
    redactedText: z.string().refine((t) => t.trim().length > 0, 'redactedText must not be empty'),
    originalFilename: z.preprocess(
      (v) => (typeof v === 'string' ? (sanitizeResumeFilename(v) ?? '') : v),
      z.string().min(1, 'originalFilename is empty or not a .pdf/.docx name').max(RESUME_FILENAME_MAX),
    ),
    piiRemoved: PiiCountsSchema,
  })
  .strict();
export type ResumeUpload = z.infer<typeof ResumeUploadSchema>;

/** 前端與 API 看到的一題履歷題。 */
export const ResumeQuestionRowSchema = z.object({
  id: QuestionIdSchema,
  category: ResumeCategorySchema,
  text: z.string(),
  citedExperience: z.string(),
});
export type ResumeQuestionRow = z.infer<typeof ResumeQuestionRowSchema>;

export const ResumeUploadResponseSchema = z.object({
  questions: z.array(ResumeQuestionRowSchema),
  meta: z.object({ llmModel: LlmModelIdSchema, provider: ProviderIdSchema }),
});
export type ResumeUploadResponse = z.infer<typeof ResumeUploadResponseSchema>;

export const ResumeDeleteResponseSchema = z.object({ deleted: z.literal(true) });
export type ResumeDeleteResponse = z.infer<typeof ResumeDeleteResponseSchema>;

/** `ApiClient.getResume()` 的結果：沒有履歷 → null。 */
export const ResumeViewSchema = z.object({
  fileName: z.string(),
  piiRemoved: PiiCountsSchema,
  uploadedAt: z.iso.datetime({ offset: true }),
  questions: z.array(ResumeQuestionRowSchema),
});
export type ResumeView = z.infer<typeof ResumeViewSchema>;
