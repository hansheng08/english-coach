import {
  AnswerIdSchema,
  ChunkHitsSchema,
  httpStatusOf,
  toApiErrorBody,
  UpgradeChunkSchema,
  type AnswerFailure,
  type AnswerId,
  type AppError,
  type CardId,
  type Result,
  err,
  ok,
} from '@english-coach/contracts';
import { detectChunkHits, normalizeChunkWords, scoreChunkHits } from '@english-coach/domain';
import { z } from 'zod';
import type { AuthContext } from '../../_shared/db/auth.ts';
import type { EveningStore } from '../../_shared/db/evening-store.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type ChunksRouteDeps = {
  readonly now: () => Date;
  readonly eveningStore: (ctx: AuthContext) => EveningStore;
  /** 單行 log，不含逐字稿、id 或錯誤訊息。 */
  readonly log: (line: string) => void;
  readonly params?: Readonly<Record<string, string>>;
};
type ChunksRoute = (req: Request, ctx: AuthContext, deps: ChunksRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

const dbFailed = (message: string): AppError => ({ kind: 'db_failed', message });
const notFound = (): AppError => ({ kind: 'not_found', entity: 'answer', message: 'answer not found' });
const conflict = (answerId: AnswerId, message: string): AppError => ({ kind: 'conflict', entity: 'answer', message, answerId });

const SelectedIndexesSchema = z.array(z.number().int().min(0));

/**
 * 首答存的 `selected_upgrade_indexes`（§4.16.6 第 1、3 點）→ 升級語塊文字（索引遞增）。
 * 鍵不存在或 `[]` → 空；形狀不對或索引超出 `upgrade_chunks` 範圍 → `db_failed`。
 */
function selectedUpgradeTargets(diagnosis: unknown, upgradeChunks: unknown): Result<readonly string[], AppError> {
  if (typeof diagnosis !== 'object' || diagnosis === null || Array.isArray(diagnosis) || !('selected_upgrade_indexes' in diagnosis)) {
    return ok([]);
  }
  const indexes = SelectedIndexesSchema.safeParse(diagnosis.selected_upgrade_indexes);
  if (!indexes.success) return err(dbFailed('stored upgrade selection is invalid'));
  if (indexes.data.length === 0) return ok([]);
  const chunks = z.array(UpgradeChunkSchema).safeParse(upgradeChunks);
  if (!chunks.success) return err(dbFailed('stored upgrade selection is invalid'));
  const targets: string[] = [];
  for (const index of [...new Set(indexes.data)].sort((a, b) => a - b)) {
    const chunk = chunks.data[index];
    if (chunk === undefined) return err(dbFailed('stored upgrade selection is invalid'));
    targets.push(chunk.chunk);
  }
  return ok(targets);
}

/** 去重的 key（§4.16.6 第 4 點）：正規化後的字以空白連接。 */
const keyOf = (target: string): string => normalizeChunkWords(target).join(' ');

/** 條件式寫入回 0 列之後（§4.16.6 第 5 點步驟 0、1）：重讀；列不見 → 404、`failed`／`uploaded` → 409、其他 → 500。 */
async function settleLostWrite(store: EveningStore, id: AnswerId): Promise<AppError> {
  const again = await store.readAnswer(id);
  if (!again.ok) return again.error;
  if (again.value === null) return notFound();
  switch (again.value.status) {
    case 'failed':
    case 'uploaded':
      return conflict(id, 'answer cannot be scored in its current state');
    case 'transcribed':
    case 'diagnosed':
      return dbFailed('update evening_answer failed');
    default: {
      const unreachable: never = again.value.status;
      return unreachable;
    }
  }
}

/**
 * POST /evening/answers/:id/chunks（ARCHITECTURE §4.16.6）：讀列 → 狀態判斷 → 決定目標 → domain 算命中 → 寫三個欄位 → 逐張轉 Mastered。
 * 不呼叫 LLM 或任何供應商。
 */
export const postEveningChunks: ChunksRoute = async (_req, ctx, deps) => {
  const idResult = AnswerIdSchema.safeParse(deps.params?.['id']);
  if (!idResult.success) {
    return failure({ kind: 'validation', message: 'unknown route', issues: [{ path: 'route', message: 'unknown route' }] });
  }
  const id = idResult.data;
  const store = deps.eveningStore(ctx);

  const read = await store.readAnswer(id);
  if (!read.ok) return failure(read.error);
  const row = read.value;
  if (row === null) return failure(notFound());
  switch (row.status) {
    case 'failed':
    case 'uploaded':
      return failure(conflict(id, 'answer cannot be scored in its current state'));
    case 'transcribed':
    case 'diagnosed':
      break;
    default: {
      const unreachable: never = row.status;
      return unreachable;
    }
  }
  if (row.transcript === null) return failure(dbFailed('stored transcript is invalid'));
  const transcript = row.transcript;

  // 升級語塊目標：只有無稿重答、且對應首答是 diagnosed（§4.16.6 第 1～3 點）。
  let upgradeTargets: readonly string[] = [];
  if (row.kind === 'no_script') {
    const prior = await store.findPriorFirstAnswer(id);
    if (!prior.ok) return failure(prior.error);
    if (prior.value === null) {
      // 找不到首答：不是錯誤。
    } else if (prior.value.status === 'diagnosed') {
      const selected = selectedUpgradeTargets(prior.value.diagnosis, prior.value.upgradeChunks);
      if (!selected.ok) return failure(selected.error);
      upgradeTargets = selected.value;
    }
  }

  // Reviewing 卡以這次請求當下的狀態為準（重送時重新讀）。
  const cards = await store.readReviewingCards();
  if (!cards.ok) return failure(cards.error);

  const seen = new Set<string>();
  const targets: string[] = [];
  for (const target of [...upgradeTargets, ...cards.value.map((c) => c.chunk)]) {
    const key = keyOf(target);
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(target);
  }
  const hits = detectChunkHits(transcript, targets);
  const fullKeys = new Set(hits.filter((h) => h.level === 'full').map((h) => keyOf(h.target)));
  const toMaster: CardId[] = cards.value.filter((c) => fullKeys.has(keyOf(c.chunk))).map((c) => c.id);
  const score = scoreChunkHits(hits);

  // 寫入失敗：先寫 failed（step: 'chunks'），再回 500 db_failed（§4.16.6 第 5 點步驟 7）。
  const failWith = async (e: AppError): Promise<Response> => {
    const record: AnswerFailure = { step: 'chunks', error: toApiErrorBody(e).error, failed_at: deps.now().toISOString(), attempt: 1 };
    const written = await store.failChunks(id, record);
    if (!written.ok) deps.log('evening chunks kind=db_failed');
    return failure(e);
  };

  const wrote = await store.writeChunkHits(id, { hits, targetCount: hits.length, fullHitCount: score });
  if (!wrote.ok) {
    deps.log('evening chunks kind=db_failed');
    return await failWith(dbFailed('update evening_answer failed'));
  }
  if (!wrote.value) return failure(await settleLostWrite(store, id));

  for (const cardId of toMaster) {
    const mastered = await store.markCardMastered(cardId);
    if (!mastered.ok) {
      deps.log('evening chunks kind=db_failed');
      return await failWith(dbFailed('update card failed'));
    }
  }

  const body = ChunkHitsSchema.safeParse({
    answerId: id,
    kind: row.kind,
    hits,
    score,
    targetCount: hits.length,
    fullHitCount: score,
  });
  if (!body.success) return failure({ kind: 'internal', message: 'chunk hits failed their own schema' });
  return new Response(JSON.stringify(body.data), { status: 200, headers: JSON_HEADERS });
};
