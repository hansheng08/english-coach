// EveningStore：POST /evening/answers 要用的資料入口（ARCHITECTURE §4.16.0、§4.12.1）。使用者 client、受 RLS 限制；
// 對外只有回 Result 的函式，不交出 client（ADR-008 修訂 1）；碰到使用者資料的每個查詢都帶本人 `user_id`（CLAUDE.md §5 第 15 條）。
// 錯誤訊息只有操作名稱與代碼，不含路徑、逐字稿或原始錯誤訊息。
import {
  AnswerIdSchema,
  CardIdSchema,
  err,
  ok,
  tryCatchAsync,
  type AnswerFailure,
  type AnswerId,
  type AppError,
  type CardId,
  type ChunkHitEntry,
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

/** `/chunks` 的目標之一：本人的 Reviewing 卡（`id` 遞增；§4.16.6 第 4 點）。 */
export type ReviewingCard = { readonly id: CardId; readonly chunk: string };

/** 無稿重答對應的首答（§4.16.6 第 2 點）；jsonb 欄位由呼叫端驗證。 */
export type PriorFirstAnswer = {
  readonly status: 'uploaded' | 'transcribed' | 'diagnosed' | 'failed';
  readonly diagnosis: unknown;
  readonly upgradeChunks: unknown;
};

/** `/chunks` 成功時一次寫入的三個欄位（§4.16.2）。 */
export type ChunkHitsWrite = {
  readonly hits: readonly ChunkHitEntry[];
  readonly targetCount: number;
  readonly fullHitCount: number;
};

/** `POST /retry/:answerId` 讀的列（§4.16.3）：`AnswerRow` 再加 `failure`、`audio_path`；`failure` 由呼叫端用 `AnswerFailureSchema` 解析。 */
export type RetryRow = AnswerRow & { readonly failure: unknown; readonly audioPath: string | null };

/** 重送成功時一次寫入的欄位（§4.16.3 重做表、§4.16.6 第 5 點步驟 8）；一律同時 `failure = null`。 */
export type RetryWrite =
  | {
      readonly step: 'stt';
      readonly transcript: string;
      readonly wordTimings: readonly WordTiming[];
      readonly speechDurationMs: number;
      readonly sttProvider: string;
    }
  | ({ readonly step: 'diagnose' } & DiagnosisWrite)
  | { readonly step: 'chunks'; readonly status: 'transcribed' | 'diagnosed'; readonly hits: ChunkHitsWrite };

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
  /** 本人所有 `state = 'reviewing'` 的卡，`id` 遞增。 */
  readonly readReviewingCards: () => Res<readonly ReviewingCard[]>;
  /**
   * 無稿重答 `id` 對應的首答：同 `user_id`、同 `question_id`、`kind = 'first'`、`(created_at, id)` 小於這一列之中最大的一筆；
   * 找不到（或 `id` 不是本人的列）→ null。
   */
  readonly findPriorFirstAnswer: (id: AnswerId) => Res<PriorFirstAnswer | null>;
  /** 條件式寫三個命中欄位：`where id = :id and status in ('transcribed', 'diagnosed')`；寫到 1 列 → true，0 列 → false。 */
  readonly writeChunkHits: (id: AnswerId, write: ChunkHitsWrite) => Res<boolean>;
  /** 條件式寫 `failed`（`failure.step = 'chunks'`）：`where id = :id and status in ('transcribed', 'diagnosed')`；1 列 → true，0 列 → false。 */
  readonly failChunks: (id: AnswerId, failure: AnswerFailure) => Res<boolean>;
  /** 條件式把一張卡從 reviewing 改成 mastered（只寫 `state`、`due_date`；§4.8.1）；改到 1 列 → true，0 列（已 mastered 等）→ false。 */
  readonly markCardMastered: (id: CardId) => Res<boolean>;
  /** 重送用：依 id 讀本人的列（含 `failure`、`audio_path`）；不存在或不是本人的 → null。 */
  readonly readRetryAnswer: (id: AnswerId) => Res<RetryRow | null>;
  /** 重送成功：`where id = :id and status = 'failed'`，寫目標狀態、結果欄位與 `failure = null`；1 列 → true，0 列 → false。 */
  readonly completeRetry: (id: AnswerId, write: RetryWrite) => Res<boolean>;
  /** 重送再失敗：`where id = :id and status = 'failed'`，把 `failure` 整個換成新的；1 列 → true，0 列 → false。 */
  readonly failRetry: (id: AnswerId, failure: AnswerFailure) => Res<boolean>;
  /**
   * 把 `selected_upgrade_indexes` 合併進首答列的 `diagnosis`（§4.16.6 第 1 點）：讀出現有 `diagnosis`、伺服器端合併（保留其他鍵），
   * 以 `where id = :id and kind = 'first' and status = 'diagnosed'` 寫回整份；寫到 1 列 → true，0 列（列不見或狀態已變）→ false。
   */
  readonly writeSelectedUpgradeIndexes: (id: AnswerId, indexes: readonly number[]) => Res<boolean>;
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
const AnswerRawSchema = z.object({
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
});
const toAnswerRow = (r: z.infer<typeof AnswerRawSchema>): AnswerRow => ({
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
});
const AnswerRowSchema = AnswerRawSchema.transform(toAnswerRow);
const RETRY_COLUMNS = `${ANSWER_COLUMNS}, failure, audio_path`;
const RetryRowSchema = AnswerRawSchema.extend({ failure: z.unknown(), audio_path: z.string().nullable() }).transform(
  (r): RetryRow => ({ ...toAnswerRow(r), failure: r.failure, audioPath: r.audio_path }),
);
const QuestionTextSchema = z.object({ text: z.string() });
const DiagnosisColumnSchema = z.object({ diagnosis: z.record(z.string(), z.unknown()).nullable() });
const ReviewingCardRowSchema = z.object({ id: CardIdSchema, chunk: z.string() });
const AnswerPositionSchema = z.object({ question_id: QuestionIdSchema, created_at: z.string().min(1) });
const PriorFirstRowSchema = z
  .object({
    status: z.enum(['uploaded', 'transcribed', 'diagnosed', 'failed']),
    diagnosis: z.unknown(),
    upgrade_chunks: z.unknown(),
  })
  .transform((r): PriorFirstAnswer => ({ status: r.status, diagnosis: r.diagnosis, upgradeChunks: r.upgrade_chunks }));
/** `/chunks` 接受的狀態（§4.16.6 第 5 點步驟 2、3）。 */
const CHUNKS_ACCEPTED = 'status.eq.transcribed,status.eq.diagnosed';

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
    readReviewingCards: async () => {
      const res = await runDb('select reviewing cards', () =>
        client.db.from('card').select('id, chunk').eq('user_id', userId).eq('state', 'reviewing').order('id', { ascending: true }),
      );
      if (!res.ok) return err(res.error);
      if (!Array.isArray(res.value)) return err({ kind: 'db_failed', message: 'card rows are invalid' });
      const cards: ReviewingCard[] = [];
      for (const raw of res.value) {
        const parsed = ReviewingCardRowSchema.safeParse(raw);
        if (!parsed.success) return err({ kind: 'db_failed', message: 'card row is invalid' });
        cards.push(parsed.data);
      }
      return ok(cards);
    },
    findPriorFirstAnswer: async (id) => {
      const here = await runDb('select evening_answer position', () =>
        client.db.from('evening_answer').select('question_id, created_at').eq('id', id).eq('user_id', userId).maybeSingle(),
      );
      if (!here.ok) return err(here.error);
      if (here.value === null || here.value === undefined) return ok(null);
      const pos = AnswerPositionSchema.safeParse(here.value);
      if (!pos.success) return err({ kind: 'db_failed', message: 'evening_answer row is invalid' });
      const res = await runDb('select prior first answer', () =>
        client.db
          .from('evening_answer')
          .select('status, diagnosis, upgrade_chunks')
          .eq('user_id', userId)
          .eq('question_id', pos.data.question_id)
          .eq('kind', 'first')
          .or(`created_at.lt."${pos.data.created_at}",and(created_at.eq."${pos.data.created_at}",id.lt.${id})`)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(1),
      );
      if (!res.ok) return err(res.error);
      if (!Array.isArray(res.value) || res.value.length === 0) return ok(null);
      const parsed = PriorFirstRowSchema.safeParse(res.value[0]);
      if (!parsed.success) return err({ kind: 'db_failed', message: 'evening_answer row is invalid' });
      return ok(parsed.data);
    },
    writeChunkHits: async (id, write) => {
      const values = { chunk_hits: write.hits, chunk_target_count: write.targetCount, chunk_full_hit_count: write.fullHitCount };
      const res = await runDb('update evening_answer chunk hits', () =>
        client.db.from('evening_answer').update(values).eq('id', id).eq('user_id', userId).or(CHUNKS_ACCEPTED).select('id'),
      );
      if (!res.ok) return err(res.error);
      return ok(Array.isArray(res.value) && res.value.length > 0);
    },
    failChunks: async (id, failure) => {
      const res = await runDb('update evening_answer failure', () =>
        client.db
          .from('evening_answer')
          .update({ status: 'failed', failure })
          .eq('id', id)
          .eq('user_id', userId)
          .or(CHUNKS_ACCEPTED)
          .select('id'),
      );
      if (!res.ok) return err(res.error);
      return ok(Array.isArray(res.value) && res.value.length > 0);
    },
    markCardMastered: async (id) => {
      const res = await runDb('update card mastered', () =>
        client.db
          .from('card')
          .update({ state: 'mastered', due_date: null })
          .eq('id', id)
          .eq('user_id', userId)
          .eq('state', 'reviewing')
          .select('id'),
      );
      if (!res.ok) return err(res.error);
      return ok(Array.isArray(res.value) && res.value.length > 0);
    },
    readRetryAnswer: async (id) => {
      const res = await runDb('select evening_answer retry row', () =>
        client.db.from('evening_answer').select(RETRY_COLUMNS).eq('id', id).eq('user_id', userId).maybeSingle(),
      );
      if (!res.ok) return err(res.error);
      if (res.value === null || res.value === undefined) return ok(null);
      const parsed = RetryRowSchema.safeParse(res.value);
      if (!parsed.success) return err({ kind: 'db_failed', message: 'evening_answer row is invalid' });
      return ok(parsed.data);
    },
    completeRetry: async (id, write) => {
      const values = retryValues(write);
      const res = await runDb('update evening_answer retry', () =>
        client.db.from('evening_answer').update(values).eq('id', id).eq('user_id', userId).eq('status', 'failed').select('id'),
      );
      if (!res.ok) return err(res.error);
      return ok(Array.isArray(res.value) && res.value.length > 0);
    },
    failRetry: async (id, failure) => {
      const res = await runDb('update evening_answer failure', () =>
        client.db.from('evening_answer').update({ failure }).eq('id', id).eq('user_id', userId).eq('status', 'failed').select('id'),
      );
      if (!res.ok) return err(res.error);
      return ok(Array.isArray(res.value) && res.value.length > 0);
    },
    writeSelectedUpgradeIndexes: async (id, indexes) => {
      const current = await runDb('select evening_answer diagnosis', () =>
        client.db.from('evening_answer').select('diagnosis').eq('id', id).eq('user_id', userId).maybeSingle(),
      );
      if (!current.ok) return err(current.error);
      if (current.value === null || current.value === undefined) return ok(false);
      const row = DiagnosisColumnSchema.safeParse(current.value);
      if (!row.success) return err({ kind: 'db_failed', message: 'evening_answer row is invalid' });
      const base = row.data.diagnosis === null ? {} : row.data.diagnosis;
      const merged = { ...base, selected_upgrade_indexes: [...indexes] };
      const res = await runDb('update evening_answer upgrade selection', () =>
        client.db
          .from('evening_answer')
          .update({ diagnosis: merged })
          .eq('id', id)
          .eq('user_id', userId)
          .eq('kind', 'first')
          .eq('status', 'diagnosed')
          .select('id'),
      );
      if (!res.ok) return err(res.error);
      return ok(Array.isArray(res.value) && res.value.length > 0);
    },
  };
}

/** 重送成功寫入的欄位（一律 `failure = null`；§4.16.3）。 */
function retryValues(write: RetryWrite): Record<string, unknown> {
  switch (write.step) {
    case 'stt':
      return {
        status: 'transcribed',
        failure: null,
        transcript: write.transcript,
        word_timings: write.wordTimings,
        speech_duration_ms: write.speechDurationMs,
        stt_provider: write.sttProvider,
      };
    case 'diagnose':
      return {
        status: 'diagnosed',
        failure: null,
        diagnosis: write.diagnosis,
        upgrade_chunks: write.upgradeChunks,
        rewrite_text: write.rewriteText,
        pause_count: write.pauseCount,
        filler_count: write.fillerCount,
        wpm: write.wpm,
        llm_model: write.llmModel,
      };
    case 'chunks':
      return {
        status: write.status,
        failure: null,
        chunk_hits: write.hits.hits,
        chunk_target_count: write.hits.targetCount,
        chunk_full_hit_count: write.hits.fullHitCount,
      };
    default: {
      const unreachable: never = write;
      return unreachable;
    }
  }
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
