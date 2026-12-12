// add-card 測試用的可控串流：測試一個一個 `push` 事件，`end` 結束；`signal` 中止時停止。
import type { CardStreamEvent, LlmModelId } from '@english-coach/contracts';

export type ControlledStream = {
  readonly iterable: AsyncIterable<CardStreamEvent>;
  readonly push: (event: CardStreamEvent) => void;
  readonly end: () => void;
};

export function controlledStream(signal: AbortSignal): ControlledStream {
  const queue: CardStreamEvent[] = [];
  let ended = false;
  let wake: (() => void) | null = null;
  const poke = (): void => {
    const w = wake;
    wake = null;
    w?.();
  };
  signal.addEventListener('abort', poke, { once: true });
  async function* generate(): AsyncGenerator<CardStreamEvent> {
    for (;;) {
      if (signal.aborted) return;
      const next = queue.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (ended) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }
  return {
    iterable: generate(),
    push: (event) => {
      queue.push(event);
      poke();
    },
    end: () => {
      ended = true;
      poke();
    },
  };
}

export const MODEL = 'gemini-3.5-flash-lite' as LlmModelId;
export const EV_CHUNK: CardStreamEvent = { type: 'chunk', chunk: 'ramp up', meaningZh: '加速上手' };
export const EV_EXAMPLE: CardStreamEvent = { type: 'example', en: 'We need to ramp up quickly this sprint.', zh: '這個衝刺我們要快速上手。' };
export const EV_SYNONYMS: CardStreamEvent = { type: 'synonyms', items: ['get up to speed', 'onboard'] };
export const EV_DONE: CardStreamEvent = { type: 'done', meta: { llmModel: MODEL } };
export const EV_TIMEOUT: CardStreamEvent = { type: 'error', error: { kind: 'timeout', message: 'timeout', retryable: true, provider: 'gemini', capability: 'llm' } };
export const EV_QUOTA: CardStreamEvent = {
  type: 'error',
  error: { kind: 'quota_exhausted', message: 'quota', retryable: true, provider: 'gemini', capability: 'llm' },
};
