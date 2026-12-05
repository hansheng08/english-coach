import { AnswerIdSchema, QuestionIdSchema } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createMockApi } from './mock';
import { createSupabaseApiClient } from './supabase';
import type { AudioUploadTarget, AuthLike, StorageErrorLike } from './supabase';
import { makeTestApiClient } from './test/fakes';

const USER_ID = '8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31';
const UPLOAD_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const QUESTION_ID = QuestionIdSchema.parse('7c9e6679-7425-40de-944b-e07fc1f90ae7');
const ANSWER_ID = AnswerIdSchema.parse('3b241101-e2bb-4255-8caf-4136c566a962');
const REQUEST = { uploadId: UPLOAD_ID, questionId: QUESTION_ID, kind: 'first' } as const;

const auth = (signedIn = true): AuthLike => ({
  getSession: () => Promise.resolve({ data: { session: signedIn ? { user: { id: USER_ID } } : null }, error: null }),
  signInWithPassword: () => Promise.resolve({ data: { session: null }, error: null }),
  signOut: () => Promise.resolve({ error: null }),
});

type UploadResult = { data: unknown; error: StorageErrorLike | null };
function fakeBucket(result: () => Promise<UploadResult>) {
  const upload = vi.fn<(path: string, body: ArrayBuffer, options: { contentType: string; upsert: boolean }) => Promise<UploadResult>>(() => result());
  const bucket: AudioUploadTarget = { upload };
  return { bucket, upload };
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });
const errorBody = (error: Record<string, unknown>) => ({ error: { retryable: false, ...error } });

function apiWith(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>, signedIn = true) {
  const fetchSpy = vi.fn((input: Parameters<typeof fetch>[0], init?: RequestInit) => fetchImpl(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init));
  const client = createSupabaseApiClient(auth(signedIn), { fetch: fetchSpy, getAccessToken: () => Promise.resolve('tok') }, { functionsUrl: 'https://x.test/api' });
  return { client, fetchSpy };
}

describe('uploadEveningAudio (supabase)', () => {
  const audio = new Uint8Array([1, 2, 3]).buffer;

  it('(AC-T37-30) (TC-13) uploads to <user_id>/evening/<uploadId>.webm as audio/webm without overwriting', async () => {
    const { bucket, upload } = fakeBucket(() => Promise.resolve({ data: {}, error: null }));
    const client = createSupabaseApiClient(auth(), undefined, { audioBucket: bucket });
    const r = await client.uploadEveningAudio(UPLOAD_ID, audio);
    expect(r).toEqual({ ok: true, value: null });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith(`${USER_ID}/evening/${UPLOAD_ID}.webm`, audio, { contentType: 'audio/webm', upsert: false });
  });

  it('(AC-T37-30) (TC-14) an existing object (HTTP 409, statusCode 409, or error Duplicate) counts as success; other failures are storage_failed', async () => {
    const existing: StorageErrorLike[] = [
      { message: 'exists', status: 409 },
      { message: 'exists', statusCode: '409' },
      { message: 'exists', statusCode: 409 },
      { message: 'The resource already exists', error: 'Duplicate' },
    ];
    for (const error of existing) {
      const { bucket } = fakeBucket(() => Promise.resolve({ data: null, error }));
      const r = await createSupabaseApiClient(auth(), undefined, { audioBucket: bucket }).uploadEveningAudio(UPLOAD_ID, audio);
      expect(r).toEqual({ ok: true, value: null });
    }
    const other = fakeBucket(() => Promise.resolve({ data: null, error: { message: 'boom', status: 500, statusCode: '500' } }));
    const a = await createSupabaseApiClient(auth(), undefined, { audioBucket: other.bucket }).uploadEveningAudio(UPLOAD_ID, audio);
    expect(!a.ok && a.error).toMatchObject({ kind: 'storage_failed', op: 'upload' });
    const thrown = fakeBucket(() => Promise.reject(new Error('network')));
    const b = await createSupabaseApiClient(auth(), undefined, { audioBucket: thrown.bucket }).uploadEveningAudio(UPLOAD_ID, audio);
    expect(!b.ok && b.error).toMatchObject({ kind: 'storage_failed', op: 'upload' });
  });

  it('(AC-T37-30) (TC-14) without a session it returns unauthenticated and never calls the bucket', async () => {
    const { bucket, upload } = fakeBucket(() => Promise.resolve({ data: {}, error: null }));
    const r = await createSupabaseApiClient(auth(false), undefined, { audioBucket: bucket }).uploadEveningAudio(UPLOAD_ID, audio);
    expect(!r.ok && r.error.kind).toBe('unauthenticated');
    expect(upload).not.toHaveBeenCalled();
  });
});

describe('submitEveningAnswer (supabase)', () => {
  it('(AC-T37-31) (TC-15) POSTs to /evening/answers with the bearer token and the JSON body, and parses the 200', async () => {
    const { client, fetchSpy } = apiWith(() => Promise.resolve(json(200, { answerId: ANSWER_ID, transcript: 'hello', extra: 1 })));
    const r = await client.submitEveningAnswer(REQUEST);
    expect(r).toEqual({ ok: true, value: { answerId: ANSWER_ID, transcript: 'hello' } });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(typeof url === 'string' ? url : '').toBe('https://x.test/api/evening/answers');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok');
    expect(JSON.parse(typeof init?.body === 'string' ? init.body : '')).toEqual(REQUEST);
  });

  it('(AC-T37-31) (TC-15) a 200 without transcript is internal', async () => {
    const { client } = apiWith(() => Promise.resolve(json(200, { answerId: ANSWER_ID })));
    const r = await client.submitEveningAnswer(REQUEST);
    expect(!r.ok && r.error.kind).toBe('internal');
  });

  it('(AC-T37-31) (TC-16) restores 409 with answerId as an answer conflict, 409 without as a card conflict, keeps validation issues, maps network errors', async () => {
    const withId = await apiWith(() => Promise.resolve(json(409, errorBody({ kind: 'conflict', message: 'x', answerId: ANSWER_ID })))).client.submitEveningAnswer(REQUEST);
    expect(!withId.ok && withId.error).toEqual({ kind: 'conflict', entity: 'answer', message: 'x', answerId: ANSWER_ID });
    const without = await apiWith(() => Promise.resolve(json(409, errorBody({ kind: 'conflict', message: 'x' })))).client.submitEveningAnswer(REQUEST);
    expect(!without.ok && without.error).toEqual({ kind: 'conflict', entity: 'card', message: 'x' });
    const issues = [{ path: 'audio', message: 'too long' }];
    const invalid = await apiWith(() => Promise.resolve(json(400, errorBody({ kind: 'validation', message: 'x', issues })))).client.submitEveningAnswer(REQUEST);
    expect(!invalid.ok && invalid.error).toMatchObject({ kind: 'validation', issues });
    const down = await apiWith(() => Promise.reject(new Error('offline'))).client.submitEveningAnswer(REQUEST);
    expect(!down.ok && down.error.kind).toBe('internal');
  });
});

describe('mock and test factory', () => {
  it('(AC-T37-32) (TC-17) the mock makes no network request and returns a fixed valid answer', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { client } = createMockApi('');
    const up = await client.uploadEveningAudio(UPLOAD_ID, new ArrayBuffer(1));
    const sent = await client.submitEveningAnswer(REQUEST);
    expect(up).toEqual({ ok: true, value: null });
    expect(sent.ok && AnswerIdSchema.safeParse(sent.value.answerId).success).toBe(true);
    expect(sent.ok && sent.value.transcript.length).toBeGreaterThan(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('(AC-T37-32) (TC-17) makeTestApiClient returns not stubbed by default and lets either method be overridden', async () => {
    const client = makeTestApiClient();
    const up = await client.uploadEveningAudio(UPLOAD_ID, new ArrayBuffer(1));
    const sent = await client.submitEveningAnswer(REQUEST);
    expect(!up.ok && up.error).toMatchObject({ kind: 'internal', message: expect.stringContaining('not stubbed: uploadEveningAudio') as string });
    expect(!sent.ok && sent.error).toMatchObject({ kind: 'internal', message: expect.stringContaining('not stubbed: submitEveningAnswer') as string });
    const overridden = makeTestApiClient({ uploadEveningAudio: () => Promise.resolve({ ok: true, value: null }) });
    expect((await overridden.uploadEveningAudio(UPLOAD_ID, new ArrayBuffer(1))).ok).toBe(true);
    const still = await overridden.submitEveningAnswer(REQUEST);
    expect(!still.ok && still.error.message).toContain('not stubbed: submitEveningAnswer');
  });

  it('(AC-T37-35) (TC-20) (AC-T37-36) (TC-21) (AC-T37-37) (TC-22) (AC-T37-38) (TC-23) (AC-T37-39) (TC-24) every client keeps both sides’ methods after the merge', () => {
    const clients = [
      makeTestApiClient(),
      createMockApi('').client,
      apiWith(() => Promise.resolve(json(200, {}))).client,
    ];
    for (const client of clients) {
      expect(typeof client.listCheckins).toBe('function');
      expect(typeof client.uploadEveningAudio).toBe('function');
      expect(typeof client.submitEveningAnswer).toBe('function');
    }
  });
});
