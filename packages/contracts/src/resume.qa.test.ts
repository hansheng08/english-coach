// QA adversarial probes for T-036 contracts (expected results from ARCH §4.21, §5.8.6 and T-036 AC-T36-1/2 only).
import { describe, expect, it } from 'vitest';
import { PiiCountsSchema, ResumeQuestionSchema, ResumeUploadSchema, sanitizeResumeFilename } from './resume.ts';

const USER = '00000000-0000-4000-8000-0000000000aa';
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${String(i)}`).join(' ');
const upload = (over: Record<string, unknown> = {}) => ({
  storagePath: `${USER}/resume/abc.pdf`,
  redactedText: 'Some resume text',
  originalFilename: 'resume.pdf',
  piiRemoved: { phone: 1, email: 0, address: 0 },
  ...over,
});
const paths = (r: ReturnType<typeof ResumeUploadSchema.safeParse>): string[] =>
  r.success ? [] : r.error.issues.map((i) => i.path.map(String).join('.'));

describe('QA T-036 contracts', () => {
  it('(QA-T36-1) question text is exactly 5 to 40 words: 4 and 41 fail, 5 and 40 pass (AC-T36-1)', () => {
    const q = (text: string) => ResumeQuestionSchema.safeParse({ category: 'intro', text, cited_experience: 'x' }).success;
    expect([q(words(4)), q(words(5)), q(words(40)), q(words(41))]).toEqual([false, true, true, false]);
  });

  it('(QA-T36-2) piiRemoved counts must be non-negative integers and only the three keys (AC-T36-2, ARCH §4.21 strict)', () => {
    expect(paths(ResumeUploadSchema.safeParse(upload({ piiRemoved: { phone: 0, email: 1.5, address: 0 } })))).toEqual(['piiRemoved.email']);
    expect(PiiCountsSchema.safeParse({ phone: 0, email: 0, address: 0, name: 1 }).success).toBe(false);
    expect(ResumeUploadSchema.safeParse(upload({ rawText: 'x' })).success).toBe(false);
  });

  it('(QA-T36-3) storagePath must be in the resume/ folder (AC-T36-2)', () => {
    expect(paths(ResumeUploadSchema.safeParse(upload({ storagePath: `${USER}/audio/abc.pdf` })))).toEqual(['storagePath']);
  });

  it('(QA-T36-4) sanitize drops C1 control characters too (ARCH §4.21 point 1)', () => {
    expect(sanitizeResumeFilename('My\u0085Res\u009bume.pdf')).toBe('MyResume.pdf');
  });

  it('(QA-T36-5) sanitize truncates by characters, never splitting a character, and keeps the extension (ARCH §4.21 point 2)', () => {
    const out = sanitizeResumeFilename(`${'\u{1F600}'.repeat(250)}.pdf`) ?? '';
    expect(Array.from(out)).toHaveLength(200);
    expect(out.endsWith('.pdf')).toBe(true);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(out)).toBe(false);
    expect(Array.from(out).slice(0, 196).every((c) => c === '\u{1F600}')).toBe(true);
  });
});
