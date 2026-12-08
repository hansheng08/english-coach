import { describe, expect, it } from 'vitest';
import {
  PiiCountsSchema,
  ResumeQuestionSchema,
  ResumeQuestionsResponseSchema,
  ResumeUploadResponseSchema,
  ResumeUploadSchema,
  sanitizeResumeFilename,
  type ResumeCategory,
} from './resume.ts';

const USER = '00000000-0000-4000-8000-0000000000aa';

const q = (category: ResumeCategory, i: number) => ({
  category,
  text: `Tell me about your project number ${String(i)} in detail please`,
  cited_experience: `Project ${String(i)}`,
});
const questions = (counts: readonly [number, number, number]) => {
  const out: ReturnType<typeof q>[] = [];
  (['intro', 'behavioral', 'technical'] as const).forEach((c, k) => {
    for (let i = 0; i < (counts[k] ?? 0); i += 1) out.push(q(c, out.length));
  });
  return out;
};

const upload = (over: Record<string, unknown> = {}) => ({
  storagePath: `${USER}/resume/abc.pdf`,
  redactedText: 'Some resume text',
  originalFilename: 'resume.pdf',
  piiRemoved: { phone: 1, email: 0, address: 0 },
  ...over,
});
const firstPath = (r: ReturnType<typeof ResumeUploadSchema.safeParse>): string =>
  r.success ? '' : (r.error.issues[0]?.path.map(String).join('.') ?? '');

describe('resume contracts', () => {
  it('(AC-T36-1) (TC-2) 15～20 題、三類各 ≥ 3、題目規則與去重', () => {
    expect(ResumeQuestionsResponseSchema.safeParse({ questions: questions([5, 5, 5]) }).success).toBe(true);
    expect(ResumeQuestionsResponseSchema.safeParse({ questions: questions([5, 5, 4]) }).success).toBe(false); // 14 題
    expect(ResumeQuestionsResponseSchema.safeParse({ questions: questions([2, 7, 7]) }).success).toBe(false); // 一類 2 題
    expect(ResumeQuestionsResponseSchema.safeParse({ questions: questions([7, 7, 7]) }).success).toBe(false); // 21 題
    const withChinese = questions([5, 5, 5]);
    withChinese[0] = { ...q('intro', 0), text: 'Tell me about your 經歷 at the company today' };
    expect(ResumeQuestionsResponseSchema.safeParse({ questions: withChinese }).success).toBe(false);
    const dup = questions([5, 5, 5]);
    dup[1] = { ...q('intro', 1), text: 'TELL me about your project number 0 in detail please!' };
    expect(ResumeQuestionsResponseSchema.safeParse({ questions: dup }).success).toBe(false);
    expect(ResumeQuestionSchema.safeParse({ ...q('intro', 1), cited_experience: 'x'.repeat(201) }).success).toBe(false);
    expect(ResumeQuestionSchema.safeParse({ ...q('intro', 1), cited_experience: '  ' }).success).toBe(false);
    expect(ResumeQuestionSchema.safeParse({ ...q('intro', 1), text: 'Too short here' }).success).toBe(false);
  });

  it('(AC-T36-2) (TC-3) ResumeUploadSchema 的欄位路徑', () => {
    expect(ResumeUploadSchema.safeParse(upload()).success).toBe(true);
    expect(firstPath(ResumeUploadSchema.safeParse(upload({ storagePath: `${USER}/resume/a.txt` })))).toBe('storagePath');
    expect(firstPath(ResumeUploadSchema.safeParse(upload({ redactedText: '   ' })))).toBe('redactedText');
    expect(firstPath(ResumeUploadSchema.safeParse(upload({ originalFilename: '  ' })))).toBe('originalFilename');
    expect(firstPath(ResumeUploadSchema.safeParse(upload({ originalFilename: 'resume.txt' })))).toBe('originalFilename');
    expect(firstPath(ResumeUploadSchema.safeParse(upload({ piiRemoved: { phone: 0, address: 0 } })))).toBe('piiRemoved.email');
    expect(firstPath(ResumeUploadSchema.safeParse(upload({ piiRemoved: { phone: -1, email: 0, address: 0 } })))).toBe('piiRemoved.phone');
    expect(PiiCountsSchema.safeParse({ phone: 1.5, email: 0, address: 0 }).success).toBe(false);
  });

  it('(AC-T36-2) (TC-15) sanitizeResumeFilename', () => {
    expect(sanitizeResumeFilename('C:\\Users\\x\\陳小明-resume.pdf')).toBe('陳小明-resume.pdf');
    expect(sanitizeResumeFilename('a/b/c.DOCX')).toBe('c.DOCX');
    expect(sanitizeResumeFilename('re\u0000su\u0007me.pdf')).toBe('resume.pdf');
    const long = sanitizeResumeFilename(`${'a'.repeat(250)}.pdf`);
    expect(long?.length).toBe(200);
    expect(long?.endsWith('.pdf')).toBe(true);
    expect(sanitizeResumeFilename('   ')).toBeNull();
    expect(sanitizeResumeFilename('resume.txt')).toBeNull();
    expect(ResumeUploadSchema.parse(upload({ originalFilename: 'x/y/z.PDF' })).originalFilename).toBe('z.PDF');
  });

  it('(AC-T36-4) POST /resume 的回應帶題目與 meta', () => {
    const res = ResumeUploadResponseSchema.safeParse({
      questions: [{ id: '00000000-0000-4000-8000-000000000001', category: 'intro', text: 'Tell me about yourself please now', citedExperience: 'x' }],
      meta: { llmModel: 'gemini-3.5-flash-lite', provider: 'gemini' },
    });
    expect(res.success).toBe(true);
  });
});
