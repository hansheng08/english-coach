import { createClient } from '@supabase/supabase-js';
import { addDays, PAUSE_THRESHOLD_MS, toTaipeiPlanDate } from '@english-coach/domain';
import type { ReviewedTodayCard, ReviewingFallbackCard } from '@english-coach/domain';
import {
  AnswerIdSchema,
  ApiErrorBodySchema,
  CardGenerateRequestSchema,
  CardIdSchema,
  CardStreamEventSchema,
  CardLookupRequestSchema,
  CardLookupResponseSchema,
  CardSchema,
  CardStateSchema,
  CheckinRecordSchema,
  ChunkHitsSchema,
  CreateCardRequestSchema,
  CreateCardResponseSchema,
  DailyPlanSchema,
  DiagnoseResponseSchema,
  DiagnosisSchema,
  err,
  EveningAnswerRequestSchema,
  EveningAnswerResponseSchema,
  EveningUpgradeRequestSchema,
  EveningUpgradeResponseSchema,
  LlmModelIdSchema,
  NoonTodaySchema,
  ok,
  PlanDateSchema,
  ProviderIdSchema,
  QuestionIdSchema,
  ResumeDeleteResponseSchema,
  RetryResponseSchema,
  ResumeUploadResponseSchema,
  ResumeUploadSchema,
  ResumeViewSchema,
  SettingsResponseSchema,
  ShadowAttemptMetaSchema,
  ShadowResultSchema,
  SrsSettingsSchema,
  StoragePathSchema,
  toApiErrorBody,
  tryCatch,
  tryCatchAsync,
  TtsResponseSchema,
  UserIdSchema,
  WeeklyMetricSchema,
  WordTimingSchema,
} from '@english-coach/contracts';
import type {
  AnswerId,
  ApiErrorBody,
  AppError,
  ArticleId,
  Card,
  CardId,
  CardLookupRequest,
  CardLookupResponse,
  CardState,
  CardStreamEvent,
  CheckinEvent,
  CheckinRecord,
  ChunkHits,
  CreateCardRequest,
  CreateCardResponse,
  DailyPlan,
  DiagnoseResponse,
  EveningAnswerRequest,
  EveningAnswerResponse,
  EveningUpgradeRequest,
  EveningUpgradeResponse,
  NoonToday,
  PlanDate,
  Result,
  RetryResponse,
  ResumeUpload,
  ResumeUploadResponse,
  ResumeView,
  ReviewRequest,
  SettingsResponse,
  ShadowResult,
  Slot,
  SrsSettings,
  StoragePath,
  WeeklyMetric,
} from '@english-coach/contracts';
import type {
  ApiClient,
  ApiClientDeps,
  ApiRuntime,
  AuthSession,
  EveningAnswerDetail,
  EveningChunkRead,
  EveningFirstAnswer,
  EveningHintSources,
  EveningRetellSource,
  EveningWeekAverages,
  PracticeLogDay,
  PracticeLogRow,
  PracticeLogStatus,
  ShadowAttemptRequest,
} from '../client';

type AuthErrorLike = { readonly message: string; readonly status?: number | undefined; readonly code?: string | undefined };
type SessionLike = { readonly user: { readonly id: string; readonly email?: string | undefined } };

/** supabase-js 的 auth 只用到這三個方法；測試注入假的。全程不呼叫任何註冊 API（ARCHITECTURE §7）。 */
export interface AuthLike {
  getSession(): Promise<{ data: { session: SessionLike | null }; error: AuthErrorLike | null }>;
  signInWithPassword(credentials: { email: string; password: string }): Promise<{ data: { session: SessionLike | null }; error: AuthErrorLike | null }>;
  signOut(): Promise<{ error: AuthErrorLike | null }>;
}

const internal = (message: string): AppError => ({ kind: 'internal', message });

const isBadCredentials = (e: AuthErrorLike): boolean =>
  e.code === 'invalid_credentials' || (e.status === 400 && /invalid login credentials/i.test(e.message));

function toSession(session: SessionLike): Result<AuthSession, AppError> {
  const userId = UserIdSchema.safeParse(session.user.id);
  if (!userId.success) return err(internal('auth user id is not a UUID'));
  return ok({ userId: userId.data, email: session.user.email ?? '' });
}

/** `supabase.storage.from('tts')` 的最小形狀；測試注入假的。 */
export interface SignedUrlSource {
  createSignedUrl(path: string, expiresIn: number): PromiseLike<{ data: { signedUrl: string } | null; error: { message: string } | null }>;
}

/** Storage 回的錯誤（`StorageApiError` 符合）；只讀判斷「物件已存在」用到的欄位。 */
export type StorageErrorLike = {
  readonly message: string;
  readonly status?: number | string | undefined;
  readonly statusCode?: number | string | undefined;
  readonly error?: string | undefined;
  readonly originalError?: unknown;
};

/** `supabase.storage.from('audio')` 的最小形狀；測試注入假的。 */
export interface AudioUploadTarget {
  upload(
    path: string,
    body: ArrayBuffer,
    options: { readonly contentType: string; readonly upsert: boolean },
  ): PromiseLike<{ data: unknown; error: StorageErrorLike | null }>;
}

/**
 * 重複路徑的實際狀態碼**未驗證**（ARCHITECTURE §4.16.0、T-037b 決定 10；QA 在本機 Supabase 量測）。
 * 以下三種寫法都算「物件已存在」：HTTP 狀態 409、`statusCode` 為 409、`error` 為 `Duplicate`。
 */
function isAlreadyExists(e: StorageErrorLike): boolean {
  const original = e.originalError;
  const originalStatus = typeof original === 'object' && original !== null && 'status' in original ? original.status : undefined;
  return [e.status, originalStatus, e.statusCode].some((v) => v === 409 || v === '409') || e.error === 'Duplicate';
}

/** `supabase.storage.from('resume')` 的最小形狀（履歷原檔上傳與刪除）；測試注入假的。 */
export interface ResumeBucketTarget {
  upload(
    path: string,
    body: Blob,
    options: { readonly contentType: string; readonly upsert: boolean },
  ): PromiseLike<{ data: unknown; error: StorageErrorLike | null }>;
  remove(paths: string[]): PromiseLike<{ data: unknown; error: { readonly message: string } | null }>;
}

export type SupabaseApiConfig = {
  /** Edge Function `api` 的網址（不含結尾 `/`）。 */
  readonly functionsUrl?: string;
  readonly publishableKey?: string;
  readonly ttsBucket?: SignedUrlSource;
  /** `audio` bucket（晚上錄音上傳用）。 */
  readonly audioBucket?: AudioUploadTarget;
  /** `resume` bucket（履歷原檔上傳；§4.12.1）。 */
  readonly resumeBucket?: ResumeBucketTarget;
  /** PostgREST 的網址（不含結尾 `/`），讀表用；`createApi` 一定傳入真正的網址。 */
  readonly restUrl?: string;
  /** Storage 的網址（不含結尾 `/`），`audio` bucket 的 signed URL 用；`createApi` 一定傳入真正的網址。 */
  readonly storageUrl?: string;
};

const TTS_SIGNED_URL_SECONDS = 3600;
const AUDIO_SIGNED_URL_SECONDS = 3600;
/** 成長曲線畫近 12 週（AC-22）。 */
const WEEKLY_METRIC_WEEKS = 12;
/** 練習紀錄一次最多讀 30 天（每天 ≤ 25 張卡），上限留在 PostgREST 預設的 1000 列之內。 */
const PRACTICE_LOG_REVIEW_LIMIT = 1000;
const LOCAL_STORAGE_URL = 'http://127.0.0.1:54321/storage/v1';
const CARD_STATE_PAGE = 1000;
/** 沒有設定 `functionsUrl` 時的預設：本機 `supabase start` 的位址（絕對網址）。`createApi` 一定傳入真正的網址。 */
const LOCAL_FUNCTIONS_URL = 'http://127.0.0.1:54321/functions/v1/api';
const LOCAL_REST_URL = 'http://127.0.0.1:54321/rest/v1';
/** 晚上提示 chunk 的個數（ARCHITECTURE §4.5）；補位時最多往回看這麼多筆 Reviewing 的評分。 */
const EVENING_HINT_COUNT = 3;
const EVENING_FALLBACK_SCAN = 30;
const ANSWER_STATUSES = ['uploaded', 'transcribed', 'diagnosed', 'failed'] as const;

/** 台北日期當天 00:00（UTC+8）的 PostgREST 時間字面值；`+` 要編成 `%2B`。 */
const taipeiMidnight = (date: PlanDate): string => `${date}T00:00:00%2B08:00`;

/** `card` 表的一列（snake_case）→ `CardSchema` 的候選物件；欄位型別由 `CardSchema.safeParse` 檢查。 */
function cardCandidate(row: Readonly<Record<string, unknown>>): unknown {
  return {
    id: row['id'],
    chunk: row['chunk'],
    meaningZh: row['meaning_zh'],
    exampleEn: row['example_en'],
    synonyms: row['synonyms'],
    sourceSentence: row['source_sentence'],
    sourceType: row['source_type'],
    schedule: { state: row['state'], correctCount: row['correct_count'], intervalStep: row['interval_step'], dueDate: row['due_date'] },
    priorityNew: row['priority_new'],
    ttsPath: row['tts_path'],
    generatedBy: row['generated_by'],
    createdAt: row['created_at'],
    masteredAt: row['mastered_at'],
  };
}

/** 伺服器的 `ApiErrorBody`（§5.0.4）→ 前端的 `AppError`；不會從 api 函式回來的種類（news_unavailable）統一成 internal。 */
function fromErrorBody(body: ApiErrorBody['error']): AppError {
  const provider = body.provider ?? 'azure-speech';
  const capability = body.capability ?? 'tts';
  switch (body.kind) {
    case 'quota_exhausted':
    case 'rate_limited':
      return { kind: body.kind, provider, capability, message: body.message, retryAfterSec: body.retryAfterSec ?? null };
    case 'paid_not_allowed':
      return { kind: body.kind, provider, capability, message: body.message, reason: body.reason ?? 'no_consent' };
    case 'unavailable':
    case 'timeout':
    case 'auth':
    case 'region_blocked':
    case 'invalid_response':
    case 'not_configured':
      return { kind: body.kind, provider, capability, message: body.message };
    case 'validation':
      return { kind: 'validation', message: body.message, issues: [...(body.issues ?? [])] };
    case 'unauthenticated':
    case 'db_failed':
    case 'plan_not_ready':
    case 'internal':
      return { kind: body.kind, message: body.message };
    case 'storage_failed':
      // op 不跨網路，不得依 op 分支（ARCHITECTURE §5.0.4）；這裡固定還原成 'download'。
      return { kind: 'storage_failed', op: 'download', message: body.message };
    case 'not_found':
      // 目前只有 /reviews 會回這種（對象是卡片）。
      return { kind: body.kind, entity: 'card', message: body.message };
    case 'conflict':
      // `POST /evening/answers` 的 409 帶 answerId（對象是晚上作答）；其餘（/reviews）對象是卡片。
      return body.answerId === undefined
        ? { kind: 'conflict', entity: 'card', message: body.message }
        : { kind: 'conflict', entity: 'answer', message: body.message, answerId: body.answerId };
    case 'news_unavailable':
      return internal(`unexpected error kind ${body.kind}`);
    default: {
      const unreachable: never = body.kind;
      return unreachable;
    }
  }
}

type Row = Readonly<Record<string, unknown>>;

const numberOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 一個台北日期的畫面日期（`created_at` 是帶時區的時間戳記）。 */
function planDateOf(timestamp: unknown): PlanDate | null {
  if (typeof timestamp !== 'string') return null;
  const at = new Date(timestamp);
  if (Number.isNaN(at.getTime())) return null;
  const r = toTaipeiPlanDate(at);
  return r.ok ? r.value : null;
}

type PracticeLogInput = {
  readonly checkins: readonly CheckinRecord[];
  readonly answers: readonly Row[];
  readonly attempts: readonly Row[];
  readonly plans: readonly Row[];
  readonly reviews: readonly Row[];
  readonly questions: ReadonlyMap<string, string>;
};

/** 一天的某一步：同時有 `completed` 與 `skipped` 時以完成為準。 */
function stepStatus(events: readonly CheckinRecord[], slot: Slot, step: string): PracticeLogStatus {
  const mine = events.filter((e) => e.slot === slot && e.step === step);
  if (mine.some((e) => e.status === 'completed')) return 'completed';
  return mine.some((e) => e.status === 'skipped') ? 'skipped' : null;
}

const mean = (xs: readonly number[]): number | null => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);

/** 中午：打開到完成之間的分鐘數（四捨五入、不小於 0）；沒有完成或缺打開事件是 `null`。 */
function noonMinutes(events: readonly CheckinRecord[]): number | null {
  const opened = events.find((e) => e.slot === 'noon' && e.status === 'opened');
  const done = events.find((e) => e.slot === 'noon' && e.step === 'cards' && e.status === 'completed');
  if (opened === undefined || done === undefined) return null;
  const ms = new Date(done.recordedAt).getTime() - new Date(opened.recordedAt).getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 60000)) : null;
}

/** 把五種來源（打卡、作答、跟讀、計畫、複習）組成每天的列（新到舊）；沒有任何一列的日子不回傳。 */
function buildPracticeLog(from: PlanDate, to: PlanDate, input: PracticeLogInput): Result<readonly PracticeLogDay[], AppError> {
  const answerOf = (date: PlanDate, kind: 'first' | 'no_script'): Row | undefined =>
    input.answers.filter((a) => a['kind'] === kind && planDateOf(a['created_at']) === date).at(-1);
  const days: PracticeLogDay[] = [];
  for (let date: PlanDate = to; date >= from; ) {
    const events = input.checkins.filter((e) => e.planDate === date);
    const rows: PracticeLogRow[] = [];

    const reading = stepStatus(events, 'morning', 'reading');
    if (reading !== null) {
      const category: unknown = input.plans.find((p) => p['plan_date'] === date)?.['actual_category'];
      rows.push({
        slot: 'morning',
        step: 'reading',
        status: reading,
        summary: { category: category === 'ai' || category === 'software' || category === 'semiconductor' ? category : null },
      });
    }

    const shadowing = stepStatus(events, 'morning', 'shadowing');
    const lastPerItem = new Map<unknown, Row>();
    for (const a of input.attempts) if (a['plan_date'] === date) lastPerItem.set(a['item_index'], a);
    if (shadowing !== null || lastPerItem.size > 0) {
      const last = [...lastPerItem.values()];
      rows.push({
        slot: 'morning',
        step: 'shadowing',
        status: shadowing,
        summary: {
          accuracy: mean(last.flatMap((a) => numberOrNull(a['accuracy']) ?? [])),
          speedRatio: mean(last.flatMap((a) => numberOrNull(a['speed_ratio']) ?? [])),
        },
      });
    }

    const cards = stepStatus(events, 'noon', 'cards');
    const reviewCount = input.reviews.filter((r) => r['review_date'] === date).length;
    if (cards !== null || reviewCount > 0) {
      rows.push({ slot: 'noon', step: 'cards', status: cards, summary: { cardCount: reviewCount > 0 ? reviewCount : null, minutes: noonMinutes(events) } });
    }

    const first = answerOf(date, 'first');
    const firstStatus = stepStatus(events, 'evening', 'first_answer');
    if (firstStatus !== null || first !== undefined) {
      const id = AnswerIdSchema.safeParse(first?.['id']);
      const pause = numberOrNull(first?.['pause_count']);
      const filler = numberOrNull(first?.['filler_count']);
      const questionId = first?.['question_id'];
      rows.push({
        slot: 'evening',
        step: 'first_answer',
        status: firstStatus,
        summary: {
          answerId: id.success ? id.data : null,
          question: typeof questionId === 'string' ? (input.questions.get(questionId) ?? null) : null,
          pauseFillerCount: pause === null || filler === null ? null : pause + filler,
          textOnly: first !== undefined && first['audio_path'] === null,
        },
      });
    }

    const noScript = answerOf(date, 'no_script');
    const noScriptStatus = stepStatus(events, 'evening', 'no_script');
    if (noScriptStatus !== null || noScript !== undefined) {
      const id = AnswerIdSchema.safeParse(noScript?.['id']);
      rows.push({
        slot: 'evening',
        step: 'no_script',
        status: noScriptStatus,
        summary: {
          answerId: id.success ? id.data : null,
          spoken: numberOrNull(noScript?.['chunk_full_hit_count']),
          targets: numberOrNull(noScript?.['chunk_target_count']),
          textOnly: noScript !== undefined && noScript['audio_path'] === null,
        },
      });
    }

    if (rows.length > 0) days.push({ planDate: date, rows });
    const prev = addDays(date, -1);
    if (!prev.ok) return err(internal('plan date is out of range'));
    date = prev.value;
  }
  return ok(days);
}

const jsonObject = (v: unknown): Row | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? { ...v } : null);

/** `evening_answer` 一列（含 `diagnosis`、`word_timings`）→ 單次頁要的資料；形狀不對一律 `internal`。 */
function parseAnswerDetail(row: Row, question: string | null): Result<EveningAnswerDetail, AppError> {
  const bad = (): Result<EveningAnswerDetail, AppError> => err(internal('evening_answer row has an unexpected shape'));
  const id = AnswerIdSchema.safeParse(row['id']);
  const kind = row['kind'] === 'first' || row['kind'] === 'no_script' ? row['kind'] : null;
  const planDate = planDateOf(row['created_at']);
  const expires: unknown = row['audio_expires_at'];
  if (!id.success || kind === null || planDate === null || typeof expires !== 'string' || typeof row['created_at'] !== 'string' || question === null) return bad();
  const transcript = row['transcript'];
  const timings = row['word_timings'] === null ? null : WordTimingSchema.array().safeParse(row['word_timings']);
  const diagnosis = jsonObject(row['diagnosis']);
  const marks = diagnosis === null ? null : DiagnosisSchema.shape.marks.safeParse(diagnosis['marks']);
  const senior = diagnosis === null ? null : DiagnosisSchema.shape.senior.safeParse(diagnosis['senior']);
  const chunks = row['upgrade_chunks'] === null ? null : DiagnosisSchema.shape.upgrade_chunks.safeParse(row['upgrade_chunks']);
  const hits = row['chunk_hits'] === null ? null : ChunkHitsSchema.shape.hits.safeParse(row['chunk_hits']);
  const audioPath = row['audio_path'] === null ? null : StoragePathSchema.safeParse(row['audio_path']);
  const stt = ProviderIdSchema.safeParse(row['stt_provider']);
  const llm = LlmModelIdSchema.safeParse(row['llm_model']);
  if (
    (transcript !== null && typeof transcript !== 'string') ||
    (timings !== null && !timings.success) ||
    (marks !== null && !marks.success) ||
    (senior !== null && !senior.success) ||
    (chunks !== null && !chunks.success) ||
    (hits !== null && !hits.success) ||
    (audioPath !== null && !audioPath.success)
  ) {
    return bad();
  }
  const words = timings?.success === true ? timings.data : [];
  const pauseAfter = words.flatMap((w, i) => {
    const following = words[i + 1];
    return following !== undefined && following.startMs - w.endMs > PAUSE_THRESHOLD_MS ? [i] : [];
  });
  return ok({
    id: id.data,
    kind,
    planDate,
    createdAt: row['created_at'],
    question,
    transcript: typeof transcript === 'string' ? transcript : null,
    words: words.map((w) => w.word),
    pauseAfter,
    marks: marks?.success === true ? marks.data : [],
    senior: senior?.success === true ? senior.data : [],
    upgradeChunks: chunks?.success === true ? chunks.data : [],
    pauseCount: numberOrNull(row['pause_count']),
    fillerCount: numberOrNull(row['filler_count']),
    wpm: numberOrNull(row['wpm']),
    hits: hits?.success === true ? hits.data : null,
    sttProvider: stt.success ? stt.data : null,
    llmModel: llm.success ? llm.data : null,
    audioPath: audioPath?.success === true ? audioPath.data : null,
    audioExpiresAt: expires,
  });
}

const unauthenticated = (): AppError => ({ kind: 'unauthenticated', message: 'not signed in' });

/** 沒傳 deps（只用登入的呼叫端與既有測試）時：全域 fetch、未登入（沒有 token）。正式接線一定在 `createApi` 傳入。 */
const DEFAULT_DEPS: ApiClientDeps = {
  fetch: (input, init) => globalThis.fetch(input, init),
  getAccessToken: () => Promise.resolve(null),
};

export function createSupabaseApiClient(auth: AuthLike, deps: ApiClientDeps = DEFAULT_DEPS, config: SupabaseApiConfig = {}): ApiClient {
  const functionsUrl = config.functionsUrl ?? LOCAL_FUNCTIONS_URL;

  const restUrl = config.restUrl ?? LOCAL_REST_URL;
  const storageUrl = config.storageUrl ?? LOCAL_STORAGE_URL;

  /** 取 token（未登入回 `unauthenticated`），再用注入的 `fetch` 送出；回應只在 2xx 時當成功。 */
  async function send(
    url: string,
    init: {
      readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      readonly body?: unknown;
      /** multipart：不寫 `Content-Type`，讓瀏覽器帶 boundary。 */
      readonly form?: FormData;
      readonly signal?: AbortSignal | undefined;
    },
    label: string,
  ): Promise<Result<unknown, AppError>> {
    const token = await tryCatchAsync(() => deps.getAccessToken(), () => internal('getAccessToken failed'));
    if (!token.ok) return token;
    if (token.value === null) return err(unauthenticated());
    const { value: accessToken } = token;
    const res = await tryCatchAsync(
      () =>
        deps.fetch(url, {
          method: init.method,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(config.publishableKey === undefined ? {} : { apikey: config.publishableKey }),
          },
          ...(init.form !== undefined ? { body: init.form } : init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
          ...(init.signal === undefined ? {} : { signal: init.signal }),
        }),
      () => internal(`${label} request failed`),
    );
    if (!res.ok) return res;
    if (res.value.status === 204) return ok(null);
    const json = await tryCatchAsync(() => res.value.json() as Promise<unknown>, () => internal(`${label} response is not JSON`));
    if (!json.ok) return json;
    if (res.value.ok) return ok(json.value);
    const body = ApiErrorBodySchema.safeParse(json.value);
    return err(body.success ? fromErrorBody(body.data.error) : internal(`${label} error response has an unexpected shape`));
  }

  const postTts = (text: string) => send(`${functionsUrl}/tts`, { method: 'POST', body: { text } }, 'tts');
  const postApi = (path: string, body: unknown) => send(`${functionsUrl}${path}`, { method: 'POST', body }, path);
  /** 設定頁用：`body` 省略＝GET，否則 POST。 */
  const callApi = (path: string, body?: unknown) =>
    send(`${functionsUrl}${path}`, body === undefined ? { method: 'GET' } : { method: 'POST', body }, path);

  async function settingsCall(path: string, body?: unknown): Promise<Result<SettingsResponse, AppError>> {
    const json = await callApi(path, body);
    if (!json.ok) return json;
    const parsed = SettingsResponseSchema.safeParse(json.value);
    return parsed.success ? ok(parsed.data) : err(internal('settings response has an unexpected shape'));
  }

  /** PostgREST 讀表（RLS 限制只讀得到自己的列）；回應是列的陣列。 */
  async function getRows(query: string): Promise<Result<readonly Record<string, unknown>[], AppError>> {
    const r = await send(`${restUrl}${query}`, { method: 'GET' }, 'rest');
    if (!r.ok) return r;
    if (!Array.isArray(r.value)) return err(internal('rest response is not an array'));
    const rows: Record<string, unknown>[] = [];
    for (const row of r.value as readonly unknown[]) {
      if (typeof row !== 'object' || row === null) return err(internal('rest row is not an object'));
      rows.push({ ...row });
    }
    return ok(rows);
  }

  /** 讀表要帶本人的 `user_id`；沒有 session 回 `unauthenticated`。 */
  async function signedInUserId(): Promise<Result<string, AppError>> {
    const session = await tryCatchAsync(() => auth.getSession(), () => internal('getSession failed'));
    if (!session.ok) return session;
    const userId = session.value.data.session?.user.id;
    return userId === undefined ? err(unauthenticated()) : ok(userId);
  }

  async function checkinRows(query: string): Promise<Result<readonly CheckinRecord[], AppError>> {
    const rows = await getRows(query);
    if (!rows.ok) return rows;
    const records: CheckinRecord[] = [];
    for (const row of rows.value) {
      const parsed = CheckinRecordSchema.safeParse({
        planDate: row['plan_date'],
        slot: row['slot'],
        step: row['step'],
        status: row['status'],
        recordedAt: row['recorded_at'],
      });
      if (!parsed.success) return err(internal('slot_checkin row has an unexpected shape'));
      records.push(parsed.data);
    }
    return ok<readonly CheckinRecord[]>(records);
  }

  return {
    getSettings: () => settingsCall('/settings'),
    saveSettings: (patch) => settingsCall('/settings', patch),
    async planToday() {
      const json = await postApi('/plan/today', {});
      if (!json.ok) return json;
      const parsed = DailyPlanSchema.safeParse(json.value);
      return parsed.success ? ok<DailyPlan>(parsed.data) : err(internal('plan response has an unexpected shape'));
    },
    async noonToday(retry: boolean, signal?: AbortSignal) {
      const json = await send(`${functionsUrl}/noon/today`, { method: 'POST', body: { retry }, signal }, '/noon/today');
      if (!json.ok) return json;
      const parsed = NoonTodaySchema.safeParse(json.value);
      return parsed.success ? ok<NoonToday>(parsed.data) : err(internal('noon response has an unexpected shape'));
    },
    async listCards(ids: readonly CardId[]) {
      if (ids.length === 0) return ok<readonly Card[]>([]);
      const rows = await getRows(`/card?select=*&id=in.(${ids.join(',')})`);
      if (!rows.ok) return rows;
      const cards: Card[] = [];
      for (const row of rows.value) {
        const parsed = CardSchema.safeParse(cardCandidate(row));
        if (!parsed.success) return err(internal('card row has an unexpected shape'));
        cards.push(parsed.data);
      }
      return ok<readonly Card[]>(cards);
    },
    async listReviewedCardIds(planDate: PlanDate) {
      const rows = await getRows(`/card_review?select=card_id&review_date=eq.${planDate}`);
      if (!rows.ok) return rows;
      const ids: CardId[] = [];
      for (const row of rows.value) {
        const parsed = CardIdSchema.safeParse(row['card_id']);
        if (!parsed.success) return err(internal('card_review row has an unexpected shape'));
        ids.push(parsed.data);
      }
      return ok<readonly CardId[]>(ids);
    },
    async getSrsSettings() {
      const rows = await getRows('/profile?select=settings&limit=1');
      if (!rows.ok) return rows;
      const settings = rows.value[0]?.['settings'];
      const srs = typeof settings === 'object' && settings !== null && 'srs' in settings ? settings.srs : {};
      const parsed = SrsSettingsSchema.safeParse(srs);
      return parsed.success ? ok<SrsSettings>(parsed.data) : err(internal('srs settings are invalid'));
    },
    async review(req: ReviewRequest) {
      const json = await postApi('/reviews', req);
      if (!json.ok) return json;
      const parsed = CardSchema.safeParse(json.value);
      return parsed.success ? ok<Card>(parsed.data) : err(internal('review response has an unexpected shape'));
    },
    async checkin(e: CheckinEvent) {
      const json = await postApi('/checkins', e);
      return json.ok ? ok(null) : json;
    },
    async uploadEveningAudio(uploadId: string, audio: ArrayBuffer) {
      const bucket = config.audioBucket;
      if (bucket === undefined) return err(internal('audio bucket is not configured'));
      const session = await tryCatchAsync(() => auth.getSession(), () => internal('getSession failed'));
      if (!session.ok) return session;
      const user = session.value.data.session?.user;
      if (session.value.error !== null || user === undefined) return err(unauthenticated());
      const uploaded = await tryCatchAsync(
        async () => await bucket.upload(`${user.id}/evening/${uploadId}.webm`, audio, { contentType: 'audio/webm', upsert: false }),
        () => ({ kind: 'storage_failed' as const, op: 'upload' as const, message: 'upload failed' }),
      );
      if (!uploaded.ok) return uploaded;
      const { error } = uploaded.value;
      if (error === null || isAlreadyExists(error)) return ok(null);
      return err({ kind: 'storage_failed', op: 'upload', message: 'upload failed' });
    },
    async submitEveningAnswer(req: EveningAnswerRequest) {
      const body = EveningAnswerRequestSchema.safeParse(req);
      if (!body.success) return err(internal('evening answer request has an unexpected shape'));
      const json = await postApi('/evening/answers', body.data);
      if (!json.ok) return json;
      const parsed = EveningAnswerResponseSchema.safeParse(json.value);
      return parsed.success ? ok<EveningAnswerResponse>(parsed.data) : err(internal('evening answer response has an unexpected shape'));
    },
    async diagnoseEveningAnswer(answerId: AnswerId) {
      const json = await send(`${functionsUrl}/evening/answers/${answerId}/diagnose`, { method: 'POST' }, '/evening/answers/:id/diagnose');
      if (!json.ok) return json;
      const parsed = DiagnoseResponseSchema.safeParse(json.value);
      return parsed.success ? ok<DiagnoseResponse>(parsed.data) : err(internal('diagnose response has an unexpected shape'));
    },
    async retryAnswer(answerId: AnswerId) {
      const json = await send(`${functionsUrl}/retry/${answerId}`, { method: 'POST' }, '/retry/:answerId');
      if (!json.ok) return json;
      const parsed = RetryResponseSchema.safeParse(json.value);
      return parsed.success ? ok<RetryResponse>(parsed.data) : err(internal('retry response has an unexpected shape'));
    },
    async upgradeEvening(req: EveningUpgradeRequest) {
      const body = EveningUpgradeRequestSchema.safeParse(req);
      if (!body.success) return err(internal('evening upgrade request has an unexpected shape'));
      const json = await postApi('/evening/upgrade', body.data);
      if (!json.ok) return json;
      const parsed = EveningUpgradeResponseSchema.safeParse(json.value);
      return parsed.success ? ok<EveningUpgradeResponse>(parsed.data) : err(internal('evening upgrade response has an unexpected shape'));
    },
    async listEveningHintSources(planDate: PlanDate) {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      const todayRows = await getRows(
        `/card_review?select=card_id,reviewed_at,state_after&user_id=eq.${userId.value}&review_date=eq.${planDate}&order=reviewed_at.asc`,
      );
      if (!todayRows.ok) return todayRows;
      const today: { readonly cardId: CardId; readonly reviewedAtMs: number; readonly stateAfter: CardState }[] = [];
      for (const row of todayRows.value) {
        const cardId = CardIdSchema.safeParse(row['card_id']);
        const stateAfter = CardStateSchema.safeParse(row['state_after']);
        const reviewedAtMs = typeof row['reviewed_at'] === 'string' ? Date.parse(row['reviewed_at']) : Number.NaN;
        if (!cardId.success || !stateAfter.success || Number.isNaN(reviewedAtMs)) return err(internal('card_review row has an unexpected shape'));
        today.push({ cardId: cardId.data, reviewedAtMs, stateAfter: stateAfter.data });
      }
      // 今天評過的不足 3 張才需要補位：最近一次評成 Reviewing 的卡（新的在前）。
      const recent: { readonly cardId: CardId; readonly reviewDate: PlanDate }[] = [];
      if (today.length < EVENING_HINT_COUNT) {
        const recentRows = await getRows(
          `/card_review?select=card_id,review_date&user_id=eq.${userId.value}&state_after=eq.reviewing&order=reviewed_at.desc&limit=${String(EVENING_FALLBACK_SCAN)}`,
        );
        if (!recentRows.ok) return recentRows;
        for (const row of recentRows.value) {
          const cardId = CardIdSchema.safeParse(row['card_id']);
          const reviewDate = PlanDateSchema.safeParse(row['review_date']);
          if (!cardId.success || !reviewDate.success) return err(internal('card_review row has an unexpected shape'));
          recent.push({ cardId: cardId.data, reviewDate: reviewDate.data });
        }
      }
      const ids = [...new Set([...today.map((r) => r.cardId), ...recent.map((r) => r.cardId)])];
      const cards = new Map<CardId, Card>();
      if (ids.length > 0) {
        const cardRows = await getRows(`/card?select=*&user_id=eq.${userId.value}&id=in.(${ids.join(',')})`);
        if (!cardRows.ok) return cardRows;
        for (const row of cardRows.value) {
          const parsed = CardSchema.safeParse(cardCandidate(row));
          if (!parsed.success) return err(internal('card row has an unexpected shape'));
          cards.set(parsed.data.id, parsed.data);
        }
      }
      const reviewedToday: ReviewedTodayCard[] = [];
      for (const r of today) {
        const card = cards.get(r.cardId);
        if (card !== undefined) reviewedToday.push({ cardId: r.cardId, chunk: card.chunk, state: r.stateAfter, intervalStep: card.schedule.intervalStep, reviewedAtMs: r.reviewedAtMs });
      }
      const reviewingFallback: ReviewingFallbackCard[] = [];
      const seen = new Set<CardId>();
      for (const r of recent) {
        const card = cards.get(r.cardId);
        if (card === undefined || card.schedule.state !== 'reviewing' || seen.has(r.cardId)) continue;
        seen.add(r.cardId);
        reviewingFallback.push({ cardId: r.cardId, chunk: card.chunk, intervalStep: card.schedule.intervalStep, lastReviewedDate: r.reviewDate });
      }
      const states = new Map<CardId, CardState>([...cards].map(([id, card]) => [id, card.schedule.state]));
      return ok<EveningHintSources>({ reviewedToday, reviewingFallback, states });
    },
    async findEveningFirstAnswer(planDate: PlanDate) {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      const next = addDays(planDate, 1);
      if (!next.ok) return err(internal('plan date is out of range'));
      const rows = await getRows(
        `/evening_answer?select=id,status,failure&user_id=eq.${userId.value}&kind=eq.first&created_at=gte.${taipeiMidnight(planDate)}&created_at=lt.${taipeiMidnight(next.value)}&order=created_at.desc&limit=1`,
      );
      if (!rows.ok) return rows;
      const row = rows.value[0];
      if (row === undefined) return ok<EveningFirstAnswer | null>(null);
      const id = AnswerIdSchema.safeParse(row['id']);
      const status = ANSWER_STATUSES.find((s) => s === row['status']);
      const failure: unknown = row['failure'];
      const failureObject = typeof failure === 'object' && failure !== null && !Array.isArray(failure) ? { ...failure } : null;
      if (!id.success || status === undefined || (failure !== null && failureObject === null)) return err(internal('evening_answer row has an unexpected shape'));
      return ok<EveningFirstAnswer | null>({ id: id.data, status, failure: failureObject });
    },
    async readEveningRetellSource(answerId: AnswerId) {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      const rows = await getRows(
        `/evening_answer?select=question_id,kind,status,diagnosis,upgrade_chunks&id=eq.${answerId}&user_id=eq.${userId.value}&limit=1`,
      );
      if (!rows.ok) return rows;
      const row = rows.value[0];
      if (row === undefined || row['kind'] !== 'first' || row['status'] !== 'diagnosed') return ok<EveningRetellSource | null>(null);
      const questionId = QuestionIdSchema.safeParse(row['question_id']);
      const diagnosis: unknown = row['diagnosis'];
      if (!questionId.success || typeof diagnosis !== 'object' || diagnosis === null || Array.isArray(diagnosis)) {
        return err(internal('evening_answer row has an unexpected shape'));
      }
      const senior = DiagnosisSchema.shape.senior.safeParse('senior' in diagnosis ? diagnosis.senior : undefined);
      const chunks = DiagnosisSchema.shape.upgrade_chunks.safeParse(row['upgrade_chunks']);
      const picked: unknown = 'selected_upgrade_indexes' in diagnosis ? diagnosis.selected_upgrade_indexes : [];
      const indexes: readonly unknown[] | null = Array.isArray(picked) ? picked : null;
      if (!senior.success || !chunks.success || indexes === null || !indexes.every((i): i is number => Number.isInteger(i))) {
        return err(internal('evening_answer row has an unexpected shape'));
      }
      const selected = [...new Set(indexes.filter((i) => i >= 0 && i < chunks.data.length))].sort((a, b) => a - b);
      return ok<EveningRetellSource | null>({
        questionId: questionId.data,
        senior: senior.data.map((s) => s.text),
        upgradeChunks: chunks.data,
        selectedUpgradeIndexes: selected,
      });
    },
    async chunksEveningAnswer(answerId: AnswerId) {
      const json = await send(`${functionsUrl}/evening/answers/${answerId}/chunks`, { method: 'POST' }, '/evening/answers/:id/chunks');
      if (!json.ok) return json;
      const parsed = ChunkHitsSchema.safeParse(json.value);
      return parsed.success ? ok<ChunkHits>(parsed.data) : err(internal('chunks response has an unexpected shape'));
    },
    async readEveningChunkResult(answerId: AnswerId) {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      const rows = await getRows(
        `/evening_answer?select=kind,chunk_hits,chunk_target_count,chunk_full_hit_count,stt_provider&id=eq.${answerId}&user_id=eq.${userId.value}&limit=1`,
      );
      if (!rows.ok) return rows;
      const row = rows.value[0];
      if (row === undefined || row['kind'] !== 'no_script') return ok<EveningChunkRead | null>(null);
      const hits = row['chunk_hits'] === null ? null : ChunkHitsSchema.shape.hits.safeParse(row['chunk_hits']);
      const target: unknown = row['chunk_target_count'];
      const full: unknown = row['chunk_full_hit_count'];
      const provider = ProviderIdSchema.safeParse(row['stt_provider']);
      const countOf = (n: unknown): number | null | undefined => (n === null ? null : typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : undefined);
      const targetCount = countOf(target);
      const fullHitCount = countOf(full);
      if ((hits !== null && !hits.success) || targetCount === undefined || fullHitCount === undefined) return err(internal('evening_answer row has an unexpected shape'));
      return ok<EveningChunkRead | null>({
        hits: hits === null ? null : hits.data,
        targetCount,
        fullHitCount,
        sttProvider: provider.success ? provider.data : null,
      });
    },
    async lastWeekEveningAverages(planDate: PlanDate) {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      // 上一個台北週：本週一往前 7 天到本週一（不含）。
      const sinceMonday = (new Date(`${planDate}T00:00:00Z`).getUTCDay() + 6) % 7;
      const monday = addDays(planDate, -sinceMonday);
      const from = monday.ok ? addDays(monday.value, -7) : monday;
      if (!monday.ok || !from.ok) return err(internal('plan date is out of range'));
      const rows = await getRows(
        `/evening_answer?select=pause_count,filler_count,wpm&user_id=eq.${userId.value}&kind=eq.first&pause_count=not.is.null&filler_count=not.is.null&wpm=not.is.null&created_at=gte.${taipeiMidnight(from.value)}&created_at=lt.${taipeiMidnight(monday.value)}`,
      );
      if (!rows.ok) return rows;
      const sums = { pause: 0, filler: 0, wpm: 0 };
      for (const row of rows.value) {
        const pause: unknown = row['pause_count'];
        const filler: unknown = row['filler_count'];
        const wpm: unknown = row['wpm'];
        if (typeof pause !== 'number' || typeof filler !== 'number' || typeof wpm !== 'number') return err(internal('evening_answer row has an unexpected shape'));
        sums.pause += pause;
        sums.filler += filler;
        sums.wpm += wpm;
      }
      const n = rows.value.length;
      return ok<EveningWeekAverages>(
        n === 0 ? { pauseCount: null, fillerCount: null, wpm: null } : { pauseCount: sums.pause / n, fillerCount: sums.filler / n, wpm: sums.wpm / n },
      );
    },
    async submitShadowAttempt(req: ShadowAttemptRequest) {
      const meta = ShadowAttemptMetaSchema.safeParse({ planDate: req.planDate, itemIndex: req.itemIndex });
      if (!meta.success) return err(internal('shadow attempt request has an unexpected shape'));
      const form = new FormData();
      form.append('audio', new Blob([req.wav.slice()],{ type: 'audio/wav' }), 'shadow.wav');
      form.append('meta', JSON.stringify(meta.data));
      const json = await send(`${functionsUrl}/shadow/attempts`, { method: 'POST', form }, '/shadow/attempts');
      if (!json.ok) return json;
      const parsed = ShadowResultSchema.safeParse(json.value);
      return parsed.success ? ok<ShadowResult>(parsed.data) : err(internal('shadow attempt response has an unexpected shape'));
    },
    async listCheckins(planDate: PlanDate) {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      return checkinRows(
        `/slot_checkin?select=plan_date,slot,step,status,recorded_at&user_id=eq.${userId.value}&plan_date=eq.${planDate}&order=recorded_at.asc`,
      );
    },
    async listCheckinsBetween(from: PlanDate, to: PlanDate) {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      return checkinRows(
        `/slot_checkin?select=plan_date,slot,step,status,recorded_at&user_id=eq.${userId.value}&plan_date=gte.${from}&plan_date=lte.${to}&order=plan_date.asc,recorded_at.asc`,
      );
    },
    async listWeeklyMetrics() {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      const rows = await getRows(
        `/weekly_metric?select=week_start,mastered_new,mastered_cumulative,first_answer_count,pause_filler_per_minute,pause_filler_count_avg,wpm_avg,no_script_chunk_targets,no_script_chunk_spoken,no_script_chunk_spoken_rate&user_id=eq.${userId.value}&order=week_start.desc&limit=${String(WEEKLY_METRIC_WEEKS)}`,
      );
      if (!rows.ok) return rows;
      const metrics: WeeklyMetric[] = [];
      for (const row of rows.value) {
        const parsed = WeeklyMetricSchema.safeParse({
          weekStart: row['week_start'],
          masteredNew: row['mastered_new'],
          masteredCumulative: row['mastered_cumulative'],
          firstAnswerCount: row['first_answer_count'],
          pauseFillerPerMinute: row['pause_filler_per_minute'],
          pauseFillerCountAvg: row['pause_filler_count_avg'],
          wpmAvg: row['wpm_avg'],
          noScriptChunkTargets: row['no_script_chunk_targets'],
          noScriptChunkSpoken: row['no_script_chunk_spoken'],
          noScriptChunkSpokenRate: row['no_script_chunk_spoken_rate'],
        });
        if (!parsed.success) return err(internal('weekly_metric row has an unexpected shape'));
        metrics.push(parsed.data);
      }
      metrics.sort((a, b) => (a.weekStart < b.weekStart ? -1 : a.weekStart > b.weekStart ? 1 : 0));
      return ok<readonly WeeklyMetric[]>(metrics.slice(-WEEKLY_METRIC_WEEKS));
    },
    async listPracticeLog(from: PlanDate, to: PlanDate) {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      const next = addDays(to, 1);
      if (!next.ok) return err(internal('plan date is out of range'));
      const who = `user_id=eq.${userId.value}`;
      const checkins = await checkinRows(
        `/slot_checkin?select=plan_date,slot,step,status,recorded_at&${who}&plan_date=gte.${from}&plan_date=lte.${to}&order=recorded_at.asc`,
      );
      if (!checkins.ok) return checkins;
      const answers = await getRows(
        `/evening_answer?select=id,question_id,kind,created_at,pause_count,filler_count,chunk_target_count,chunk_full_hit_count,audio_path&${who}&created_at=gte.${taipeiMidnight(from)}&created_at=lt.${taipeiMidnight(next.value)}&order=created_at.asc`,
      );
      if (!answers.ok) return answers;
      const attempts = await getRows(
        `/shadow_attempt?select=plan_date,item_index,accuracy,speed_ratio,created_at&${who}&plan_date=gte.${from}&plan_date=lte.${to}&order=created_at.asc`,
      );
      if (!attempts.ok) return attempts;
      const plans = await getRows(`/daily_plan?select=plan_date,actual_category&${who}&plan_date=gte.${from}&plan_date=lte.${to}`);
      if (!plans.ok) return plans;
      const reviews = await getRows(`/card_review?select=review_date&${who}&review_date=gte.${from}&review_date=lte.${to}&limit=${String(PRACTICE_LOG_REVIEW_LIMIT)}`);
      if (!reviews.ok) return reviews;
      const questionIds = [...new Set(answers.value.flatMap((a) => (typeof a['question_id'] === 'string' ? [a['question_id']] : [])))];
      const questions = new Map<string, string>();
      if (questionIds.length > 0) {
        const qrows = await getRows(`/question?select=id,text&id=in.(${questionIds.join(',')})`);
        if (!qrows.ok) return qrows;
        for (const q of qrows.value) {
          if (typeof q['id'] === 'string' && typeof q['text'] === 'string') questions.set(q['id'], q['text']);
        }
      }
      return buildPracticeLog(from, to, { checkins: checkins.value, answers: answers.value, attempts: attempts.value, plans: plans.value, reviews: reviews.value, questions });
    },
    async getEveningAnswer(id: AnswerId) {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      const rows = await getRows(
        `/evening_answer?select=id,question_id,kind,transcript,word_timings,pause_count,filler_count,wpm,diagnosis,upgrade_chunks,chunk_hits,llm_model,stt_provider,audio_path,audio_expires_at,created_at&id=eq.${id}&user_id=eq.${userId.value}&limit=1`,
      );
      if (!rows.ok) return rows;
      const row = rows.value[0];
      if (row === undefined) return err({ kind: 'not_found', entity: 'answer', message: 'evening answer not found' });
      const questionId: unknown = row['question_id'];
      const question = typeof questionId === 'string' ? await getRows(`/question?select=text&id=eq.${questionId}&limit=1`) : null;
      if (question !== null && !question.ok) return question;
      const questionText: unknown = question?.value[0]?.['text'];
      return parseAnswerDetail(row, typeof questionText === 'string' ? questionText : null);
    },
    async audioSignedUrl(path: StoragePath) {
      const failed = (): AppError => ({ kind: 'storage_failed', op: 'sign', message: 'createSignedUrl failed' });
      const encoded = path.split('/').map(encodeURIComponent).join('/');
      const r = await send(`${storageUrl}/object/sign/audio/${encoded}`, { method: 'POST', body: { expiresIn: AUDIO_SIGNED_URL_SECONDS } }, 'audio sign');
      if (!r.ok) return err(failed());
      const body: unknown = r.value;
      const signed = typeof body === 'object' && body !== null && 'signedURL' in body ? body.signedURL : undefined;
      return typeof signed === 'string' && signed.startsWith('/') ? ok(`${storageUrl}${signed}`) : err(failed());
    },
    async countCardsByState() {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      const counts: Record<CardState, number> = { collected: 0, learning: 0, reviewing: 0, mastered: 0 };
      // PostgREST 預設一次最多回 1000 列，分頁讀完。
      for (let offset = 0; ; offset += CARD_STATE_PAGE) {
        const rows = await getRows(`/card?select=state&user_id=eq.${userId.value}&order=id.asc&limit=${String(CARD_STATE_PAGE)}&offset=${String(offset)}`);
        if (!rows.ok) return rows;
        for (const row of rows.value) {
          const state = CardStateSchema.safeParse(row['state']);
          if (!state.success) return err(internal('card row has an unexpected shape'));
          counts[state.data] += 1;
        }
        if (rows.value.length < CARD_STATE_PAGE) return ok<Readonly<Record<CardState, number>>>(counts);
      }
    },
    async firstCheckinDate() {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      const rows = await getRows(`/slot_checkin?select=plan_date&user_id=eq.${userId.value}&order=plan_date.asc&limit=1`);
      if (!rows.ok) return rows;
      const first = rows.value[0];
      if (first === undefined) return ok<PlanDate | null>(null);
      const parsed = PlanDateSchema.safeParse(first['plan_date']);
      return parsed.success ? ok<PlanDate | null>(parsed.data) : err(internal('slot_checkin row has an unexpected shape'));
    },
    async noonCardCounts(from: PlanDate, to: PlanDate) {
      const userId = await signedInUserId();
      if (!userId.ok) return userId;
      const rows = await getRows(
        `/daily_plan?select=plan_date,card_ids&user_id=eq.${userId.value}&plan_date=gte.${from}&plan_date=lte.${to}&noon_prepared_at=not.is.null`,
      );
      if (!rows.ok) return rows;
      const counts = new Map<PlanDate, number>();
      for (const row of rows.value) {
        const date = PlanDateSchema.safeParse(row['plan_date']);
        const ids: unknown = row['card_ids'];
        if (!date.success || !Array.isArray(ids) || !(ids as readonly unknown[]).every((id) => CardIdSchema.safeParse(id).success)) {
          return err(internal('daily_plan row has an unexpected shape'));
        }
        counts.set(date.data, ids.length);
      }
      return ok<ReadonlyMap<PlanDate, number>>(counts);
    },
    async createCard(req: CreateCardRequest) {
      const body = CreateCardRequestSchema.safeParse(req);
      if (!body.success) return err(internal('create card request has an unexpected shape'));
      const json = await postApi('/cards', body.data);
      if (!json.ok) return json;
      const parsed = CreateCardResponseSchema.safeParse(json.value);
      return parsed.success ? ok<CreateCardResponse>(parsed.data) : err(internal('create card response has an unexpected shape'));
    },
    async lookupSelection(req: CardLookupRequest) {
      const body = CardLookupRequestSchema.safeParse(req);
      if (!body.success) return err(internal('lookup request has an unexpected shape'));
      const json = await postApi('/cards/lookup', body.data);
      if (!json.ok) return json;
      const parsed = CardLookupResponseSchema.safeParse(json.value);
      return parsed.success ? ok<CardLookupResponse>(parsed.data) : err(internal('lookup response has an unexpected shape'));
    },
    async enrichCard(id: CardId) {
      const json = await send(`${functionsUrl}/cards/${id}/enrich`, { method: 'POST' }, '/cards/:id/enrich');
      if (!json.ok) return json;
      const parsed = CardSchema.safeParse(json.value);
      return parsed.success ? ok<Card>(parsed.data) : err(internal('enrich response has an unexpected shape'));
    },
    async *generateCard(input: string, signal: AbortSignal): AsyncGenerator<CardStreamEvent> {
      const errorEvent = (e: AppError): CardStreamEvent => ({ type: 'error', error: toApiErrorBody(e).error });
      const body = CardGenerateRequestSchema.safeParse({ input });
      if (!body.success) {
        yield errorEvent(internal('generate request has an unexpected shape'));
        return;
      }
      const token = await tryCatchAsync(() => deps.getAccessToken(), () => internal('getAccessToken failed'));
      if (!token.ok || token.value === null) {
        yield errorEvent(token.ok ? unauthenticated() : token.error);
        return;
      }
      const { value: accessToken } = token;
      const res = await tryCatchAsync(
        () =>
          deps.fetch(`${functionsUrl}/cards/generate`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
              ...(config.publishableKey === undefined ? {} : { apikey: config.publishableKey }),
            },
            body: JSON.stringify(body.data),
            signal,
          }),
        () => internal('generate request failed'),
      );
      // 每次 await 之後重讀（TypeScript 會把 `signal.aborted` 縮成 false）。
      const aborted = (): boolean => signal.aborted;
      if (aborted()) return;
      if (!res.ok) {
        yield errorEvent(res.error);
        return;
      }
      const response = res.value;
      if (!response.ok) {
        const json = await tryCatchAsync(() => response.json() as Promise<unknown>, () => internal('generate response is not JSON'));
        const parsed = json.ok ? ApiErrorBodySchema.safeParse(json.value) : null;
        if (aborted()) return;
        yield parsed?.success === true
          ? { type: 'error', error: parsed.data.error }
          : errorEvent(json.ok ? internal('generate error response has an unexpected shape') : json.error);
        return;
      }
      const reader = response.body?.getReader();
      if (reader === undefined) {
        yield errorEvent(internal('generate response has no body'));
        return;
      }
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const chunk = await tryCatchAsync(() => reader.read(), () => internal('generate stream failed'));
        if (aborted()) return;
        if (!chunk.ok) {
          yield errorEvent(chunk.error);
          return;
        }
        buffer += decoder.decode(chunk.value.value, { stream: !chunk.value.done });
        const lines = buffer.split('\n');
        buffer = chunk.value.done ? '' : (lines.pop() ?? '');
        for (const line of lines) {
          if (line.trim() === '') continue;
          const parsedLine = tryCatch(() => JSON.parse(line) as unknown, () => internal('generate line is not JSON'));
          const event = parsedLine.ok ? CardStreamEventSchema.safeParse(parsedLine.value) : null;
          if (event === null || !event.success) {
            yield errorEvent(internal('generate line has an unexpected shape'));
            return;
          }
          yield event.data;
          if (event.data.type === 'done' || event.data.type === 'error') return;
        }
        if (chunk.value.done) {
          yield errorEvent(internal('generate stream ended early'));
          return;
        }
      }
    },
    async listRecentManualCards(limit: 5) {
      const rows = await getRows(`/card?select=*&source_type=eq.manual&order=created_at.desc&limit=${String(limit)}`);
      if (!rows.ok) return rows;
      const cards: Card[] = [];
      for (const row of rows.value) {
        const parsed = CardSchema.safeParse(cardCandidate(row));
        if (!parsed.success) return err(internal('card row has an unexpected shape'));
        cards.push(parsed.data);
      }
      return ok<readonly Card[]>(cards);
    },
    async markArticleRead(id: ArticleId) {
      const r = await send(
        `${restUrl}/news_article?id=eq.${id}&read_at=is.null`,
        { method: 'PATCH', body: { read_at: new Date().toISOString() } },
        'rest',
      );
      return r.ok ? ok(null) : r;
    },
    async getArticlePublishedAt(id: ArticleId) {
      const rows = await getRows(`/news_article?select=published_at&id=eq.${id}&limit=1`);
      if (!rows.ok) return rows;
      const publishedAt = rows.value[0]?.['published_at'];
      return typeof publishedAt === 'string' ? ok(publishedAt) : err(internal('news_article row has no published_at'));
    },
    async getResume() {
      const rows = await getRows('/resume?select=file_name,pii_removed,uploaded_at&limit=1');
      if (!rows.ok) return rows;
      const row = rows.value[0];
      if (row === undefined) return ok<ResumeView | null>(null);
      const qs = await getRows('/question?select=id,category,text,cited_experience&source=eq.resume&retired=eq.false&order=created_at.asc');
      if (!qs.ok) return qs;
      const parsed = ResumeViewSchema.safeParse({
        fileName: row['file_name'],
        piiRemoved: row['pii_removed'],
        uploadedAt: row['uploaded_at'],
        questions: qs.value.map((q) => ({ id: q['id'], category: q['category'], text: q['text'], citedExperience: q['cited_experience'] })),
      });
      return parsed.success ? ok<ResumeView | null>(parsed.data) : err(internal('resume row has an unexpected shape'));
    },
    async uploadResumeFile(file: Blob, ext: 'pdf' | 'docx') {
      const bucket = config.resumeBucket;
      if (bucket === undefined) return err(internal('resume bucket is not configured'));
      const session = await tryCatchAsync(() => auth.getSession(), () => internal('getSession failed'));
      if (!session.ok) return session;
      const user = session.value.data.session?.user;
      if (session.value.error !== null || user === undefined) return err(unauthenticated());
      const path = StoragePathSchema.safeParse(`${user.id}/resume/${crypto.randomUUID()}.${ext}`);
      if (!path.success) return err(internal('resume path is invalid'));
      const contentType = ext === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const uploaded = await tryCatchAsync(
        async () => await bucket.upload(path.data, file, { contentType, upsert: false }),
        (): AppError => ({ kind: 'storage_failed', op: 'upload', message: 'upload failed' }),
      );
      if (!uploaded.ok) return uploaded;
      return uploaded.value.error === null ? ok<StoragePath>(path.data) : err({ kind: 'storage_failed', op: 'upload', message: 'upload failed' });
    },
    async removeResumeFile(path: StoragePath) {
      const bucket = config.resumeBucket;
      if (bucket === undefined) return err(internal('resume bucket is not configured'));
      const removed = await tryCatchAsync(
        async () => await bucket.remove([path]),
        (): AppError => ({ kind: 'storage_failed', op: 'delete', message: 'delete failed' }),
      );
      if (!removed.ok) return removed;
      return removed.value.error === null ? ok(null) : err({ kind: 'storage_failed', op: 'delete', message: 'delete failed' });
    },
    async createResume(req: ResumeUpload) {
      const body = ResumeUploadSchema.safeParse(req);
      if (!body.success) return err(internal('resume request has an unexpected shape'));
      const json = await postApi('/resume', body.data);
      if (!json.ok) return json;
      const parsed = ResumeUploadResponseSchema.safeParse(json.value);
      return parsed.success ? ok<ResumeUploadResponse>(parsed.data) : err(internal('resume response has an unexpected shape'));
    },
    async deleteResume() {
      const json = await send(`${functionsUrl}/resume`, { method: 'DELETE' }, '/resume');
      if (!json.ok) return json;
      const parsed = ResumeDeleteResponseSchema.safeParse(json.value);
      return parsed.success ? ok(null) : err(internal('resume delete response has an unexpected shape'));
    },
    async tts(text) {
      const json = await postTts(text);
      if (!json.ok) return json;
      const parsed = TtsResponseSchema.safeParse(json.value);
      return parsed.success ? ok(parsed.data) : err(internal('tts response has an unexpected shape'));
    },
    async ttsSignedUrl(path: StoragePath) {
      const bucket = config.ttsBucket;
      if (bucket === undefined) return err(internal('tts bucket is not configured'));
      const r = await tryCatchAsync(
        async () => await bucket.createSignedUrl(path, TTS_SIGNED_URL_SECONDS),
        () => internal('createSignedUrl failed'),
      );
      if (!r.ok) return r;
      const url = r.value.data?.signedUrl;
      return r.value.error === null && url !== undefined
        ? ok(url)
        : err({ kind: 'storage_failed', op: 'sign', message: 'createSignedUrl failed' });
    },
    async getSession() {
      const r = await tryCatchAsync(() => auth.getSession(), () => internal('getSession failed'));
      if (!r.ok) return r;
      if (r.value.error !== null) return err(internal('getSession failed'));
      const { session } = r.value.data;
      return session === null ? ok(null) : toSession(session);
    },
    async signInWithPassword(email, password) {
      const r = await tryCatchAsync(() => auth.signInWithPassword({ email, password }), () => internal('signInWithPassword failed'));
      if (!r.ok) return r;
      const { error, data } = r.value;
      if (error !== null) {
        return err(isBadCredentials(error) ? { kind: 'unauthenticated', message: 'invalid credentials' } : internal('signInWithPassword failed'));
      }
      return data.session === null ? err(internal('signInWithPassword returned no session')) : toSession(data.session);
    },
    async signOut() {
      const r = await tryCatchAsync(() => auth.signOut(), () => internal('signOut failed'));
      if (!r.ok) return r;
      return r.value.error === null ? ok(undefined) : err(internal('signOut failed'));
    },
  };
}

/** api/index.ts 在 VITE_DATA_MODE=supabase 時呼叫。URL 與金鑰缺漏在建置時就被 vite.config.ts 擋下。 */
export function createApi(): ApiRuntime {
  const url = import.meta.env.VITE_SUPABASE_URL ?? '';
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';
  const supabase = createClient(url, key);
  // 組成根注入 fetch 與 token 來源（§9.1.7）；未登入或取不到 token 回 null，不丟例外。
  const deps: ApiClientDeps = {
    fetch: (input, init) => globalThis.fetch(input, init),
    getAccessToken: async () => {
      const r = await tryCatchAsync(() => supabase.auth.getSession(), () => internal('getSession failed'));
      return r.ok ? (r.value.data.session?.access_token ?? null) : null;
    },
  };
  const client = createSupabaseApiClient(supabase.auth, deps, {
    functionsUrl: `${url}/functions/v1/api`,
    restUrl: `${url}/rest/v1`,
    storageUrl: `${url}/storage/v1`,
    publishableKey: key,
    ttsBucket: supabase.storage.from('tts'),
    audioBucket: supabase.storage.from('audio'),
    resumeBucket: supabase.storage.from('resume'),
  });
  return { client, preview: null };
}
