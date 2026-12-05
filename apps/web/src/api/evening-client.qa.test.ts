import { ok } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';

// QA probe for T-037b TechLead 決定 8 (ARCHITECTURE §4.12.1, §4.16.0): createApi injects supabase.storage.from('audio') as the upload bucket.

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UPLOAD_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const buckets = vi.hoisted(() => ({ uploads: [] as { bucket: string; path: string; options: unknown }[], opened: [] as string[] }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: 'qa-token-qa-token', user: { id: USER_ID } } }, error: null }),
      signInWithOtp: () => Promise.resolve({ data: {}, error: null }),
      signOut: () => Promise.resolve({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
    storage: {
      from: (bucket: string) => {
        buckets.opened.push(bucket);
        return {
          upload: (path: string, _body: ArrayBuffer, options: unknown) => {
            buckets.uploads.push({ bucket, path, options });
            return Promise.resolve({ data: { path }, error: null });
          },
          createSignedUrl: () => Promise.resolve({ data: null, error: { message: 'qa' } }),
        };
      },
    },
  }),
}));

describe('T-037b QA createApi composition', () => {
  it('(QA-T37B-7) (AC-T37-30) createApi uploads evening audio to the audio bucket at <user_id>/evening/<uploadId>.webm', async () => {
    const { createApi } = await import('./supabase/index');
    const { client } = createApi();
    const r = await client.uploadEveningAudio(UPLOAD_ID, new Uint8Array([1]).buffer);
    expect(r).toEqual(ok(null));
    expect(buckets.opened).toContain('audio');
    expect(buckets.uploads).toEqual([
      { bucket: 'audio', path: `${USER_ID}/evening/${UPLOAD_ID}.webm`, options: { contentType: 'audio/webm', upsert: false } },
    ]);
  });
});
