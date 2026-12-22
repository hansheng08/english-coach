import { err, ok, tryCatchAsync, type AppError, type Result } from '@english-coach/contracts';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseEnv } from '../config/env.ts';
import type { AuthContext } from './auth.ts';

/** supabase-js 回應中 repository 會讀的部分；只在 _shared/db 內使用，不傳出（ADR-008 修訂 1）。 */
export type DbResponse<T> = {
  readonly data: T;
  readonly error: { readonly code?: string | undefined; readonly message: string } | null;
};

/** repository 用到的 supabase-js 最小介面：正式是 createUserClient 的結果，測試給假的。 */
export interface DbClient {
  from(table: string): { insert(row: Readonly<Record<string, unknown>>): PromiseLike<DbResponse<unknown>> };
}

/** POST /reviews 用到的 supabase-js 最小介面：讀一列（`select().eq().maybeSingle()`）與 `rpc`（T-032；定義在這裡以免 client.ts 與 reviews.ts 互相 import）。 */
export interface ReviewDbClient {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): { maybeSingle(): PromiseLike<DbResponse<Readonly<Record<string, unknown>> | null>> };
    };
  };
  rpc(fn: string, args: Readonly<Record<string, unknown>>): PromiseLike<DbResponse<unknown>>;
}

/**
 * PlanStore（`plan-store.ts`）用到的查詢鏈：每個方法回同一種可 await 的查詢，和 supabase-js 的 PostgREST builder 同名同序。
 * 使用者 client 與 secret client 共用（T-025a；ARCHITECTURE §4.12.5）。
 */
export interface PlanQuery extends PromiseLike<DbResponse<unknown>> {
  select(columns: string): PlanQuery;
  insert(row: Readonly<Record<string, unknown>>): PlanQuery;
  upsert(row: Readonly<Record<string, unknown>>, options: { readonly onConflict: string; readonly ignoreDuplicates: boolean }): PlanQuery;
  update(values: Readonly<Record<string, unknown>>): PlanQuery;
  eq(column: string, value: string | number | boolean): PlanQuery;
  is(column: string, value: null): PlanQuery;
  not(column: string, operator: 'is', value: null): PlanQuery;
  lt(column: string, value: string): PlanQuery;
  gte(column: string, value: string): PlanQuery;
  lte(column: string, value: string): PlanQuery;
  or(filter: string): PlanQuery;
  order(column: string, options?: { readonly ascending: boolean }): PlanQuery;
  limit(count: number): PlanQuery;
  maybeSingle(): PlanQuery;
}
export interface PlanDbClient {
  from(table: string): PlanQuery;
  /** 選填（T-025b）：以字面值建 `PlanDbClient` 的既有測試不必補；沒有時 `topUpSeedCards`、`countUnusedSeeds`、`enrichCards` 回 `err`。 */
  rpc?(fn: string, args: Readonly<Record<string, unknown>>): PromiseLike<DbResponse<unknown>>;
}

const isPlanQuery = (x: unknown): x is PlanQuery => typeof x === 'object' && x !== null;

const isDbResponse = (x: unknown): x is DbResponse<unknown> => {
  if (typeof x !== 'object' || x === null || !('data' in x) || !('error' in x)) return false;
  const e: unknown = x.error;
  return e === null || (typeof e === 'object' && 'message' in e && typeof e.message === 'string');
};

const unexpectedRpc = (): DbResponse<unknown> => ({ data: null, error: { message: 'unexpected rpc response' } });

/** supabase-js 的 `rpc` 丟例外、reject 或回了意料之外的東西時，一律變成 `error`（不丟例外）。 */
async function settleRpc(call: () => unknown): Promise<DbResponse<unknown>> {
  try {
    const settled: unknown = await call();
    return isDbResponse(settled) ? settled : unexpectedRpc();
  } catch {
    return unexpectedRpc();
  }
}

/** supabase-js 回了意料之外的東西時用：任何鏈式呼叫都回自己，await 時是 `error`（不丟例外）。 */
const brokenQuery: PlanQuery = {
  then: (onfulfilled, onrejected) =>
    Promise.resolve<DbResponse<unknown>>({ data: null, error: { message: 'unexpected query builder' } }).then(onfulfilled, onrejected),
  select: () => brokenQuery,
  insert: () => brokenQuery,
  upsert: () => brokenQuery,
  update: () => brokenQuery,
  eq: () => brokenQuery,
  is: () => brokenQuery,
  not: () => brokenQuery,
  lt: () => brokenQuery,
  gte: () => brokenQuery,
  lte: () => brokenQuery,
  or: () => brokenQuery,
  order: () => brokenQuery,
  limit: () => brokenQuery,
  maybeSingle: () => brokenQuery,
};

/** supabase-js 的 builder 本來就是這個形狀；用型別守衛接上，避免把泛型型別直接指定給介面（TS2589）。 */
export function planDbClientFrom(sb: {
  from(table: string): unknown;
  rpc?(fn: string, args: Readonly<Record<string, unknown>>): unknown;
}): PlanDbClient {
  const from: PlanDbClient['from'] = (table) => {
    const q = sb.from(table);
    return isPlanQuery(q) ? q : brokenQuery;
  };
  if (sb.rpc === undefined) return { from };
  return { from, rpc: (fn, args) => settleRpc(() => sb.rpc?.(fn, args)) };
}

export type StorageError = { readonly message: string; readonly statusCode?: string | undefined };

/** `tts` bucket 用到的 Storage 操作（T-021）：list、upload、createSignedUrl；回 `{ data, error }`，不丟例外以外的東西。 */
export interface TtsStorageBucket {
  list(
    path: string,
    options: { readonly search: string; readonly limit: number },
  ): PromiseLike<{
    readonly data: readonly { readonly name: string; readonly metadata?: Readonly<Record<string, unknown>> | null | undefined }[] | null;
    readonly error: StorageError | null;
  }>;
  upload(
    path: string,
    body: Uint8Array,
    options: { readonly contentType: string; readonly upsert: boolean },
  ): PromiseLike<{ readonly error: StorageError | null }>;
  createSignedUrl(
    path: string,
    expiresIn: number,
  ): PromiseLike<{ readonly data: { readonly signedUrl: string } | null; readonly error: StorageError | null }>;
  /**
   * 下載整個物件（§4.12.6：WAV 損壞判斷要看內容）。`ttsBucketFrom` 一定會提供；
   * 宣告成選填，是為了不讓只實作 list／upload／createSignedUrl 的既有測試假物件（含 QA 擁有的檔）編譯失敗，缺少時 TtsStore 回 `storage_failed`。
   */
  readonly download?: (path: string) => PromiseLike<{ readonly data: Uint8Array | null; readonly error: StorageError | null }>;
}

/**
 * TtsStore（`tts-store.ts`）用到的 client：讀 `profile`、寫 `provider_call`、操作 `tts` bucket。
 * 另開一個欄位，因為 DbClient 與 ReviewDbClient 的 `from` 是兩個不同的形狀。
 */
export interface TtsDbClient {
  from(table: string): {
    insert(row: Readonly<Record<string, unknown>>): PromiseLike<DbResponse<unknown>>;
    select(columns: string): {
      eq(column: string, value: string): { maybeSingle(): PromiseLike<DbResponse<Readonly<Record<string, unknown>> | null>> };
    };
  };
  readonly storage: { from(bucket: string): TtsStorageBucket };
}

/** createUserClient 的結果：POST /checkins、POST /reviews、PlanStore 與 TtsStore 各用一個欄位／介面。 */
export type UserClient = DbClient & ReviewDbClient & { readonly plan: PlanDbClient; readonly tts: TtsDbClient };

const readStatusCode = (e: unknown): string | undefined => {
  if (typeof e !== 'object' || e === null || !('statusCode' in e)) return undefined;
  const code: unknown = e.statusCode;
  return typeof code === 'string' || typeof code === 'number' ? String(code) : undefined;
};

const toStorageError = (e: { readonly message: string } | null): StorageError | null =>
  e === null ? null : { message: e.message, statusCode: readStatusCode(e) };

/** 以使用者身分、受 RLS 限制的 client（ADR-010 決定 3：publishable 金鑰＋該使用者的 token）。 */
export function createUserClient(ctx: AuthContext, env: SupabaseEnv): UserClient {
  const sb = createClient(env.url, env.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${ctx.accessToken}` } },
  });
  // 手寫轉接：supabase-js 的泛型型別直接指定給兩個最小介面會讓 tsc 超出型別深度（TS2589）。
  const fromTable: TtsDbClient['from'] = (table) => ({
    insert: (row) => sb.from(table).insert(row),
    select: (columns) => ({
      eq: (column, value) => ({
        maybeSingle: async () => {
          const { data, error } = await sb.from(table).select(columns).eq(column, value).maybeSingle();
          const row: unknown = data;
          const isRow = typeof row === 'object' && row !== null && !Array.isArray(row);
          return { data: isRow ? { ...row } : null, error };
        },
      }),
    }),
  });
  return {
    from: fromTable,
    rpc: (fn, args) => sb.rpc(fn, args),
    plan: planDbClientFrom(sb),
    tts: {
      from: fromTable,
      storage: {
        from: (bucket) => ttsBucketFrom(sb.storage.from(bucket)),
      },
    },
  };
}

/** `tts` bucket 的轉接（使用者 client 與 secret client 共用；daily-prep 預先產生跟讀 TTS，T-025b）。 */
export function ttsBucketFrom(files: {
  list(path: string, options: { readonly search: string; readonly limit: number }): PromiseLike<{ readonly data: readonly { readonly name: string; readonly metadata?: Readonly<Record<string, unknown>> | null | undefined }[] | null; readonly error: { readonly message: string } | null }>;
  upload(path: string, body: Uint8Array, options: { readonly contentType: string; readonly upsert: boolean }): PromiseLike<{ readonly error: { readonly message: string } | null }>;
  createSignedUrl(path: string, expiresIn: number): PromiseLike<{ readonly data: { readonly signedUrl: string } | null; readonly error: { readonly message: string } | null }>;
  download(path: string): PromiseLike<{ readonly data: Blob | null; readonly error: { readonly message: string } | null }>;
}): TtsStorageBucket {
  return {
    download: async (path) => {
      const { data, error } = await files.download(path);
      if (data === null) return { data: null, error: toStorageError(error) ?? { message: 'no data' } };
      return { data: new Uint8Array(await data.arrayBuffer()), error: toStorageError(error) };
    },
    list: async (path, options) => {
      const { data, error } = await files.list(path, options);
      return { data, error: toStorageError(error) };
    },
    upload: async (path, body, options) => {
      const { error } = await files.upload(path, body, options);
      return { error: toStorageError(error) };
    },
    createSignedUrl: async (path, expiresIn) => {
      const { data, error } = await files.createSignedUrl(path, expiresIn);
      return { data, error: toStorageError(error) };
    },
  };
}

/** 把會丟例外或回 `{ error }` 的 supabase-js 呼叫轉成 Result；訊息只有操作名稱與 Postgres 錯誤碼，不含資料（NFR-04）。 */
export async function runDb<T>(op: string, call: () => PromiseLike<DbResponse<T>>): Promise<Result<T, AppError>> {
  const res = await tryCatchAsync(
    async () => await call(),
    (): AppError => ({ kind: 'db_failed', message: `${op} failed` }),
  );
  if (!res.ok) return err(res.error);
  const { data, error } = res.value;
  if (error !== null) {
    return err({ kind: 'db_failed', message: error.code === undefined ? `${op} failed` : `${op} failed (${error.code})` });
  }
  return ok(data);
}
