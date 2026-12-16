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
  type LlmModelId,
  type QuestionId,
  type Result,
  type StoragePath,
  type StoredDiagnosis,
  type UpgradeChunk,
  type UserId,
  type WordTiming,
  QuestionIdSchema,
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

/** `POST /evening/answers/:id/diagnose` 讀的列（§4.16.1）；jsonb 欄位不在這裡驗證，由呼叫端用 contracts 的 schema 解析。 */
export type AnswerRow = {
  readonly id: AnswerId;
  readonly questionId: QuestionId;
  readonly kind: 'first' | 'no_script';
  readonly status: 'uploaded' | 'transcribed' | 'diagnosed' | 'failed';
  readonly transcript: string | null;
  readonly wordTimings: unknown;
  readonly speechDurationMs: number | null;
  readonly sttProvider: string | null;
  readonly diagnosis: unknown;
  readonly upgradeChunks: unknown;
  readonly llmModel: string | null;
};

/** 診斷成功時一次寫入的欄位（§4.16.1 第 6 點、「存法」）。 */
export type DiagnosisWrite = {
  readonly diagnosis: StoredDiagnosis;
  readonly upgradeChunks: readonly UpgradeChunk[];
  readonly rewriteText: string;
  readonly pauseCount: number;
  readonly fillerCount: number;
  readonly wpm: number;
  readonly llmModel: LlmModelId;
};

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
  /** 依 id 讀本人的列；不存在或不是本人的 → null（兩者不分）。 */
  readonly readAnswer: (id: AnswerId) => Res<AnswerRow | null>;
  /** 題目文字（題庫題或本人的題）；讀不到 → null。 */
  readonly readQuestionText: (id: QuestionId) => Res<string | null>;
  /** 條件式寫入診斷結果：`where id = :id and status = 'transcribed'`；回寫後的列，0 列 → null。 */
  readonly completeDiagnosis: (id: AnswerId, write: DiagnosisWrite) => Res<AnswerRow | null>;
  /** 條件式寫 `failed`：`where id = :id and status = 'transcribed'`；寫到 1 列 → true，0 列 → false。 */
  readonly failDiagnosis: (id: AnswerId, failure: AnswerFailure) => Res<boolean>;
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

const ANSWER_COLUMNS =
  'id, question_id, kind, status, transcript, word_timings, speech_duration_ms, stt_provider, diagnosis, upgrade_chunks, llm_model';
const AnswerRowSchema = z
  .object({
    id: AnswerIdSchema,
    question_id: QuestionIdSchema,
    kind: z.enum(['first', 'no_script']),
    status: z.enum(['uploaded', 'transcribed', 'diagnosed', 'failed']),
    transcript: z.string().nullable(),
    word_timings: z.unknown(),
    speech_duration_ms: z.number().int().nullable(),
    stt_provider: z.string().nullable(),
    diagnosis: z.unknown(),
    upgrade_chunks: z.unknown(),
    llm_model: z.string().nullable(),
  })
  .transform(
    (r): AnswerRow => ({
      id: r.id,
      questionId: r.question_id,
      kind: r.kind,
      status: r.status,
      transcript: r.transcript,
      wordTimings: r.word_timings,
      speechDurationMs: r.speech_duration_ms,
      sttProvider: r.stt_provider,
      diagnosis: r.diagnosis,
      upgradeChunks: r.upgrade_chunks,
      llmModel: r.llm_model,
    }),
  );
const QuestionTextSchema = z.object({ text: z.string() });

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
    readAnswer: async (id) => {
      const res = await runDb('select evening_answer row', () =>
        client.db.from('evening_answer').select(ANSWER_COLUMNS).eq('id', id).eq('user_id', userId).maybeSingle(),
      );
      if (!res.ok) return err(res.error);
      if (res.value === null || res.value === undefined) return ok(null);
      const parsed = AnswerRowSchema.safeParse(res.value);
      if (!parsed.success) return err({ kind: 'db_failed', message: 'evening_answer row is invalid' });
      return ok(parsed.data);
    },
    readQuestionText: async (id) => {
      const res = await runDb('select question text', () =>
        client.db.from('question').select('text').eq('id', id).or(`user_id.is.null,user_id.eq.${userId}`).limit(1),
      );
      if (!res.ok) return err(res.error);
      if (!Array.isArray(res.value) || res.value.length === 0) return ok(null);
      const parsed = QuestionTextSchema.safeParse(res.value[0]);
      if (!parsed.success) return err({ kind: 'db_failed', message: 'question row is invalid' });
      return ok(parsed.data.text);
    },
    completeDiagnosis: async (id, write) => {
      const values = {
        status: 'diagnosed',
        diagnosis: write.diagnosis,
        upgrade_chunks: write.upgradeChunks,
        rewrite_text: write.rewriteText,
        pause_count: write.pauseCount,
        filler_count: write.fillerCount,
        wpm: write.wpm,
        llm_model: write.llmModel,
      };
      const res = await runDb('update evening_answer diagnosis', () =>
        client.db
          .from('evening_answer')
          .update(values)
          .eq('id', id)
          .eq('user_id', userId)
          .eq('status', 'transcribed')
          .select(ANSWER_COLUMNS),
      );
      if (!res.ok) return err(res.error);
      if (!Array.isArray(res.value) || res.value.length === 0) return ok(null);
      const parsed = AnswerRowSchema.safeParse(res.value[0]);
      if (!parsed.success) return err({ kind: 'db_failed', message: 'evening_answer row is invalid' });
      return ok(parsed.data);
    },
    failDiagnosis: async (id, failure) => {
      const res = await runDb('update evening_answer failure', () =>
        client.db
          .from('evening_answer')
          .update({ status: 'failed', failure })
          .eq('id', id)
          .eq('user_id', userId)
          .eq('status', 'transcribed')
          .select('id'),
      );
      if (!res.ok) return err(res.error);
      return ok(Array.isArray(res.value) && res.value.length > 0);
    },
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
