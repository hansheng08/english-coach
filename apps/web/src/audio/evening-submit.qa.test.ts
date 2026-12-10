import { AnswerIdSchema, ok, QuestionIdSchema } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { openPendingRecordingStore } from '../storage/pending-recordings';
import type { PendingRecording, PendingRecordingStore } from '../storage/pending-recordings';
import { createFakeIdb } from '../storage/test/fake-idb';
import { submitEveningRecording } from './evening-submit';

// QA probe for T-037b TechLead 決定 9 ⑤（ARCHITECTURE §4.16.0、§4.16.3）: on 200 the answerId is written into meta before the row is deleted.

const UPLOAD_ID = '11111111-1111-4111-8111-111111111111';
const QUESTION_ID = QuestionIdSchema.parse('22222222-2222-4222-8222-222222222222');
const ANSWER_ID = AnswerIdSchema.parse('33333333-3333-4333-8333-333333333333');

describe('T-037b QA submitEveningRecording', () => {
  it('(QA-T37B-6) (AC-T37-33) a 200 writes meta.answerId (keeping the row) and only then deletes the recording', async () => {
    const opened = await openPendingRecordingStore(createFakeIdb());
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const real = opened.value;
    const row: PendingRecording = {
      id: UPLOAD_ID,
      kind: 'evening',
      mime: 'audio/webm',
      durationMs: 4_321,
      createdAt: '2026-12-05T12:00:00.000Z',
      audio: new Uint8Array([4, 5, 6]).buffer,
      meta: { questionId: QUESTION_ID, kind: 'no_script' },
    };
    await real.put(row);
    const events: string[] = [];
    let written: PendingRecording | null = null;
    const store: PendingRecordingStore = {
      ...real,
      put: (r) => {
        events.push('put');
        written = r;
        return real.put(r);
      },
      remove: (id) => {
        events.push(`remove:${id}`);
        return real.remove(id);
      },
    };
    const out = await submitEveningRecording(
      {
        store,
        uploadEveningAudio: () => Promise.resolve(ok(null)),
        submitEveningAnswer: () => Promise.resolve(ok({ answerId: ANSWER_ID, transcript: 'hi' })),
      },
      UPLOAD_ID,
    );
    expect(out).toEqual({ kind: 'transcribed', answerId: ANSWER_ID, transcript: 'hi' });
    expect(events).toEqual(['put', `remove:${UPLOAD_ID}`]);
    expect(written).toMatchObject({ id: UPLOAD_ID, kind: 'evening', durationMs: 4_321, meta: { questionId: QUESTION_ID, kind: 'no_script', answerId: ANSWER_ID } });
    const after = await real.get(UPLOAD_ID);
    expect(after.ok && after.value).toBeNull();
  });
});
