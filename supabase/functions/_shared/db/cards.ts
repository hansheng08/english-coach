// CardDb：建卡、讀卡、補齊（ARCHITECTURE §4.17、§4.22）。每個查詢都帶 user_id（§4.12.5）；
// 使用者 client 與 secret client 共用（T-025b 的 daily-prep 直接呼叫 applyCardEnrichment）。
// 不送 chunk_key、不自己算 key（CLAUDE.md §5 第 22 條）。錯誤訊息只含操作名稱與錯誤碼，不含使用者文字。
import {
  CardSchema,
  err,
  ok,
  type AppError,
  type Card,
  type CardEnrichment,
  type CardId,
  type CreateCardRequest,
  type CreateCardResponse,
  type Result,
  type UserId,
} from '@english-coach/contracts';
import { z } from 'zod';
import type { SupabaseEnv } from '../config/env.ts';
import type { AuthContext } from './auth.ts';
import { createUserClient, runDb, type DbResponse, type PlanQuery } from './client.ts';

/** CardDb 用到的 supabase-js 介面：可連續 `.eq()` 的查詢鏈加 `rpc`。 */
export interface CardDbClient {
  from(table: string): PlanQuery;
  rpc(fn: string, args: Readonly<Record<string, unknown>>): PromiseLike<DbResponse<unknown>>;
}

type Res<T> = Promise<Result<T, AppError>>;

const CARD_COLUMNS =
  'id, chunk, meaning_zh, example_en, synonyms, source_sentence, source_type, state, correct_count, interval_step, due_date, priority_new, tts_path, generated_by, created_at, mastered_at';

const RowSchema = z.record(z.string(), z.unknown());

/** 資料庫列（snake_case）→ `Card`；多出的欄位（例如 chunk_key）直接忽略；之後一律經 CardSchema 驗證。 */
function cardFromRow(row: Readonly<Record<string, unknown>>): Result<Card, AppError> {
  const parsed = CardSchema.safeParse({
    id: row['id'],
    chunk: row['chunk'],
    meaningZh: row['meaning_zh'],
    exampleEn: row['example_en'],
    synonyms: row['synonyms'],
    sourceSentence: row['source_sentence'],
    sourceType: row['source_type'],
    schedule: {
      state: row['state'],
      correctCount: row['correct_count'],
      intervalStep: row['interval_step'],
      dueDate: row['due_date'],
    },
    priorityNew: row['priority_new'],
    ttsPath: row['tts_path'],
    generatedBy: row['generated_by'],
    createdAt: row['created_at'],
    masteredAt: row['mastered_at'],
  });
  return parsed.success ? ok(parsed.data) : err({ kind: 'db_failed', message: 'card row has an unexpected shape' });
}

/** 讀一張卡（只讀本人的）；不存在或不是本人的 → ok(null)。 */
export async function readCard(client: CardDbClient, userId: UserId, cardId: CardId): Res<Card | null> {
  const res = await runDb('select card', () =>
    client.from('card').select(CARD_COLUMNS).eq('id', cardId).eq('user_id', userId).maybeSingle(),
  );
  if (!res.ok) return err(res.error);
  if (res.value === null) return ok(null);
  const row = RowSchema.safeParse(res.value);
  if (!row.success) return err({ kind: 'db_failed', message: 'select card returned an unexpected shape' });
  return cardFromRow(row.data);
}

const CreateCardRpcSchema = z
  .array(z.object({ r_card: RowSchema, r_already_collected: z.boolean() }))
  .length(1);

/**
 * 建卡（§4.22.6）：呼叫 SQL 函式 `create_card`；`priorityNew` 原樣傳成 `p_priority_new`（POST /cards 傳 false，upgrade 傳 true）。
 * 任何 RPC 錯誤或回傳形狀不符一律 `db_failed`；形狀不符時不猜、不改讀其他欄位。
 */
export async function createCard(
  client: CardDbClient,
  userId: UserId,
  req: CreateCardRequest,
  priorityNew: boolean,
): Res<CreateCardResponse> {
  const res = await runDb('create_card', () =>
    client.rpc('create_card', {
      p_user_id: userId,
      p_chunk: req.chunk,
      p_source_sentence: req.sourceSentence ?? null,
      p_source_type: req.sourceType,
      p_meaning_zh: req.meaningZh ?? null,
      p_example_en: req.exampleEn ?? null,
      p_synonyms: req.synonyms ?? null,
      p_priority_new: priorityNew,
    }),
  );
  if (!res.ok) return err({ kind: 'db_failed', message: res.error.message });
  const shape = CreateCardRpcSchema.safeParse(res.value);
  const first = shape.success ? shape.data[0] : undefined;
  if (first === undefined) return err({ kind: 'db_failed', message: 'create_card returned an unexpected shape' });
  const card = cardFromRow(first.r_card);
  if (!card.ok) return err(card.error);
  return ok({ card: card.value, alreadyCollected: first.r_already_collected });
}

const notFound = (): AppError => ({ kind: 'not_found', entity: 'card', message: 'card not found' });

/**
 * 只補空欄位（§4.17）：呼叫 `apply_card_enrichment`。沒有符合的列（不存在或不是這位使用者的）→ `not_found`；
 * supabase-js 在這種情況回 `null` 還是欄位全為 null 的物件**未驗證**，所以兩種都當成 `not_found`。
 */
export async function applyCardEnrichment(
  client: CardDbClient,
  userId: UserId,
  cardId: CardId,
  e: CardEnrichment,
): Res<Card> {
  const res = await runDb('apply_card_enrichment', () =>
    client.rpc('apply_card_enrichment', {
      p_user_id: userId,
      p_card_id: cardId,
      p_example_en: e.exampleEn,
      p_meaning_zh: e.meaningZh,
      p_synonyms: e.synonyms,
      p_generated_by: e.generatedBy,
    }),
  );
  if (!res.ok) return err(res.error);
  if (res.value === null) return err(notFound());
  const row = RowSchema.safeParse(res.value);
  if (!row.success) return err({ kind: 'db_failed', message: 'apply_card_enrichment returned an unexpected shape' });
  if (row.data['id'] === null) return err(notFound());
  return cardFromRow(row.data);
}

/** endpoint 拿到的入口：沒有 client、沒有 `{ data, error }`（ADR-008 修訂 1）；`user_id` 已綁定。 */
export type CardDb = {
  readonly readCard: (id: CardId) => Res<Card | null>;
  readonly createCard: (req: CreateCardRequest, priorityNew: boolean) => Res<CreateCardResponse>;
  readonly applyCardEnrichment: (id: CardId, e: CardEnrichment) => Res<Card>;
};

export function cardDbFrom(client: CardDbClient, userId: UserId): CardDb {
  return {
    readCard: (id) => readCard(client, userId, id),
    createCard: (req, priorityNew) => createCard(client, userId, req, priorityNew),
    applyCardEnrichment: (id, e) => applyCardEnrichment(client, userId, id, e),
  };
}

/** index.ts 的接線：使用者身分，受 RLS 限制。 */
export function createCardDb(ctx: AuthContext, env: SupabaseEnv): CardDb {
  const user = createUserClient(ctx, env);
  return cardDbFrom({ from: (table) => user.plan.from(table), rpc: (fn, args) => user.rpc(fn, args) }, ctx.userId);
}
