import {
  CardIdSchema,
  CardLookupRequestSchema,
  CardLookupResponseSchema,
  CreateCardRequestSchema,
  CreateCardResponseSchema,
  httpStatusOf,
  toApiErrorBody,
  type AppError,
  type CardEnrichment,
  type CreateCardRequest,
} from '@english-coach/contracts';
import { checkExampleEn, checkMeaningZh, checkSynonyms } from '@english-coach/domain';
import { enrichCard } from '../_shared/ai/enrich.ts';
import { lookupSelection } from '../_shared/ai/lookup.ts';
import type { CardDb } from '../_shared/db/cards.ts';
import type { AuthContext } from '../_shared/db/auth.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import type { UserDb } from '../_shared/db/user-db.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { loadProviderPick } from '../_shared/settings/provider-settings.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type CardRouteDeps = {
  readonly now: () => Date;
  readonly cardDb: (ctx: AuthContext) => CardDb;
  readonly userDb: (ctx: AuthContext) => UserDb;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  readonly providers: Registry;
  /** 記帳失敗只留一行 log（不含使用者文字）。 */
  readonly log: (line: string) => void;
  readonly params?: Readonly<Record<string, string>>;
};
type CardRoute = (req: Request, ctx: AuthContext, deps: CardRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

const ok200 = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: JSON_HEADERS });

async function readJson(req: Request): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }> {
  try {
    return { ok: true, value: (await req.json()) as unknown };
  } catch {
    return { ok: false };
  }
}

const invalidBody = (): Response =>
  failure({ kind: 'validation', message: 'invalid request', issues: [{ path: 'body', message: 'body must be JSON' }] });

/** POST /cards（ARCHITECTURE §4.22.5）：不呼叫 LLM 與 TTS；一律 200，用 `alreadyCollected` 區分新建與重複。 */
export const postCards: CardRoute = async (req, ctx, deps) => {
  const body = await readJson(req);
  if (!body.ok) return invalidBody();
  const parsed = CreateCardRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    return failure({
      kind: 'validation',
      message: 'invalid request',
      issues: parsed.error.issues.map((i) => ({
        path: i.path.map(String).join('.'),
        message: i.code === 'unrecognized_keys' ? `unrecognized keys: ${i.keys.join(', ')}` : i.message,
      })),
    });
  }
  // AC-T27-1：有值的欄位套 E1／S1／C3，並寫入 trim 後的值；省略的欄位不檢查。
  const { exampleEn, synonyms, meaningZh, ...rest } = parsed.data;
  const checked: CreateCardRequest = { ...rest };
  const fieldFail = (field: string, e: AppError): Response =>
    failure(
      e.kind === 'validation'
        ? { ...e, issues: e.issues.map((i) => ({ path: field, message: i.message })) }
        : e,
    );
  if (exampleEn !== undefined) {
    const r = checkExampleEn(exampleEn, rest.chunk);
    if (!r.ok) return fieldFail('exampleEn', r.error);
    checked.exampleEn = r.value;
  }
  if (synonyms !== undefined) {
    const r = checkSynonyms(synonyms, rest.chunk);
    if (!r.ok) return fieldFail('synonyms', r.error);
    checked.synonyms = [...r.value];
  }
  if (meaningZh !== undefined) {
    const r = checkMeaningZh(meaningZh);
    if (!r.ok) return fieldFail('meaningZh', r.error);
    checked.meaningZh = r.value;
  }
  const created = await deps.cardDb(ctx).createCard(checked, false);
  if (!created.ok) return failure(created.error);
  const response = CreateCardResponseSchema.safeParse(created.value);
  if (!response.success) return failure({ kind: 'internal', message: 'cards response failed its own schema' });
  return ok200(response.data);
};

/** POST /cards/lookup（§5.8.2）：一次 LLM 呼叫；實際呼叫過才寫一筆 provider_call；不寫卡。 */
export const postCardsLookup: CardRoute = async (req, ctx, deps) => {
  const body = await readJson(req);
  if (!body.ok) return invalidBody();
  const parsed = CardLookupRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    return failure({
      kind: 'validation',
      message: 'invalid request',
      issues: parsed.error.issues.map((i) => ({
        path: i.path.map(String).join('.'),
        message: i.code === 'unrecognized_keys' ? `unrecognized keys: ${i.keys.join(', ')}` : i.message,
      })),
    });
  }
  const settings = deps.settingsStore(ctx);
  const pick = await loadProviderPick(settings);
  if (!pick.ok) return failure(pick.error);
  const startedAt = deps.now().getTime();
  // 用量接線（ARCHITECTURE §4.15.6、ADR-019 決定 4）：本檔唯一的 resolve 呼叫點。
  const used = await settings.paidUsageThisMonthNtd(new Date(startedAt));
  if (!used.ok) return failure(used.error);
  const provider = deps.providers.resolve('llm', pick.value, used.value);
  if (!provider.ok) return failure(provider.error);

  const model = pick.value.llm.model;
  const meaning = await lookupSelection(provider.value, parsed.data, model);
  const record: ProviderCallRecord = {
    capability: 'llm',
    provider: provider.value.id,
    model,
    tier: provider.value.tier,
    errorKind: meaning.ok ? null : meaning.error.kind,
    latencyMs: deps.now().getTime() - startedAt,
  };
  const recorded = await deps.userDb(ctx).insertProviderCall(record);
  if (!recorded.ok) deps.log(`cards lookup recordCall kind=${recorded.error.kind}`);
  if (!meaning.ok) return failure(meaning.error);

  const response = CardLookupResponseSchema.safeParse({
    meaningZh: meaning.value,
    meta: { llmModel: model, provider: provider.value.id },
  });
  if (!response.success) return failure({ kind: 'internal', message: 'lookup response failed its own schema' });
  return ok200(response.data);
};

/**
 * POST /cards/:id/enrich（§4.17、§5.8.3）：三欄都已有值就不呼叫 LLM；否則一次 LLM 呼叫，只補空的欄位。
 * 失敗時卡片不變、回錯誤。不產生 TTS。
 */
export const postCardEnrich: CardRoute = async (_req, ctx, deps) => {
  const id = CardIdSchema.safeParse(deps.params?.['id']);
  if (!id.success) {
    return failure({ kind: 'validation', message: 'unknown route', issues: [{ path: 'route', message: 'unknown route' }] });
  }
  const cards = deps.cardDb(ctx);
  const read = await cards.readCard(id.data);
  if (!read.ok) return failure(read.error);
  const card = read.value;
  if (card === null) return failure({ kind: 'not_found', entity: 'card', message: 'card not found' });
  if (card.exampleEn !== null && card.meaningZh !== null && card.synonyms.length > 0) return ok200(card);

  const settings = deps.settingsStore(ctx);
  const pick = await loadProviderPick(settings);
  if (!pick.ok) return failure(pick.error);
  const startedAt = deps.now().getTime();
  const used = await settings.paidUsageThisMonthNtd(new Date(startedAt));
  if (!used.ok) return failure(used.error);
  const provider = deps.providers.resolve('llm', pick.value, used.value);
  if (!provider.ok) return failure(provider.error);

  const model = pick.value.llm.model;
  const enriched = await enrichCard(
    provider.value,
    { chunk: card.chunk, sourceSentence: card.sourceSentence, meaningZh: card.meaningZh },
    model,
  );
  const record: ProviderCallRecord = {
    capability: 'llm',
    provider: provider.value.id,
    model,
    tier: provider.value.tier,
    errorKind: enriched.ok ? null : enriched.error.kind,
    latencyMs: deps.now().getTime() - startedAt,
  };
  const recorded = await deps.userDb(ctx).insertProviderCall(record);
  if (!recorded.ok) deps.log(`cards enrich recordCall kind=${recorded.error.kind}`);
  if (!enriched.ok) return failure(enriched.error);

  // 只帶空欄位的值；沒有任何要補的就傳 null（先寫的贏，不把 generated_by 標成這次的模型）。
  const fill = {
    exampleEn: card.exampleEn === null ? enriched.value.exampleEn : null,
    meaningZh: card.meaningZh === null ? enriched.value.meaningZh : null,
    synonyms: card.synonyms.length === 0 ? [...enriched.value.synonyms] : null,
  };
  if (fill.exampleEn === null && fill.meaningZh === null && fill.synonyms === null) return ok200(card);
  const enrichment: CardEnrichment = { ...fill, generatedBy: model };
  const applied = await cards.applyCardEnrichment(id.data, enrichment);
  if (!applied.ok) return failure(applied.error);
  return ok200(applied.value);
};
