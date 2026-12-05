import { QuestionIdSchema } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { openPendingRecordingStore } from '../storage/pending-recordings';
import { createFakeIdb } from '../storage/test/fake-idb';
import { toPendingEvening } from './evening-pending';
import type { EveningRecording } from './evening-recorder';

describe('toPendingEvening', () => {
  it('(AC-T37-27) (TC-11) builds an evening row that survives put and get unchanged and does not touch its input', async () => {
    const bytes = [1, 2, 3, 250];
    const rec: EveningRecording = { audio: new Uint8Array(bytes).buffer, mime: 'audio/webm', durationMs: 4321, limited: false };
    const info = {
      id: '0f8fad5b-d9cb-469f-a165-70867728950e',
      createdAt: '2026-12-03T12:00:00.000Z',
      questionId: QuestionIdSchema.parse('7c9e6679-7425-40de-944b-e07fc1f90ae7'),
      kind: 'no_script' as const,
    };
    const infoBefore = { ...info };
    const pending = toPendingEvening(rec, info);
    expect(pending).toMatchObject({
      id: info.id,
      kind: 'evening',
      mime: 'audio/webm',
      durationMs: 4321,
      createdAt: info.createdAt,
      meta: { questionId: info.questionId, kind: 'no_script' },
    });
    expect(info).toEqual(infoBefore);
    expect(rec.durationMs).toBe(4321);
    expect([...new Uint8Array(rec.audio)]).toEqual(bytes);

    const store = await openPendingRecordingStore(createFakeIdb());
    expect(store.ok).toBe(true);
    if (!store.ok) return;
    expect((await store.value.put(pending)).ok).toBe(true);
    const back = await store.value.get(info.id);
    expect(back.ok).toBe(true);
    if (!back.ok || back.value === null) return;
    expect([...new Uint8Array(back.value.audio)]).toEqual(bytes);
    expect(back.value).toMatchObject({ kind: 'evening', mime: 'audio/webm', meta: pending.meta });
  });
});
