import type { AppError, CardStreamEvent, LlmModelId } from '@english-coach/contracts';
import { toApiErrorBody } from '@english-coach/contracts';

/** `?gen=` 的值：`partial` 只送 chunk 後逾時；`fail` 一開始就額度用完；`slow` 慢一倍。不認得的值當成沒帶。 */
export type GenerateVariant = 'partial' | 'fail' | 'slow';
const GENERATE_VARIANTS: readonly GenerateVariant[] = ['partial', 'fail', 'slow'];

export function generateVariantOf(search: string): GenerateVariant | null {
  const raw = new URLSearchParams(search).get('gen');
  return GENERATE_VARIANTS.find((v) => v === raw) ?? null;
}

/** 預覽用的時間（毫秒）：chunk 約 1 秒、其餘約 3 秒；不寫固定等待，測試用自動等待。 */
export const MOCK_GENERATE_CHUNK_MS = 1000;
export const MOCK_GENERATE_REST_MS = 3000;

const CHINESE = /\p{Script=Han}/u;
const FALLBACK_CHUNK = 'take ownership';

/** 輸入看起來是 1～6 個英文字就當作 chunk，否則（中文或太長）用固定的預覽 chunk。 */
export function mockChunkOf(input: string): string {
  const t = input.trim().replace(/\s+/g, ' ');
  const words = t.split(' ').length;
  return CHINESE.test(t) || words > 6 || t === '' || t.includes('/') ? FALLBACK_CHUNK : t.toLowerCase();
}

/** 等 `ms` 毫秒；`signal` 中止時回 `false`。 */
function wait(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

const errorEvent = (e: AppError): CardStreamEvent => ({ type: 'error', error: toApiErrorBody(e).error });

export async function* mockGenerateEvents(
  input: string,
  variant: GenerateVariant | null,
  model: LlmModelId,
  signal: AbortSignal,
): AsyncGenerator<CardStreamEvent> {
  const scale = variant === 'slow' ? 2 : 1;
  if (variant === 'fail') {
    if (!(await wait(300, signal))) return;
    yield errorEvent({ kind: 'quota_exhausted', provider: 'gemini', capability: 'llm', message: 'mock: quota exhausted', retryAfterSec: null });
    return;
  }
  if (!(await wait(MOCK_GENERATE_CHUNK_MS * scale, signal))) return;
  const chunk = mockChunkOf(input);
  yield { type: 'chunk', chunk, meaningZh: '（預覽）假的中文意思' };
  if (variant === 'partial') {
    if (!(await wait(8000 - MOCK_GENERATE_CHUNK_MS, signal))) return;
    yield errorEvent({ kind: 'timeout', provider: 'gemini', capability: 'llm', message: 'mock: generate timed out' });
    return;
  }
  if (!(await wait((MOCK_GENERATE_REST_MS - MOCK_GENERATE_CHUNK_MS) * scale, signal))) return;
  yield { type: 'example', en: `We should ${chunk} before the next release.`, zh: '（預覽）我們應該在下次發佈前處理這件事。' };
  yield { type: 'synonyms', items: ['mock synonym one', 'mock synonym two'] };
  yield { type: 'done', meta: { llmModel: model } };
}
