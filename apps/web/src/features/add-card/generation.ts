import { toApiErrorBody } from '@english-coach/contracts';
import type { AppError, CardStreamEvent, LlmModelId } from '@english-coach/contracts';
import type { ApiClient } from '../../api';

/** 串流中逐步收到的欄位（`example`／`synonyms` 還沒到就是 `undefined`）。 */
export type Draft = {
  readonly chunk: string;
  readonly meaningZh: string;
  readonly exampleEn?: string;
  /** 例句的中文翻譯：只顯示、不存（ARCH §5.8.4）。 */
  readonly exampleZh?: string;
  readonly synonyms?: readonly string[];
};

/** error 事件的內容（`ApiErrorBody['error']`）。 */
export type StreamError = Extract<CardStreamEvent, { readonly type: 'error' }>['error'];

/**
 * 一次產生的狀態：
 * - `streaming`：已收到 chunk，還在等例句與同義替換
 * - `ready`：3 行都到
 * - `partial`：已有 chunk，但逾時或串流出錯（可以先加入）
 * - `failed`：連 chunk 都沒有
 * - `waiting`：請求已送出，chunk 還沒到
 */
export type GenState =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'streaming'; readonly draft: Draft }
  | { readonly kind: 'ready'; readonly draft: Draft; readonly llmModel: LlmModelId }
  | { readonly kind: 'partial'; readonly draft: Draft; readonly error: StreamError }
  | { readonly kind: 'failed'; readonly error: StreamError };

const unexpectedEnd = (): StreamError => ({ kind: 'internal', message: 'generate stream ended early', retryable: true });

/** 串流事件 → 下一個狀態；`ready`、`partial`、`failed` 是終點，之後的事件一律忽略。 */
export function reduceEvent(state: GenState, event: CardStreamEvent): GenState {
  switch (state.kind) {
    case 'ready':
    case 'partial':
    case 'failed':
      return state;
    case 'waiting':
      switch (event.type) {
        case 'chunk':
          return { kind: 'streaming', draft: { chunk: event.chunk, meaningZh: event.meaningZh } };
        case 'error':
          return { kind: 'failed', error: event.error };
        case 'example':
        case 'synonyms':
        case 'done':
          return { kind: 'failed', error: unexpectedEnd() };
        default: {
          const unreachable: never = event;
          return unreachable;
        }
      }
    case 'streaming':
      switch (event.type) {
        case 'example':
          return { kind: 'streaming', draft: { ...state.draft, exampleEn: event.en, exampleZh: event.zh } };
        case 'synonyms':
          return { kind: 'streaming', draft: { ...state.draft, synonyms: event.items } };
        case 'done':
          return state.draft.exampleEn !== undefined && state.draft.synonyms !== undefined
            ? { kind: 'ready', draft: state.draft, llmModel: event.meta.llmModel }
            : { kind: 'partial', draft: state.draft, error: unexpectedEnd() };
        case 'error':
          return { kind: 'partial', draft: state.draft, error: event.error };
        case 'chunk':
          return { kind: 'partial', draft: state.draft, error: unexpectedEnd() };
        default: {
          const unreachable: never = event;
          return unreachable;
        }
      }
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

/** 串流沒有 `done` 或 `error` 就結束：有 chunk 算沒補齊，沒有算失敗。 */
export function finishState(state: GenState): GenState {
  switch (state.kind) {
    case 'waiting':
      return { kind: 'failed', error: unexpectedEnd() };
    case 'streaming':
      return { kind: 'partial', draft: state.draft, error: unexpectedEnd() };
    case 'ready':
    case 'partial':
    case 'failed':
      return state;
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

const isFinal = (s: GenState): boolean => s.kind === 'ready' || s.kind === 'partial' || s.kind === 'failed';

/** 一次進行中（或已結束）的產生；預取與按鈕共用同一個型別。 */
export type Generation = {
  readonly input: string;
  readonly state: () => GenState;
  /** 狀態改變時呼叫；回傳取消訂閱。 */
  readonly subscribe: (listener: (state: GenState) => void) => () => void;
  /** 中止請求並不再通知（已結束的狀態保留）。 */
  readonly abort: () => void;
};

/** 開一個串流並馬上開始讀；呼叫端用 `subscribe` 聽變化。 */
export function startGeneration(client: ApiClient, input: string): Generation {
  const controller = new AbortController();
  const listeners = new Set<(state: GenState) => void>();
  let current: GenState = { kind: 'waiting' };
  let stopped = false;
  const isStopped = (): boolean => stopped;
  /** 函式呼叫讓 TypeScript 不把 `current` 在 await 之後還當成初始值。 */
  const snapshot = (): GenState => current;
  const set = (next: GenState): void => {
    current = next;
    listeners.forEach((l) => {
      l(next);
    });
  };

  void (async () => {
    try {
      for await (const event of client.generateCard(input, controller.signal)) {
        if (isStopped()) return;
        set(reduceEvent(snapshot(), event));
        if (isFinal(snapshot())) return;
      }
    } catch {
      // ApiClient 不丟例外；萬一丟了就當串流中斷。
    }
    if (!isStopped()) set(finishState(snapshot()));
  })();

  return {
    input,
    state: snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    abort: () => {
      stopped = true;
      controller.abort();
      listeners.clear();
    },
  };
}

/** `AppError`（`createCard` 失敗）→ 跟串流 error 同一種形狀，好共用畫面文字。 */
export function toStreamError(e: AppError): StreamError {
  return toApiErrorBody(e).error;
}
