// 待上傳錄音（ARCHITECTURE §6 第 3 點、§9；T-029 決定 5、6）：錄完先存 IndexedDB，成功處理後由使用端刪除。
// 本層不讀時鐘、不產生 id、不自動清理；`meta` 對本層是不透明的。只用最小的 IndexedDB 形狀，方便測試用假物件。
import { err, ok } from '@english-coach/contracts';
import type { Result } from '@english-coach/contracts';

export type PendingRecording = {
  readonly id: string;
  readonly kind: 'shadow' | 'evening';
  readonly mime: 'audio/wav' | 'audio/webm';
  readonly durationMs: number;
  readonly createdAt: string;
  readonly audio: ArrayBuffer;
  readonly meta: Readonly<Record<string, string | number>>;
};
export type StoreError = { readonly reason: 'unsupported' | 'quota' | 'failed'; readonly message: string };

export interface PendingRecordingStore {
  put(r: PendingRecording): Promise<Result<null, StoreError>>;
  get(id: string): Promise<Result<PendingRecording | null, StoreError>>;
  list(): Promise<Result<readonly PendingRecording[], StoreError>>;
  remove(id: string): Promise<Result<null, StoreError>>;
}

/** 事件處理器的型別（寫成 method，讓真的 IDB 型別與假物件都能指派）。 */
type Handler = { bivarianceHack(event: unknown): void }['bivarianceHack'] | null;
type Request<T> = { readonly result: T; readonly error: unknown; onsuccess: Handler; onerror: Handler };
type ObjectStoreLike = {
  put(value: unknown): Request<unknown>;
  get(key: string): Request<unknown>;
  getAll(): Request<unknown>;
  delete(key: string): Request<unknown>;
};
type TransactionLike = {
  readonly error: unknown;
  oncomplete: Handler;
  onerror: Handler;
  onabort: Handler;
  objectStore(name: string): ObjectStoreLike;
};
type DatabaseLike = {
  createObjectStore(name: string, options: { keyPath: string }): unknown;
  transaction(storeName: string, mode: 'readonly' | 'readwrite'): TransactionLike;
};
type OpenRequestLike = Request<DatabaseLike> & { onupgradeneeded: Handler };
export type IdbFactoryLike = { open(name: string, version: number): OpenRequestLike };

export const DB_NAME = 'english-coach-recordings';
const DB_VERSION = 1;
const STORE = 'pending';

const failed = (message: string): StoreError => ({ reason: 'failed', message });

function errorName(e: unknown): string {
  if (typeof e === 'object' && e !== null && 'name' in e && typeof e.name === 'string') return e.name;
  return '';
}

function toStoreError(e: unknown): StoreError {
  return errorName(e) === 'QuotaExceededError'
    ? { reason: 'quota', message: 'storage quota exceeded' }
    : failed('IndexedDB operation failed');
}

function isMeta(value: unknown): value is Readonly<Record<string, string | number>> {
  return typeof value === 'object' && value !== null && Object.values(value).every((v) => typeof v === 'string' || typeof v === 'number');
}

function toRecording(value: unknown): PendingRecording | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, kind, mime, durationMs, createdAt, audio, meta } = value as Record<string, unknown>;
  if (typeof id !== 'string' || typeof createdAt !== 'string' || typeof durationMs !== 'number') return null;
  if (kind !== 'shadow' && kind !== 'evening') return null;
  if (mime !== 'audio/wav' && mime !== 'audio/webm') return null;
  if (!(audio instanceof ArrayBuffer) || !isMeta(meta)) return null;
  return { id, kind, mime, durationMs, createdAt, audio, meta };
}

/** 一次交易：`complete` 才算成功；`error`／`abort`、同步丟出的例外都轉成 `err`，不丟例外。 */
function runTransaction<T>(
  db: DatabaseLike,
  mode: 'readonly' | 'readwrite',
  start: (store: ObjectStoreLike) => Request<unknown>,
  read: (result: unknown) => Result<T, StoreError>,
): Promise<Result<T, StoreError>> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (r: Result<T, StoreError>): void => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    try {
      const tx = db.transaction(STORE, mode);
      let value: unknown;
      let requestError: unknown;
      const fail = (cause: unknown): void => {
        settle(err(toStoreError(tx.error ?? requestError ?? cause)));
      };
      tx.oncomplete = () => {
        settle(read(value));
      };
      tx.onerror = fail;
      tx.onabort = fail;
      const request = start(tx.objectStore(STORE));
      request.onsuccess = () => {
        value = request.result;
      };
      request.onerror = () => {
        requestError = request.error;
        fail(request.error);
      };
    } catch (e: unknown) {
      settle(err(toStoreError(e)));
    }
  });
}

function openDatabase(factory: IdbFactoryLike): Promise<Result<DatabaseLike, StoreError>> {
  return new Promise((resolve) => {
    try {
      const request = factory.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => {
        resolve(ok(request.result));
      };
      request.onerror = () => {
        resolve(err(failed('could not open the recordings database')));
      };
    } catch {
      resolve(err(failed('could not open the recordings database')));
    }
  });
}

export async function openPendingRecordingStore(factory: IdbFactoryLike | undefined): Promise<Result<PendingRecordingStore, StoreError>> {
  if (factory === undefined) return err({ reason: 'unsupported', message: 'IndexedDB is not available' });
  const opened = await openDatabase(factory);
  if (!opened.ok) return opened;
  const db = opened.value;
  const done = (): Result<null, StoreError> => ok(null);
  return ok({
    put: (r) => runTransaction(db, 'readwrite', (store) => store.put(r), done),
    get: (id) =>
      runTransaction(db, 'readonly', (store) => store.get(id), (value) => {
        if (value === undefined) return ok(null);
        const found = toRecording(value);
        return found === null ? err(failed('stored recording is malformed')) : ok(found);
      }),
    list: () =>
      runTransaction(db, 'readonly', (store) => store.getAll(), (value) => {
        if (!Array.isArray(value)) return err(failed('stored recordings are malformed'));
        const items: PendingRecording[] = [];
        for (const raw of value as unknown[]) {
          const item = toRecording(raw);
          if (item === null) return err(failed('stored recording is malformed'));
          items.push(item);
        }
        items.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        return ok(items);
      }),
    remove: (id) => runTransaction(db, 'readwrite', (store) => store.delete(id), done),
  });
}
