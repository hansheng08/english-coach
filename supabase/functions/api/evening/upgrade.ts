import {
  EveningUpgradeRequestSchema,
  EveningUpgradeResponseSchema,
  httpStatusOf,
  toApiErrorBody,
  UpgradeChunkSchema,
  type AppError,
} from '@english-coach/contracts';
import { z } from 'zod';
import type { AuthContext } from '../../_shared/db/auth.ts';
import type { CardDb } from '../../_shared/db/cards.ts';
import type { EveningStore } from '../../_shared/db/evening-store.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type UpgradeRouteDeps = {
  readonly eveningStore: (ctx: AuthContext) => EveningStore;
  readonly cardDb: (ctx: AuthContext) => CardDb;
  /** 單行 log，不含文字、id 或錯誤訊息。 */
  readonly log: (line: string) => void;
};
type UpgradeRoute = (req: Request, ctx: AuthContext, deps: UpgradeRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

const invalid = (path: string, message: string): AppError => ({
  kind: 'validation',
  message: 'invalid request',
  issues: [{ path, message }],
});

async function readJson(req: Request): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }> {
  try {
    return { ok: true, value: (await req.json()) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * POST /evening/upgrade（ARCHITECTURE §4.16.6 第 1 點、§4.22.6）：驗證 → 讀首答列 → 檢查索引 →
 * 先寫 `diagnosis.selected_upgrade_indexes` → 依索引遞增逐一經 `createCard`（`priorityNew = true`）建卡。
 * 建卡失敗時索引已寫入、不回滾。不呼叫 LLM。
 */
export const postEveningUpgrade: UpgradeRoute = async (req, ctx, deps) => {
  const body = await readJson(req);
  if (!body.ok) return failure(invalid('body', 'body must be JSON'));
  const parsed = EveningUpgradeRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    return failure({
      kind: 'validation',
      message: 'invalid request',
      issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
    });
  }
  const { answerId, chunkIndexes } = parsed.data;
  const store = deps.eveningStore(ctx);

  const notFound: AppError = { kind: 'not_found', entity: 'answer', message: 'answer not found' };
  const read = await store.readAnswer(answerId);
  if (!read.ok) return failure(read.error);
  const row = read.value;
  if (row === null || row.kind !== 'first' || row.status !== 'diagnosed') return failure(notFound);

  const chunks = z.array(UpgradeChunkSchema).safeParse(row.upgradeChunks);
  if (!chunks.success) return failure({ kind: 'db_failed', message: 'stored upgrade chunks are invalid' });

  const sorted = [...new Set(chunkIndexes)].sort((a, b) => a - b);
  if (sorted.length !== chunkIndexes.length) return failure(invalid('chunkIndexes', 'chunkIndexes must not repeat'));
  if (sorted.some((i) => i < 0 || i >= chunks.data.length)) {
    return failure(invalid('chunkIndexes', 'chunkIndexes out of range'));
  }

  const wrote = await store.writeSelectedUpgradeIndexes(answerId, sorted);
  if (!wrote.ok) {
    deps.log('evening upgrade kind=db_failed');
    return failure(wrote.error);
  }
  // 條件式寫入沒寫到列：重讀已證明列存在且是 diagnosed，所以只可能是中途被改（競態）；回 404 與不存在同樣處理。
  if (!wrote.value) return failure(notFound);

  const cardDb = deps.cardDb(ctx);
  const items = [];
  for (const index of sorted) {
    const chunk = chunks.data[index];
    if (chunk === undefined) return failure({ kind: 'internal', message: 'upgrade chunk index out of range' });
    const created = await cardDb.createCard(
      { chunk: chunk.chunk, meaningZh: chunk.meaning_zh, exampleEn: chunk.example_en, sourceType: 'evening' },
      true,
    );
    if (!created.ok) {
      deps.log('evening upgrade kind=db_failed');
      return failure(created.error);
    }
    items.push({ index, card: created.value.card, alreadyCollected: created.value.alreadyCollected });
  }

  const response = EveningUpgradeResponseSchema.safeParse({ answerId, items });
  if (!response.success) return failure({ kind: 'internal', message: 'upgrade response failed its own schema' });
  return new Response(JSON.stringify(response.data), { status: 200, headers: JSON_HEADERS });
};
