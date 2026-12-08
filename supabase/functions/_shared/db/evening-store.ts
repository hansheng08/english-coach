// EveningStore：POST /evening/answers 要用的資料入口（ARCHITECTURE §4.16.0、§4.12.1）。使用者 client、受 RLS 限制；
// 對外只有回 Result 的函式，不交出 client（ADR-008 修訂 1）；碰到使用者資料的每個查詢都帶本人 `user_id`（CLAUDE.md §5 第 15 條）。
// 錯誤訊息只有操作名稱與代碼，不含路徑、逐字稿或原始錯誤訊息。
import {
  AnswerIdSchema,
  err,
  ok,
  tryCatchAsync,
  type AnswerFailure,
  type AnswerId,
  type AppError,
  type QuestionId,
  type Result,
  type StoragePath,
  type UserId,
  type WordTiming,
} from '@english-coach/contracts';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { SupabaseEnv } from '../config/env.ts';
import type { AuthContext } from './auth.ts';
import { planDbClientFrom, runDb, type PlanDbClient, type StorageError } from './client.ts';
import { insertProviderCall, type ProviderCallRecord } from './provider-call.ts';

const AUDIO_BUCKET = 'audio';

type Res<T> = Promise<Result<T, AppError>>;

/** 同一個 `audio_path` 已有的列（最早 `created_at` 的一列）。 */
export type ExistingAnswer =
  | { readonly status: 'transcribed' | 'diagnosed'; readonly id: AnswerId; readonly transcript: string }
  | { readonly status: 'failed'; readonly id: AnswerId };

type AnswerBase = {
  readonly questionId: QuestionId;
  readonly kind: 'first' | 'no_script';
  readonly audioPath: StoragePath;
};

/** 伺服器只會寫 `transcribed` 或 `failed`（§4.16.0：不寫 `uploaded` 中間態）。 */
export type AnswerInsert =
  | (AnswerBase & {
      readonly status: 'transcribed';
      readonly transcript: string;
      readonly wordTimings: readonly WordTiming[];
      readonly speechDurationMs: number;
      readonly sttProvider: string;
    })
  | (AnswerBase & { readonly status: 'failed'; readonly failure: AnswerFailure });

export type EveningStore = {
  /** 依 `audio_path` 找本人的列；有多列時取 `created_at` 最早的一列；沒有 → null。 */
  readonly findByPath: (path: StoragePath) => Res<ExistingAnswer | null>;
  /** 題目是否讀得到（題庫題或本人的題）。 */
  readonly questionReadable: (id: QuestionId) => Res<boolean>;
  /** 從 `audio` bucket 讀回物件位元組（含不存在 → `storage_failed`）。 */
  readonly download: (path: StoragePath) => Res<Uint8Array>;
  /** 插入一列，回資料庫產生的 id。 */
  readonly insert: (row: AnswerInsert) => Res<AnswerId>;
  /** 只轉呼叫 insertProviderCall（不含文字與路徑）。 */
  readonly recordCall: (r: ProviderCallRecord) => Res<null>;
};

/** EveningStore 用到的 client：查詢鏈與 `audio` bucket 的下載。 */
export interface EveningDbClient {
  readonly db: PlanDbClient;
  readonly audio: {
    download(path: string): PromiseLike<{ readonly data: Uint8Array | null; readonly error: StorageError | null }>;
  };
}

const downloadFailed = (): AppError => ({ kind: 'storage_failed', op: 'download', message: 'storage download failed' });

const ExistingRowSchema = z.object({
  id: AnswerIdSchema,
  status: z.enum(['uploaded', 'transcribed', 'diagnosed', 'failed']),
  transcript: z.string().nullable(),
});
const InsertedRowSchema = z.object({ id: AnswerIdSchema });

export function eveningStoreFrom(client: EveningDbClient, userId: UserId): EveningStore {
  return {
    findByPath: async (path) => {
      const res = await runDb('select evening_answer', () =>
        client.db
          .from('evening_answer')
          .select('id, status, transcript')
          .eq('user_id', userId)
          .eq('audio_path', path)
          .order('created_at', { ascending: true })
          .limit(1),
      );
      if (!res.ok) return err(res.error);
      if (!Array.isArray(res.value) || res.value.length === 0) return ok(null);
      const parsed = ExistingRowSchema.safeParse(res.value[0]);
      if (!parsed.success) return err({ kind: 'internal', message: 'evening_answer row is invalid' });
      const row = parsed.data;
      switch (row.status) {
        case 'failed':
          return ok({ status: 'failed', id: row.id });
        case 'transcribed':
        case 'diagnosed':
          return row.transcript === null
            ? err({ kind: 'internal', message: 'evening_answer row is invalid' })
            : ok({ status: row.status, id: row.id, transcript: row.transcript });
        case 'uploaded':
          return err({ kind: 'internal', message: 'evening_answer row has an unexpected status' });
        default: {
          const unreachable: never = row.status;
          return unreachable;
        }
      }
    },
    questionReadable: async (id) => {
      const res = await runDb('select question', () =>
        client.db.from('question').select('id').eq('id', id).or(`user_id.is.null,user_id.eq.${userId}`).limit(1),
      );
      if (!res.ok) return err(res.error);
      return ok(Array.isArray(res.value) && res.value.length > 0);
    },
    download: async (path) => {
      const res = await tryCatchAsync(async () => await client.audio.download(path), downloadFailed);
      if (!res.ok) return err(res.error);
      if (res.value.error !== null || res.value.data === null) return err(downloadFailed());
      return ok(res.value.data);
    },
    insert: async (row) => {
      const base = {
        user_id: userId,
        question_id: row.questionId,
        kind: row.kind,
        audio_path: row.audioPath,
        status: row.status,
      };
      const values =
        row.status === 'transcribed'
          ? {
              ...base,
              transcript: row.transcript,
              word_timings: row.wordTimings,
              speech_duration_ms: row.speechDurationMs,
              stt_provider: row.sttProvider,
            }
          : { ...base, failure: row.failure };
      const res = await runDb('insert evening_answer', () => client.db.from('evening_answer').insert(values).select('id').maybeSingle());
      if (!res.ok) return err(res.error);
      const parsed = InsertedRowSchema.safeParse(res.value);
      if (!parsed.success) return err({ kind: 'db_failed', message: 'insert evening_answer failed' });
      return ok(parsed.data.id);
    },
    recordCall: (r) => insertProviderCall(client.db, userId, r),
  };
}

/** index.ts 的接線：使用者身分，受 RLS 限制。 */
export function createEveningStore(ctx: AuthContext, env: SupabaseEnv): EveningStore {
  const sb = createClient(env.url, env.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${ctx.accessToken}` } },
  });
  const client: EveningDbClient = {
    db: planDbClientFrom(sb),
    audio: {
      download: async (path) => {
        const { data, error } = await sb.storage.from(AUDIO_BUCKET).download(path);
        if (error !== null) return { data: null, error: { message: error.message } };
        return { data: new Uint8Array(await data.arrayBuffer()), error: null };
      },
    },
  };
  return eveningStoreFrom(client, ctx.userId);
}
