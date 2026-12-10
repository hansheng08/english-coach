import { AnswerIdSchema, err, ok, QuestionIdSchema } from '@english-coach/contracts';
import type { AppError } from '@english-coach/contracts';
import { describe, expect, it, vi } from 'vitest';
import { openPendingRecordingStore } from '../storage/pending-recordings';
import type { PendingRecording, PendingRecordingStore, StoreError } from '../storage/pending-recordings';
import { createFakeIdb } from '../storage/test/fake-idb';
import { submitEveningRecording } from './evening-submit';
import type { EveningSubmitDeps } from './evening-submit';

const UPLOAD_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const QUESTION_ID = QuestionIdSchema.parse('7c9e6679-7425-40de-944b-e07fc1f90ae7');
const ANSWER_ID = AnswerIdSchema.parse('3b241101-e2bb-4255-8caf-4136c566a962');

const recording = (meta: PendingRecording['meta'] = { questionId: QUESTION_ID, kind: 'first' }): PendingRecording => ({
  id: UPLOAD_ID,
  kind: 'evening',
  mime: 'audio/webm',
  durationMs: 1000,
  createdAt: '2026-12-03T12:00:00.000Z',
  audio: new Uint8Array([1, 2, 3]).buffer,
  meta,
});

async function setup(opts: { meta?: PendingRecording['meta']; seed?: boolean; store?: Partial<PendingRecordingStore> } = {}) {
  const opened = await openPendingRecordingStore(createFakeIdb());
  if (!opened.ok) throw new Error('store');
  const real = opened.value;
  if (opts.seed !== false) await real.put(recording(opts.meta));
  const store: PendingRecordingStore = { ...real, ...opts.store };
  const calls: string[] = [];
  const upload = vi.fn<EveningSubmitDeps['uploadEveningAudio']>(() => {
    calls.push('upload');
    return Promise.resolve(ok(null));
  });
  const submit = vi.fn<EveningSubmitDeps['submitEveningAnswer']>(() => {
    calls.push('submit');
    return Promise.resolve(ok({ answerId: ANSWER_ID, transcript: 'hello' }));
  });
  const deps: EveningSubmitDeps = { store, uploadEveningAudio: upload, submitEveningAnswer: submit };
  return { deps, real, upload, submit, calls };
}

const storeFailure: StoreError = { reason: 'failed', message: 'x' };

describe('submitEveningRecording', () => {
  it('(AC-T37-33) (TC-18) 200: uploads first, submits with the recording id, stores the answerId and deletes the recording', async () => {
    const t = await setup();
    const r = await submitEveningRecording(t.deps, UPLOAD_ID);
    expect(r).toEqual({ kind: 'transcribed', answerId: ANSWER_ID, transcript: 'hello' });
    expect(t.calls).toEqual(['upload', 'submit']);
    expect(t.upload.mock.calls[0]?.[0]).toBe(UPLOAD_ID);
    expect([...new Uint8Array(t.upload.mock.calls[0]?.[1] ?? new ArrayBuffer(0))]).toEqual([1, 2, 3]);
    expect(t.submit).toHaveBeenCalledWith({ uploadId: UPLOAD_ID, questionId: QUESTION_ID, kind: 'first' });
    const left = await t.real.get(UPLOAD_ID);
    expect(left.ok && left.value).toBeNull();
  });

  it('(AC-T37-33) (TC-18) 409 with answerId: writes it into meta, keeps the recording and returns needs_retry', async () => {
    const t = await setup();
    t.submit.mockResolvedValueOnce(err({ kind: 'conflict', entity: 'answer', message: 'x', answerId: ANSWER_ID }));
    const r = await submitEveningRecording(t.deps, UPLOAD_ID);
    expect(r).toEqual({ kind: 'needs_retry', answerId: ANSWER_ID });
    const left = await t.real.get(UPLOAD_ID);
    expect(left.ok && left.value?.meta).toEqual({ questionId: QUESTION_ID, kind: 'first', answerId: ANSWER_ID });
  });

  it('(AC-T37-33) (TC-18) a recording whose meta already has an answerId is neither uploaded nor submitted', async () => {
    const t = await setup({ meta: { questionId: QUESTION_ID, kind: 'first', answerId: ANSWER_ID } });
    const r = await submitEveningRecording(t.deps, UPLOAD_ID);
    expect(r).toEqual({ kind: 'needs_retry', answerId: ANSWER_ID });
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.submit).not.toHaveBeenCalled();
  });

  it('(AC-T37-33) (TC-19) upload failure → failed, the endpoint is not called, the recording stays', async () => {
    const t = await setup();
    const error: AppError = { kind: 'storage_failed', op: 'upload', message: 'x' };
    t.upload.mockResolvedValueOnce(err(error));
    const r = await submitEveningRecording(t.deps, UPLOAD_ID);
    expect(r).toEqual({ kind: 'failed', error });
    expect(t.upload).toHaveBeenCalledTimes(1);
    expect(t.submit).not.toHaveBeenCalled();
    expect((await t.real.get(UPLOAD_ID)).ok).toBe(true);
    const left = await t.real.get(UPLOAD_ID);
    expect(left.ok && left.value).not.toBeNull();
  });

  it('(AC-T37-33) (TC-19) 400 validation on audio → rejected; other errors → failed; each method is called once and the recording stays', async () => {
    const rejected: AppError = { kind: 'validation', message: 'x', issues: [{ path: 'audio', message: 'too long' }] };
    const other: AppError = { kind: 'storage_failed', op: 'download', message: 'x' };
    const noPath: AppError = { kind: 'validation', message: 'x', issues: [{ path: 'questionId', message: 'bad' }] };
    for (const [error, expected] of [
      [rejected, 'rejected'],
      [other, 'failed'],
      [noPath, 'failed'],
    ] as const) {
      const t = await setup();
      t.submit.mockResolvedValueOnce(err(error));
      const r = await submitEveningRecording(t.deps, UPLOAD_ID);
      expect(r).toEqual({ kind: expected, error });
      expect(t.upload).toHaveBeenCalledTimes(1);
      expect(t.submit).toHaveBeenCalledTimes(1);
      const left = await t.real.get(UPLOAD_ID);
      expect(left.ok && left.value).not.toBeNull();
    }
  });

  it('(AC-T37-33) (TC-19) a missing recording → failed (internal) and nothing is uploaded', async () => {
    const t = await setup({ seed: false });
    const r = await submitEveningRecording(t.deps, UPLOAD_ID);
    expect(r.kind === 'failed' && r.error.kind).toBe('internal');
    const unreadable = await setup({ store: { get: () => Promise.resolve(err(storeFailure)) } });
    const r2 = await submitEveningRecording(unreadable.deps, UPLOAD_ID);
    expect(r2.kind === 'failed' && r2.error.kind).toBe('internal');
    expect(t.upload).not.toHaveBeenCalled();
    expect(unreadable.upload).not.toHaveBeenCalled();
  });

  it('(AC-T37-33) (TC-19) failing to write meta or to delete does not change the result', async () => {
    const put = await setup({ store: { put: () => Promise.resolve(err(storeFailure)) } });
    put.submit.mockResolvedValueOnce(err({ kind: 'conflict', entity: 'answer', message: 'x', answerId: ANSWER_ID }));
    expect(await submitEveningRecording(put.deps, UPLOAD_ID)).toEqual({ kind: 'needs_retry', answerId: ANSWER_ID });

    const remove = await setup({ store: { remove: () => Promise.resolve(err(storeFailure)) } });
    expect(await submitEveningRecording(remove.deps, UPLOAD_ID)).toEqual({ kind: 'transcribed', answerId: ANSWER_ID, transcript: 'hello' });
  });
});
