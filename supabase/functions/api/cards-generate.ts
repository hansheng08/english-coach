import {
  CardGenerateRequestSchema,
  err,
  httpStatusOf,
  toApiErrorBody,
  type AppError,
  type AppErrorKind,
  type CardStreamEvent,
  type ProviderError,
  type ProviderErrorKind,
  type Result,
  type StreamChunk,
} from '@english-coach/contracts';
import { buildGenerateCardRequest, GENERATE_CARD_TIMEOUT_MS, parseCardStream } from '../_shared/ai/generate-card.ts';
import type { AuthContext } from '../_shared/db/auth.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import type { UserDb } from '../_shared/db/user-db.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { loadProviderPick } from '../_shared/settings/provider-settings.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type GenerateRouteDeps = {
  readonly now: () => Date;
  readonly userDb: (ctx: AuthContext) => UserDb;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  readonly providers: Registry;
  readonly log: (line: string) => void;
};
type GenerateRoute = (req: Request, ctx: AuthContext, deps: GenerateRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;
const NDJSON_HEADERS = { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

/** 串流的 error 事件只會是供應商層的種類；其餘（不會發生）記成 invalid_response。 */
function providerKindOf(kind: AppErrorKind): ProviderErrorKind {
  switch (kind) {
    case 'quota_exhausted':
    case 'rate_limited':
    case 'unavailable':
    case 'timeout':
    case 'auth':
    case 'region_blocked':
    case 'invalid_response':
    case 'not_configured':
    case 'paid_not_allowed':
      return kind;
    default:
      return 'invalid_response';
  }
}

/** 從開始算 `ms` 毫秒；到時送 `timeout`（錯誤）後結束，不再等來源（串流不重試）。 */
async function* withDeadline(
  src: AsyncIterable<Result<StreamChunk, ProviderError>>,
  ms: number,
  timeoutError: ProviderError,
): AsyncGenerator<Result<StreamChunk, ProviderError>> {
  const it = src[Symbol.asyncIterator]();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<'expired'>((resolve) => {
    timer = setTimeout(() => {
      resolve('expired');
    }, Math.max(0, ms));
  });
  try {
    for (;;) {
      const step = await Promise.race([it.next(), expired]);
      if (step === 'expired') {
        yield err(timeoutError);
        return;
      }
      if (step.done === true) return;
      yield step.value;
      if (!step.value.ok) return;
    }
  } finally {
    clearTimeout(timer);
    // 來源可能還卡著：不等它。
    if (it.return !== undefined) void Promise.resolve(it.return()).catch(() => undefined);
  }
}

/**
 * POST /cards/generate（§5.1、§5.8.4）：回 NDJSON，一行一個 CardStreamEvent。
 * 不寫 card、不重試；串流結束後寫一筆 provider_call。
 */
export const postCardsGenerate: GenerateRoute = async (req, ctx, deps) => {
  let json: unknown;
  try {
    json = (await req.json()) as unknown;
  } catch {
    return failure({ kind: 'validation', message: 'invalid request', issues: [{ path: 'body', message: 'body must be JSON' }] });
  }
  const parsed = CardGenerateRequestSchema.safeParse(json);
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
  // 用量接線（§4.15.6、ADR-019 決定 4）。
  const used = await settings.paidUsageThisMonthNtd(new Date(startedAt));
  if (!used.ok) return failure(used.error);
  const provider = deps.providers.resolve('llm', pick.value, used.value);
  if (!provider.ok) return failure(provider.error);

  const llm = provider.value;
  const model = pick.value.llm.model;
  const timeoutError: ProviderError = { kind: 'timeout', provider: llm.id, capability: 'llm', message: 'generate stream timed out' };
  const remaining = GENERATE_CARD_TIMEOUT_MS - (deps.now().getTime() - startedAt);
  const events = parseCardStream(
    withDeadline(llm.stream(buildGenerateCardRequest(parsed.data.input, model)), remaining, timeoutError),
    { provider: llm.id, model },
  )[Symbol.asyncIterator]();

  let errorKind: ProviderErrorKind | null = null;
  let recorded = false;
  const record = async (): Promise<void> => {
    if (recorded) return;
    recorded = true;
    const row: ProviderCallRecord = {
      capability: 'llm',
      provider: llm.id,
      model,
      tier: llm.tier,
      errorKind,
      latencyMs: deps.now().getTime() - startedAt,
    };
    const r = await deps.userDb(ctx).insertProviderCall(row);
    if (!r.ok) deps.log(`cards generate recordCall kind=${r.error.kind}`);
  };

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const step = await events.next();
      if (step.done === true) {
        await record();
        controller.close();
        return;
      }
      const event: CardStreamEvent = step.value;
      if (event.type === 'error') errorKind = providerKindOf(event.error.kind);
      controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
    },
    async cancel() {
      void Promise.resolve(events.return(undefined)).catch(() => undefined);
      await record();
    },
  });
  return new Response(body, { status: 200, headers: NDJSON_HEADERS });
};
