// 晚上錄音 → IndexedDB 的待上傳列（ARCHITECTURE §6 第 3 點；T-037b 決定 6、7）。
// 純函式：不讀時鐘、不產生 id（`id` 就是 `uploadId`，由呼叫端給），不改輸入。
import type { QuestionId } from '@english-coach/contracts';
import type { PendingRecording } from '../storage/pending-recordings';
import type { EveningRecording } from './evening-recorder';

export type EveningPendingInfo = {
  readonly id: string;
  readonly createdAt: string;
  readonly questionId: QuestionId;
  readonly kind: 'first' | 'no_script';
};

export function toPendingEvening(rec: EveningRecording, info: EveningPendingInfo): PendingRecording {
  return {
    id: info.id,
    kind: 'evening',
    mime: 'audio/webm',
    durationMs: rec.durationMs,
    createdAt: info.createdAt,
    audio: rec.audio,
    meta: { questionId: info.questionId, kind: info.kind },
  };
}
