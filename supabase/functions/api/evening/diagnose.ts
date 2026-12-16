import {
  AnswerIdSchema,
  httpStatusOf,
  toApiErrorBody,
  type AnswerFailure,
  type AnswerId,
  type AppError,
} from '@english-coach/contracts';
import type { AuthContext } from '../../_shared/db/auth.ts';
import type { AnswerRow, EveningStore } from '../../_shared/db/evening-store.ts';
import type { SettingsStore } from '../../_shared/db/settings-store.ts';
import { diagnoseStoredAnswer, toDiagnoseResponse } from '../../_shared/evening/steps.ts';
import type { Registry } from '../../_shared/providers/registry.ts';
import { FILLER_RULES_CONFIG } from './filler-config.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type DiagnoseRouteDeps = {
  readonly now: () => Date;
  readonly eveningStore: (ctx: AuthContext) => EveningStore;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  readonly providers: Registry;
  /** 單行 log，不含逐字稿、路徑、id、金鑰或錯誤訊息。 */
  readonly log: (line: string) => void;
  readonly params?: Readonly<Record<string, string>>;
};
type DiagnoseRoute = (req: Request, ctx: AuthContext, deps: DiagnoseRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;
function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

const dbFailed = (message: string): AppError => ({ kind: 'db_failed', message });
const notFound = (): AppError => ({ kind: 'not_found', entity: 'answer', message: 'answer not found' });
const conflict = (answerId: AnswerId, message: string): AppError => ({ kind: 'conflict', entity: 'answer', message, answerId });

function respond(row: AnswerRow): Response {
  const body = toDiagnoseResponse(row);
  if (!body.ok) return failure(body.error);
  return new Response(JSON.stringify(body.value), { status: 200, headers: JSON_HEADERS });
}

/** 條件式寫入回 0 列之後（§4.16.1 第 7 點）：重讀；diagnosed → 200 已存結果、列不見 → 404、其他 → 409。 */
async function settleLostWrite(store: EveningStore, id: AnswerId): Promise<Response> {
  const again = await store.readAnswer(id);
  if (!again.ok) return failure(again.error);
  if (again.value === null) return failure(notFound());
  if (again.value.status === 'diagnosed') return respond(again.value);
  return failure(conflict(id, 'answer cannot be diagnosed in its current state'));
}

/**
 * POST /evening/answers/:id/diagnose（ARCHITECTURE §4.16.1）：讀列 → 狀態判斷 → domain 算贅詞與統計 → 一次 LLM → 條件式寫入。
 * 寫入條件一律是 `status = 'transcribed'`；寫入回 0 列就重讀，不重做。
 */
export const postEveningDiagnose: DiagnoseRoute = async (_req, ctx, deps) => {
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
  if (row.kind === 'no_script') return failure(conflict(id, 'a no-script answer has no diagnosis'));
  switch (row.status) {
    case 'diagnosed':
      return respond(row);
    case 'failed':
    case 'uploaded':
      return failure(conflict(id, 'answer cannot be diagnosed in its current state'));
    case 'transcribed':
      break;
    default: {
      const unreachable: never = row.status;
      return unreachable;
    }
  }

  const settings = deps.settingsStore(ctx);
  const written = await diagnoseStoredAnswer(
    { now: deps.now, store, settings, providers: deps.providers, log: deps.log },
    row,
    FILLER_RULES_CONFIG,
  );
  if (!written.ok) {
    if (!written.error.record) return failure(written.error.error);
    // LLM 失敗：以條件 `status = 'transcribed'` 寫 failed 列再回該錯誤；0 列就重讀（§4.16.1 第 5、7 點）。
    const e = written.error.error;
    const record: AnswerFailure = { step: 'diagnose', error: toApiErrorBody(e).error, failed_at: deps.now().toISOString(), attempt: 1 };
    const failed = await store.failDiagnosis(id, record);
    if (!failed.ok) {
      deps.log('evening diagnose kind=db_failed');
      return failure(dbFailed('update evening_answer failed'));
    }
    return failed.value ? failure(e) : await settleLostWrite(store, id);
  }

  const completed = await store.completeDiagnosis(id, written.value);
  if (!completed.ok) {
    deps.log('evening diagnose kind=db_failed');
    return failure(dbFailed('update evening_answer failed'));
  }
  if (completed.value === null) return await settleLostWrite(store, id);
  return respond(completed.value);
};
