// ShadowStore：POST /shadow/attempts 要用的資料入口（ARCHITECTURE §4.18、§4.18.1、§4.12.1）。使用者 client、受 RLS 限制；
// 對外只有回 Result 的函式，不交出 client（ADR-008 修訂 1）；每個查詢都帶本人 `user_id`（CLAUDE.md §5 第 15 條）。
// 錯誤訊息只有操作名稱與代碼，不含路徑、辨識文字或原始錯誤訊息。
import {
  err,
  ok,
  ShadowItemsSchema,
  tryCatchAsync,
  type AppError,
  type PlanDate,
  type ProviderId,
  type Result,
  type ShadowItem,
  type StoragePath,
  type UserId,
} from '@english-coach/contracts';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseEnv } from '../config/env.ts';
import type { AuthContext } from './auth.ts';
import { planDbClientFrom, runDb, type PlanDbClient, type StorageError } from './client.ts';

const AUDIO_BUCKET = 'audio';

type Res<T> = Promise<Result<T, AppError>>;

/** 要寫進 `shadow_attempt` 的一列；欄位照 T-006 migration 給 authenticated 的 `grant insert (…)`，不含 `user_id`（取自 AuthContext）。 */
export type ShadowAttemptInsert = {
  readonly planDate: PlanDate;
  readonly itemIndex: number;
  readonly audioPath: StoragePath;
  readonly recognizedText: string;
  readonly accuracy: number;
  readonly speedRatio: number;
  readonly pronScore: number | null;
  readonly sttProvider: ProviderId;
  readonly pronProvider: ProviderId | null;
  readonly passed: boolean;
};

export type ShadowStore = {
  /** 只看 `status = 'ready'` 的計畫；計畫不存在、不是 ready、或那一句不存在 → null。 */
  readonly readShadowItem: (planDate: PlanDate, itemIndex: number) => Res<ShadowItem | null>;
  /** 把正規化 WAV 傳到 `audio` bucket（`upsert: false`）。 */
  readonly uploadAudio: (path: StoragePath, wav: Uint8Array) => Res<null>;
  readonly insertAttempt: (row: ShadowAttemptInsert) => Res<null>;
};

/** ShadowStore 用到的 client：查詢鏈與 `audio` bucket 的上傳。 */
export interface ShadowDbClient {
  readonly db: PlanDbClient;
  readonly audio: {
    upload(
      path: string,
      body: Uint8Array,
      options: { readonly contentType: string; readonly upsert: boolean },
    ): PromiseLike<{ readonly error: StorageError | null }>;
  };
}

const uploadFailed = (): AppError => ({ kind: 'storage_failed', op: 'upload', message: 'storage upload failed' });
const shapeError = (op: string): AppError => ({ kind: 'db_failed', message: `${op} returned an unexpected shape` });

export function shadowStoreFrom(client: ShadowDbClient, userId: UserId): ShadowStore {
  return {
    readShadowItem: async (planDate, itemIndex) => {
      const res = await runDb('select daily_plan', () =>
        client.db
          .from('daily_plan')
          .select('shadow_items')
          .eq('user_id', userId)
          .eq('plan_date', planDate)
          .eq('status', 'ready')
          .maybeSingle(),
      );
      if (!res.ok) return err(res.error);
      const row: unknown = res.value;
      if (row === null || row === undefined) return ok(null);
      if (typeof row !== 'object' || Array.isArray(row) || !('shadow_items' in row)) return err(shapeError('select daily_plan'));
      const parsed = ShadowItemsSchema.safeParse(row.shadow_items);
      if (!parsed.success) return err(shapeError('select daily_plan'));
      return ok(parsed.data[itemIndex] ?? null);
    },
    uploadAudio: async (path, wav) => {
      const res = await tryCatchAsync(
        async () => await client.audio.upload(path, wav, { contentType: 'audio/wav', upsert: false }),
        uploadFailed,
      );
      if (!res.ok) return err(res.error);
      if (res.value.error !== null) return err(uploadFailed());
      return ok(null);
    },
    insertAttempt: async (row) => {
      const res = await runDb('insert shadow_attempt', () =>
        client.db.from('shadow_attempt').insert({
          user_id: userId,
          plan_date: row.planDate,
          item_index: row.itemIndex,
          audio_path: row.audioPath,
          recognized_text: row.recognizedText,
          accuracy: row.accuracy,
          speed_ratio: row.speedRatio,
          pron_score: row.pronScore,
          stt_provider: row.sttProvider,
          pron_provider: row.pronProvider,
          passed: row.passed,
        }),
      );
      if (!res.ok) return err(res.error);
      return ok(null);
    },
  };
}

/** index.ts 的接線：使用者身分，受 RLS 限制。 */
export function createShadowStore(ctx: AuthContext, env: SupabaseEnv): ShadowStore {
  const sb = createClient(env.url, env.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${ctx.accessToken}` } },
  });
  const client: ShadowDbClient = {
    db: planDbClientFrom(sb),
    audio: {
      upload: async (path, body, options) => {
        const { error } = await sb.storage.from(AUDIO_BUCKET).upload(path, body, options);
        return { error: error === null ? null : { message: error.message } };
      },
    },
  };
  return shadowStoreFrom(client, ctx.userId);
}
