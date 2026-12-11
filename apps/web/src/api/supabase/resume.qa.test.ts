// QA adversarial probes for T-036 ApiClient resume methods (AC-T36-8/9/10, ARCH §4.21).
import { StoragePathSchema } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createSupabaseApiClient } from './index';
import type { AuthLike, ResumeBucketTarget } from './index';

const USER_ID = '8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31';
const FUNCTIONS = 'https://qa.test/functions/v1/api';
const REST = 'https://qa.test/rest/v1';
const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const urlOf = (input: string | URL | Request) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

function client(respond: (url: string) => Response, bucket?: ResumeBucketTarget) {
  const fetchFake = vi.fn<typeof globalThis.fetch>((input) => Promise.resolve(respond(urlOf(input))));
  const auth: AuthLike = {
    getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: USER_ID, email: 'a@example.com' } } }, error: null })),
    signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  };
  const c = createSupabaseApiClient(
    auth,
    { fetch: fetchFake, getAccessToken: () => Promise.resolve('fake-token') },
    { functionsUrl: FUNCTIONS, restUrl: REST, publishableKey: 'pk-fake', ...(bucket === undefined ? {} : { resumeBucket: bucket }) },
  );
  return { c, fetchFake };
}

describe('QA T-036 supabase ApiClient resume', () => {
  it('(QA-T36-14) removeResumeFile: an error answer from Storage (not a throw) is storage_failed delete', async () => {
    const bucket: ResumeBucketTarget = {
      upload: () => Promise.resolve({ data: {}, error: null }),
      remove: () => Promise.resolve({ data: null, error: { message: 'boom' } }),
    };
    const r = await client(() => json(200, {}), bucket).c.removeResumeFile(StoragePathSchema.parse(`${USER_ID}/resume/abc.pdf`));
    expect(!r.ok && r.error).toMatchObject({ kind: 'storage_failed', op: 'delete' });
  });

  it('(QA-T36-15) getResume: a row with bad pii_removed is an error, not a resume (ARCH §4.21 counts are non-negative integers)', async () => {
    const { c } = client((url) =>
      url.includes('/resume?')
        ? json(200, [{ file_name: 'resume.pdf', pii_removed: { phone: -1, email: 0, address: 0 }, uploaded_at: '2026-12-03T04:00:00+00:00' }])
        : json(200, []),
    );
    const r = await c.getResume();
    expect(r.ok).toBe(false);
  });

  it('(QA-T36-16) createResume sends the cleaned basename, never a path from File.name (AC-T36-10)', async () => {
    const { c, fetchFake } = client(() => json(200, { questions: [], meta: { llmModel: 'gemini-3.5-flash-lite', provider: 'gemini' } }));
    await c.createResume({
      storagePath: StoragePathSchema.parse(`${USER_ID}/resume/abc.pdf`),
      redactedText: 'redacted text',
      originalFilename: 'C:\\Users\\jane\\My Resume.pdf',
      piiRemoved: { phone: 0, email: 0, address: 0 },
    });
    const sent = fetchFake.mock.calls[0]?.[1]?.body;
    const b = JSON.parse(typeof sent === 'string' ? sent : '{}') as Record<string, unknown>;
    expect(b['originalFilename']).toBe('My Resume.pdf');
  });
});
