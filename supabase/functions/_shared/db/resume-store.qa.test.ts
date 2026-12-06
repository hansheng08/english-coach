// QA adversarial probe for T-036 ResumeStore (AC-T36-4, ARCH §5.8.6: every question keeps its cited_experience).
import { StoragePathSchema, UserIdSchema } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { resumeStoreFrom } from './resume-store.ts';
import { makeTestResumeDbClient } from './test/fakes.ts';

const USER = UserIdSchema.parse('00000000-0000-4000-8000-0000000000aa');
const ID1 = '00000000-0000-4000-8000-000000000001';

describe('QA T-036 ResumeStore', () => {
  it('(QA-T36-9) replace sends each question with category, text and cited_experience (AC-T36-4)', async () => {
    let sent: Readonly<Record<string, unknown>> = {};
    const store = resumeStoreFrom(
      makeTestResumeDbClient({
        rpc: (_fn, args) => {
          sent = args;
          return Promise.resolve({ data: [ID1], error: null });
        },
      }),
      USER,
    );
    const r = await store.replace({
      storagePath: StoragePathSchema.parse(`${USER}/resume/abc.pdf`),
      fileName: 'resume.pdf',
      piiRemoved: { phone: 0, email: 0, address: 0 },
      redactedText: 'text',
      questions: [{ category: 'behavioral', text: 'Tell me about a hard team conflict', cited_experience: 'Led ACME tool team' }],
    });
    expect(r.ok).toBe(true);
    expect(sent['p_questions']).toEqual([{ category: 'behavioral', text: 'Tell me about a hard team conflict', cited_experience: 'Led ACME tool team' }]);
  });

  it('(QA-T36-19) removeFile: statusCode 404 alone means the object is already gone, whatever the message (AC-T36-19)', async () => {
    const store = resumeStoreFrom(makeTestResumeDbClient({ removeFile: () => Promise.resolve({ error: { message: 'gone', statusCode: '404' } }) }), USER);
    expect((await store.removeFile(`${USER}/resume/abc.pdf`)).ok).toBe(true);
    const other = resumeStoreFrom(makeTestResumeDbClient({ removeFile: () => Promise.resolve({ error: { message: 'Bad request', statusCode: '400' } }) }), USER);
    expect(await other.removeFile(`${USER}/resume/abc.pdf`)).toEqual({ ok: false, error: { kind: 'storage_failed', op: 'delete', message: 'storage delete failed' } });
  });
});
