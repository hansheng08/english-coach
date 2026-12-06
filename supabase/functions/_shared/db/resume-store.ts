// ResumeStore：POST／DELETE /resume 要用的資料入口（ARCHITECTURE §4.9 第 4 點、§4.21、§4.12.1）。使用者 client、受 RLS 限制；
// 對外只有回 Result 的函式，不交出 client（ADR-008 修訂 1）；每個查詢都帶本人 `user_id`（CLAUDE.md §5 第 15 條）。
// 錯誤訊息只有操作名稱與代碼，不含路徑、檔名、履歷文字或原始錯誤訊息（NFR-04）。
import {
  err,
  ok,
  QuestionIdSchema,
  tryCatchAsync,
  type AppError,
  type PiiCounts,
  type QuestionId,
  type ResumeQuestion,
  type Result,
  type StoragePath,
  type UserId,
} from '@english-coach/contracts';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { SupabaseEnv } from '../config/env.ts';
import type { AuthContext } from './auth.ts';
import { runDb, type DbClient, type DbResponse, type StorageError } from './client.ts';
import { insertProviderCall, type ProviderCallRecord } from './provider-call.ts';

const RESUME_BUCKET = 'resume';

type Res<T> = Promise<Result<T, AppError>>;

export type ReplaceResumeInput = {
  readonly storagePath: StoragePath;
  readonly fileName: string;
  readonly piiRemoved: PiiCounts;
  readonly redactedText: string;
  readonly questions: readonly ResumeQuestion[];
};

export type ResumeStore = {
  /** 本人現有履歷的 Storage 路徑；沒有履歷 → null。 */
  readonly readStoragePath: () => Res<string | null>;
  /** `replace_resume`：一個交易裡退休舊題、換掉 `resume` 列、寫新題；回新題的 id（順序同輸入）。 */
  readonly replace: (input: ReplaceResumeInput) => Res<readonly QuestionId[]>;
  /** §4.9 第 4 點第 1 步（v1.29）。 */
  readonly retireQuestions: () => Res<null>;
  /** §4.9 第 4 點第 3 步（v1.29，最後才刪列）。 */
  readonly deleteRow: () => Res<null>;
  /** §4.9 第 4 點第 2 步（也用於換新履歷後刪舊原檔）；物件已不存在視為成功；失敗 → `storage_failed`（op `delete`）。 */
  readonly removeFile: (path: string) => Res<null>;
  /** 只轉呼叫 insertProviderCall（不含文字與路徑）。 */
  readonly recordCall: (r: ProviderCallRecord) => Res<null>;
};

/** ResumeStore 用到的 client：操作層級的最小介面，正式是 createResumeStore 的轉接，測試給假的。 */
export interface ResumeDbClient {
  readonly db: DbClient;
  selectPath(userId: UserId): PromiseLike<DbResponse<unknown>>;
  retire(userId: UserId): PromiseLike<DbResponse<unknown>>;
  deleteRow(userId: UserId): PromiseLike<DbResponse<unknown>>;
  rpc(fn: string, args: Readonly<Record<string, unknown>>): PromiseLike<DbResponse<unknown>>;
  removeFile(path: string): PromiseLike<{ readonly error: StorageError | null }>;
}

const PathRowSchema = z.object({ storage_path: z.string() });
const IdsSchema = z.array(QuestionIdSchema);

const deleteFailed = (): AppError => ({ kind: 'storage_failed', op: 'delete', message: 'storage delete failed' });

/** Storage 回「物件不存在」：視為刪檔成功（v1.29 §4.9 第 4 點；Storage 對不存在物件回不回錯未驗證，兩種都收）。 */
const isMissingObject = (e: StorageError): boolean => e.statusCode === '404' || e.message.toLowerCase().includes('not found');

export function resumeStoreFrom(client: ResumeDbClient, userId: UserId): ResumeStore {
  return {
    readStoragePath: async () => {
      const res = await runDb('select resume', () => client.selectPath(userId));
      if (!res.ok) return err(res.error);
      if (res.value === null) return ok(null);
      const parsed = PathRowSchema.safeParse(res.value);
      if (!parsed.success) return err({ kind: 'internal', message: 'resume row is invalid' });
      return ok(parsed.data.storage_path);
    },
    replace: async (input) => {
      const res = await runDb('rpc replace_resume', () =>
        client.rpc('replace_resume', {
          p_storage_path: input.storagePath,
          p_file_name: input.fileName,
          p_pii_removed: input.piiRemoved,
          p_redacted_text: input.redactedText,
          p_questions: input.questions.map((q) => ({ category: q.category, text: q.text, cited_experience: q.cited_experience })),
        }),
      );
      if (!res.ok) return err(res.error);
      const ids = IdsSchema.safeParse(res.value);
      if (!ids.success || ids.data.length !== input.questions.length) {
        return err({ kind: 'db_failed', message: 'rpc replace_resume failed' });
      }
      return ok(ids.data);
    },
    retireQuestions: async () => {
      const res = await runDb('update question', () => client.retire(userId));
      return res.ok ? ok(null) : err(res.error);
    },
    deleteRow: async () => {
      const res = await runDb('delete resume', () => client.deleteRow(userId));
      return res.ok ? ok(null) : err(res.error);
    },
    removeFile: async (path) => {
      const res = await tryCatchAsync(async () => await client.removeFile(path), deleteFailed);
      if (!res.ok) return err(res.error);
      const e = res.value.error;
      return e === null || isMissingObject(e) ? ok(null) : err(deleteFailed());
    },
    recordCall: (r) => insertProviderCall(client.db, userId, r),
  };
}

const readStatusCode = (e: unknown): string | undefined => {
  if (typeof e !== 'object' || e === null || !('statusCode' in e)) return undefined;
  const code: unknown = e.statusCode;
  return typeof code === 'string' || typeof code === 'number' ? String(code) : undefined;
};

/** index.ts 的接線：使用者身分，受 RLS 限制。 */
export function createResumeStore(ctx: AuthContext, env: SupabaseEnv): ResumeStore {
  const sb = createClient(env.url, env.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${ctx.accessToken}` } },
  });
  // 手寫轉接：supabase-js 的泛型型別直接指定給最小介面會讓 tsc 超出型別深度（TS2589）。
  const client: ResumeDbClient = {
    db: { from: (table) => ({ insert: (row) => sb.from(table).insert(row) }) },
    selectPath: async (userId) => {
      const { data, error } = await sb.from('resume').select('storage_path').eq('user_id', userId).maybeSingle();
      const row: unknown = data;
      return { data: row, error };
    },
    retire: async (userId) => {
      const { error } = await sb
        .from('question')
        .update({ retired: true })
        .eq('user_id', userId)
        .eq('source', 'resume')
        .eq('retired', false);
      return { data: null, error };
    },
    deleteRow: async (userId) => {
      const { error } = await sb.from('resume').delete().eq('user_id', userId);
      return { data: null, error };
    },
    rpc: (fn, args) => sb.rpc(fn, args),
    removeFile: async (path) => {
      const { error } = await sb.storage.from(RESUME_BUCKET).remove([path]);
      return { error: error === null ? null : { message: error.message, statusCode: readStatusCode(error) } };
    },
  };
  return resumeStoreFrom(client, ctx.userId);
}
