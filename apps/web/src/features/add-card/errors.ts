import type { PlanFailure } from '@english-coach/contracts';
import { planFailureMessage } from '../../ui/error-messages';
import type { StreamError } from './generation';

/** 畫面一句原因：文字讀 `ui/error-messages.ts`（`errors.md` §3）；`step` 只影響 `plan_not_ready`，這裡不會出現。 */
export function streamErrorText(error: StreamError, now: Date): string {
  const failure: PlanFailure = { step: 'news', error, timeout_sec: error.kind === 'timeout' ? 8 : null, failed_at: '1970-01-01T00:00:00.000Z' };
  return planFailureMessage(failure, now);
}
