// 測試用的最小 IndexedDB 假物件（T-029 決定 6）：只模擬 open、createObjectStore、transaction、put、get、getAll、delete 與
// oncomplete／onerror／onabort；儲存時用 structuredClone 當作結構化複製。寫入在交易 complete 前不生效。
import type { IdbFactoryLike } from '../pending-recordings';

export type FakeIdbOptions = {
  /** `open` 觸發 onerror。 */
  readonly openError?: boolean;
  /** `put`：同步丟出 QuotaExceededError／請求成功後交易中止（寫入不生效）／請求失敗後交易中止。 */
  readonly putFailure?: 'throw-quota' | 'abort-after-success' | 'abort-quota';
};

type Handler = ((event: unknown) => void) | null;
type FakeRequest = { result: unknown; error: unknown; onsuccess: Handler; onerror: Handler };
function domError(name: string): Error {
  const e = new Error(name);
  e.name = name;
  return e;
}

export type FakeIdb = IdbFactoryLike & { readonly records: Map<string, unknown>; readonly opens: { count: number } };

export function createFakeIdb(options: FakeIdbOptions = {}): FakeIdb {
  const records = new Map<string, unknown>();
  const opens = { count: 0 };
  let created = false;

  const database = {
    createObjectStore: (): void => {
      created = true;
    },
    transaction: () => {
      const pending: (() => void)[] = [];
      const tx = {
        error: null as unknown,
        oncomplete: null as Handler,
        onerror: null as Handler,
        onabort: null as Handler,
        objectStore: () => ({
          put: (value: unknown): FakeRequest => {
            if (options.putFailure === 'throw-quota') throw domError('QuotaExceededError');
            const request: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
            const copy: unknown = structuredClone(value);
            const key = typeof copy === 'object' && copy !== null && 'id' in copy ? String(copy.id) : '';
            queueMicrotask(() => {
              if (options.putFailure === 'abort-quota') {
                request.error = domError('QuotaExceededError');
                request.onerror?.({});
                tx.error = request.error;
                tx.onabort?.({});
                return;
              }
              pending.push(() => records.set(key, copy));
              request.result = key;
              request.onsuccess?.({});
              queueMicrotask(() => {
                if (options.putFailure === 'abort-after-success') {
                  tx.error = domError('AbortError');
                  tx.onabort?.({});
                  return;
                }
                complete();
              });
            });
            return request;
          },
          get: (key: string): FakeRequest => {
            const request: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              request.result = records.has(key) ? structuredClone(records.get(key)) : undefined;
              request.onsuccess?.({});
              queueMicrotask(complete);
            });
            return request;
          },
          getAll: (): FakeRequest => {
            const request: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              request.result = [...records.values()].map((v) => structuredClone(v));
              request.onsuccess?.({});
              queueMicrotask(complete);
            });
            return request;
          },
          delete: (key: string): FakeRequest => {
            const request: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              pending.push(() => records.delete(key));
              request.onsuccess?.({});
              queueMicrotask(complete);
            });
            return request;
          },
        }),
      };
      function complete(): void {
        for (const apply of pending) apply();
        tx.oncomplete?.({});
      }
      return tx;
    },
  };

  return {
    records,
    opens,
    open: () => {
      opens.count++;
      const request = { result: database, error: null as unknown, onsuccess: null as Handler, onerror: null as Handler, onupgradeneeded: null as Handler };
      queueMicrotask(() => {
        if (options.openError === true) {
          request.error = domError('UnknownError');
          request.onerror?.({});
          return;
        }
        if (!created) request.onupgradeneeded?.({});
        request.onsuccess?.({});
      });
      return request;
    },
  };
}
