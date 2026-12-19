import type {
  AnswerId,
  AppError,
  ArticleId,
  Card,
  CardId,
  CardLookupRequest,
  CardLookupResponse,
  CardState,
  CardStreamEvent,
  ChunkHitEntry,
  ChunkHits,
  CheckinEvent,
  CheckinRecord,
  CreateCardRequest,
  CreateCardResponse,
  DailyPlan,
  DiagnoseResponse,
  DiagnosisMark,
  EveningAnswerRequest,
  EveningAnswerResponse,
  EveningUpgradeRequest,
  EveningUpgradeResponse,
  LlmModelId,
  NoonToday,
  PlanDate,
  ProviderId,
  QuestionId,
  Result,
  RetryResponse,
  ResumeUpload,
  ResumeUploadResponse,
  ResumeView,
  ReviewRequest,
  SeniorSentence,
  SettingsPatch,
  SettingsResponse,
  ShadowResult,
  Slot,
  SrsSettings,
  StoragePath,
  TtsResponse,
  UpgradeChunk,
  UserId,
  WeeklyMetric,
} from '@english-coach/contracts';
import type { ReviewedTodayCard, ReviewingFallbackCard } from '@english-coach/domain';

/** 晚上提示 chunk 的來源（T-039）：今天評過的卡、補位用的 Reviewing 卡，加上每張卡目前的狀態（畫面顯示用）。 */
export type EveningHintSources = {
  readonly reviewedToday: readonly ReviewedTodayCard[];
  readonly reviewingFallback: readonly ReviewingFallbackCard[];
  readonly states: ReadonlyMap<CardId, CardState>;
};

/** 本人這個台北日期 `kind = 'first'` 的晚上作答列（只取首頁與作答頁要的欄位）。 */
export type EveningFirstAnswer = {
  readonly id: AnswerId;
  readonly status: 'uploaded' | 'transcribed' | 'diagnosed' | 'failed';
  readonly failure: Readonly<Record<string, unknown>> | null;
};

/** 跟讀改寫版要的首答資料（T-042a）：只有已診斷的首答才有。 */
export type EveningRetellSource = {
  readonly questionId: QuestionId;
  /** `diagnosis.senior[].text`，依句序。 */
  readonly senior: readonly string[];
  readonly upgradeChunks: readonly UpgradeChunk[];
  /** 勾選的升級語塊索引（遞增、不重複）；沒按過 upgrade 是 `[]`。 */
  readonly selectedUpgradeIndexes: readonly number[];
};

/** 無稿重答那一列已存的 chunk 命中（T-042b）。`hits` 為 `null`＝還沒算過（要呼叫 `chunksEveningAnswer`）；分數＝`fullHitCount`（ADR-011：每個 full 1 分）。 */
export type EveningChunkRead = {
  readonly hits: readonly ChunkHitEntry[] | null;
  readonly targetCount: number | null;
  readonly fullHitCount: number | null;
  /** 這次逐字稿的語音辨識供應商；列上沒有或不認得時是 `null`。 */
  readonly sttProvider: ProviderId | null;
};

/** 上一個台北週首答的三個統計平均；沒有可用的列時三個都是 `null`。 */
export type EveningWeekAverages = {
  readonly pauseCount: number | null;
  readonly fillerCount: number | null;
  readonly wpm: number | null;
};

/** 練習紀錄的一列（T-045）：`status` 取當天該步驟的 `slot_checkin`（`completed`／`skipped`／沒有）；缺資料的欄位是 `null`，畫面不顯示、不猜。 */
export type PracticeLogStatus = 'completed' | 'skipped' | null;

type PracticeLogRowOf<Slot_ extends Slot, Step extends string, Summary> = {
  readonly slot: Slot_;
  readonly step: Step;
  readonly status: PracticeLogStatus;
  readonly summary: Summary;
};

export type PracticeLogRow =
  | PracticeLogRowOf<
      'evening',
      'first_answer',
      {
        /** 沒有作答列時是 `null`（不能點開）。 */
        readonly answerId: AnswerId | null;
        readonly question: string | null;
        /** `pause_count + filler_count`。 */
        readonly pauseFillerCount: number | null;
        /** 錄音已刪（`audio_path` 是 `null`）：只剩文字。 */
        readonly textOnly: boolean;
      }
    >
  | PracticeLogRowOf<
      'evening',
      'no_script',
      {
        readonly answerId: AnswerId | null;
        readonly spoken: number | null;
        readonly targets: number | null;
        readonly textOnly: boolean;
      }
    >
  | PracticeLogRowOf<'morning', 'shadowing', { readonly accuracy: number | null; readonly speedRatio: number | null }>
  | PracticeLogRowOf<'morning', 'reading', { readonly category: 'ai' | 'software' | 'semiconductor' | null }>
  | PracticeLogRowOf<'noon', 'cards', { readonly cardCount: number | null; readonly minutes: number | null }>;

export type PracticeLogDay = { readonly planDate: PlanDate; readonly rows: readonly PracticeLogRow[] };

/** 一次晚上作答的完整內容（T-045 單次頁）。 */
export type EveningAnswerDetail = {
  readonly id: AnswerId;
  readonly kind: 'first' | 'no_script';
  readonly planDate: PlanDate;
  readonly createdAt: string;
  readonly question: string;
  readonly transcript: string | null;
  /** 逐字稿的字（`word_timings` 的 `word`），標記的字序號就是陣列索引。 */
  readonly words: readonly string[];
  /** 這些字序號的後面有超過 2 秒的停頓。 */
  readonly pauseAfter: readonly number[];
  readonly marks: readonly DiagnosisMark[];
  readonly senior: readonly SeniorSentence[];
  readonly upgradeChunks: readonly UpgradeChunk[];
  readonly pauseCount: number | null;
  readonly fillerCount: number | null;
  readonly wpm: number | null;
  /** 無稿重答的命中；沒算過或不是無稿重答是 `null`。 */
  readonly hits: readonly ChunkHitEntry[] | null;
  readonly sttProvider: ProviderId | null;
  readonly llmModel: LlmModelId | null;
  /** `null`＝錄音已刪。 */
  readonly audioPath: StoragePath | null;
  readonly audioExpiresAt: string;
};

/** `wav` 是 T-029 `ShadowWav.wav` 的位元組（16 kHz mono）。 */
export type ShadowAttemptRequest = {
  readonly planDate: PlanDate;
  readonly itemIndex: number;
  readonly wav: Uint8Array;
};

export type AuthSession ={ readonly userId: UserId; readonly email: string };

/** 組成根注入的依賴（ARCHITECTURE §9.1.7）：supabase 版的方法只用這兩個，不直接用全域 `fetch`。 */
export type ApiClientDeps = {
  readonly fetch: typeof globalThis.fetch;
  /** 未登入或沒有 token 回 `null`，不丟例外。 */
  readonly getAccessToken: () => Promise<string | null>;
};

/**
 * `Result<TtsResponse, AppError>`，另帶選填的 `error`：未縮小 `ok` 時也能讀 `error`。
 * QA 探針 `api-client-factory.qa.test.ts` 以 `ApiClient & { tts(): … }` 交集型別呼叫 `tts` 後直接讀 `r.error`，
 * 重載時取第一個簽名（這裡），嚴格的 `Result` 會讓 `tsc -b` 失敗；T-020 已把 `tts` 改回必填，QA 改探針後可收回（見報告）。
 */
export type TtsOutcome = Result<TtsResponse, AppError> & { readonly error?: AppError };

export interface ApiClient {
  getSession(): Promise<Result<AuthSession | null, AppError>>;
  signInWithPassword(email: string, password: string): Promise<Result<AuthSession, AppError>>;
  signOut(): Promise<Result<void, AppError>>;
  /** POST /tts（§4.19）：語音只從設定讀。 */
  tts(text: string): Promise<TtsOutcome>;
  /** 已有物件（例如 `shadow_items[i].tts_path`）時只要 signed URL（3600 秒）。 */
  ttsSignedUrl(path: StoragePath): Promise<Result<string, AppError>>;
  /** GET /settings（§4.15.2）：完整設定、時段開始時間、本月付費用量（估算）。 */
  getSettings(): Promise<Result<SettingsResponse, AppError>>;
  /** POST /settings（§4.15.2）：送 patch，回完整設定；伺服器驗證不合格回 `validation`（`issues` 帶路徑）。 */
  saveSettings(patch: SettingsPatch): Promise<Result<SettingsResponse, AppError>>;
  /** POST /noon/today（§4.14.6）：本體永遠 `{ retry }`；只有「重試」鈕傳 `true`。`signal` 傳給 fetch。 */
  noonToday(retry: boolean, signal?: AbortSignal): Promise<Result<NoonToday, AppError>>;
  /** POST /plan/today（冪等）。 */
  planToday: () => Promise<Result<DailyPlan, AppError>>;
  /** 讀 `card` 表（只回請求的 id 中讀得到的）。 */
  listCards: (ids: readonly CardId[]) => Promise<Result<readonly Card[], AppError>>;
  /** 這個台北日期已評過的卡（`card_review.review_date`）。 */
  listReviewedCardIds: (planDate: PlanDate) => Promise<Result<readonly CardId[], AppError>>;
  /** `profile.settings.srs`；缺就用預設值。 */
  getSrsSettings: () => Promise<Result<SrsSettings, AppError>>;
  /** POST /reviews；今天已評過回 `conflict`。 */
  review: (req: ReviewRequest) => Promise<Result<Card, AppError>>;
  /** POST /checkins（冪等）。 */
  checkin: (e: CheckinEvent) => Promise<Result<null, AppError>>;
  /** 把晚上錄音上傳到 `audio` bucket 的 `<user_id>/evening/<uploadId>.webm`（§4.16.0）；物件已存在算成功。 */
  uploadEveningAudio(uploadId: string, audio: ArrayBuffer): Promise<Result<null, AppError>>;
  /** POST /evening/answers（§4.16.0）：錄音已先上傳，送 `{ uploadId, questionId, kind }`。 */
  submitEveningAnswer(req: EveningAnswerRequest): Promise<Result<EveningAnswerResponse, AppError>>;
  /** POST /evening/answers/:id/diagnose（§4.16.1）：已診斷過的列回已存結果；沒有 GET，重新整理也用這個。 */
  diagnoseEveningAnswer(answerId: AnswerId): Promise<Result<DiagnoseResponse, AppError>>;
  /** POST /retry/:answerId（§4.16.3）：只重送給同一個供應商；還沒到可重送時間回 429（`retryAfterSec` 是剩餘秒數）；回應以 `step` 區分。 */
  retryAnswer(answerId: AnswerId): Promise<Result<RetryResponse, AppError>>;
  /** POST /evening/upgrade（§4.16.6 第 1 點）：`chunkIndexes` 是首答 `upgrade_chunks` 的 0 起算索引，可為空；再送一次換值。 */
  upgradeEvening(req: EveningUpgradeRequest): Promise<Result<EveningUpgradeResponse, AppError>>;
  /** 晚上提示 chunk 的輸入（§4.5）：當天 `card_review` 與補位用的 Reviewing 卡；讀表用使用者身分。 */
  listEveningHintSources(planDate: PlanDate): Promise<Result<EveningHintSources, AppError>>;
  /** 本人當天（台北日期）`kind = 'first'` 的作答列；沒有回 `null`。 */
  findEveningFirstAnswer(planDate: PlanDate): Promise<Result<EveningFirstAnswer | null, AppError>>;
  /** 讀本人這一列已診斷首答的 Senior 句、升級語塊與勾選索引（T-042a；以使用者身分讀表）；沒有這一列、不是本人、不是首答或還沒診斷回 `null`。 */
  readEveningRetellSource(answerId: AnswerId): Promise<Result<EveningRetellSource | null, AppError>>;
  /** POST /evening/answers/:id/chunks（§4.16.6 第 4 點）：無稿重答的 chunk 命中。 */
  chunksEveningAnswer(answerId: AnswerId): Promise<Result<ChunkHits, AppError>>;
  /** 讀本人這一列無稿重答已存的命中（T-042b；以使用者身分讀 `evening_answer`）；沒有這一列、不是本人或不是無稿重答回 `null`。 */
  readEveningChunkResult(answerId: AnswerId): Promise<Result<EveningChunkRead | null, AppError>>;
  /** 上一個台北週（週一到週日）首答的 `pause_count`、`filler_count`、`wpm` 平均。 */
  lastWeekEveningAverages(planDate: PlanDate): Promise<Result<EveningWeekAverages, AppError>>;
  /** POST /shadow/attempts（§4.18.1）：multipart 送 WAV 與 `{ planDate, itemIndex }`；不重試、不改用其他供應商。 */
  submitShadowAttempt(req: ShadowAttemptRequest): Promise<Result<ShadowResult, AppError>>;
  /** 讀本人這個台北日期的 `slot_checkin`（§4.8.3、§5.1 讀取類）。 */
  listCheckins(planDate: PlanDate): Promise<Result<readonly CheckinRecord[], AppError>>;
  /** 讀本人 `from`～`to`（含頭含尾，台北日期）的 `slot_checkin`，依 `plan_date` 排序（§4.8.3）。 */
  listCheckinsBetween(from: PlanDate, to: PlanDate): Promise<Result<readonly CheckinRecord[], AppError>>;
  /** `weekly_metric` view 最後 12 列，依 `weekStart` 遞增（§4.8.4）；不到 12 列照實際列數；有不合格的列回 `internal`。 */
  listWeeklyMetrics(): Promise<Result<readonly WeeklyMetric[], AppError>>;
  /** `from`～`to`（含頭含尾，台北日期）每天早中晚的練習紀錄，新到舊；沒有任何紀錄的日子不在結果裡。 */
  listPracticeLog(from: PlanDate, to: PlanDate): Promise<Result<readonly PracticeLogDay[], AppError>>;
  /** 讀本人一次晚上作答（單次頁）；不是本人或沒有這一列回 `not_found`。 */
  getEveningAnswer(id: AnswerId): Promise<Result<EveningAnswerDetail, AppError>>;
  /** `audio` bucket 物件的 signed URL（3600 秒）；失敗一律是 `storage_failed`（`op: 'sign'`）。 */
  audioSignedUrl(path: StoragePath): Promise<Result<string, AppError>>;
  /** 本人各狀態的卡數；四個鍵都在，沒有就是 0。 */
  countCardsByState(): Promise<Result<Readonly<Record<CardState, number>>, AppError>>;
  /** 本人最早的 `slot_checkin.plan_date`；沒有紀錄回 `null`。 */
  firstCheckinDate(): Promise<Result<PlanDate | null, AppError>>;
  /** `from`～`to` 內已凍結中午（`noon_prepared_at` 不是 null）的每天 `card_ids` 張數；沒凍結的日子不在結果裡（§4.14.6）。 */
  noonCardCounts(from: PlanDate, to: PlanDate): Promise<Result<ReadonlyMap<PlanDate, number>, AppError>>;
  /** 讀本人的履歷與未退休的履歷題（§4.21；沒有 `GET /resume`，由 `api/supabase/` 以使用者身分讀表）；沒有履歷回 `null`。 */
  getResume(): Promise<Result<ResumeView | null, AppError>>;
  /** 把履歷原檔上傳到 `resume` bucket 的 `<user_id>/resume/<uuid>.<ext>`（§4.12.1）；上傳失敗一律是 `storage_failed`（可重試）。 */
  uploadResumeFile(file: Blob, ext: 'pdf' | 'docx'): Promise<Result<StoragePath, AppError>>;
  /** 刪掉剛上傳、但 `POST /resume` 失敗的那個原檔（盡力而為）。 */
  removeResumeFile(path: StoragePath): Promise<Result<null, AppError>>;
  /** POST /resume（§4.21、§5.8.6）：送路徑、去個資後的文字、原始檔名與移除計數；回新題目。 */
  createResume(req: ResumeUpload): Promise<Result<ResumeUploadResponse, AppError>>;
  /** DELETE /resume（§4.9 第 4 點）。 */
  deleteResume(): Promise<Result<null, AppError>>;
  /** POST /cards（§4.22.5）：不呼叫 AI；新建與重複都回 `{ card, alreadyCollected }`（重複時是既有那張）。 */
  createCard(req: CreateCardRequest): Promise<Result<CreateCardResponse, AppError>>;
  /** POST /cards/lookup（§5.8.2）：反白任意詞句時才呼叫；回中文意思與使用的模型。 */
  lookupSelection(req: CardLookupRequest): Promise<Result<CardLookupResponse, AppError>>;
  /** POST /cards/:id/enrich（§4.17）：只補卡片上空的欄位；已補齊時直接回卡片。 */
  enrichCard(id: CardId): Promise<Result<Card, AppError>>;
  /**
   * POST /cards/generate（§5.8.4）：讀 NDJSON，一行一個事件；網路錯誤、HTTP 錯誤都轉成一個 `error` 事件後結束，不丟例外。
   * `signal` 中止時直接結束（不再產生事件）。
   */
  generateCard(input: string, signal: AbortSignal): AsyncIterable<CardStreamEvent>;
  /** `source_type = 'manual'` 的卡，新的在前（「最近新增」）。 */
  listRecentManualCards(limit: 5): Promise<Result<readonly Card[], AppError>>;
  /** 只在 `news_article.read_at` 為 null 時寫入（§11.2 v1.21）。 */
  markArticleRead(id: ArticleId): Promise<Result<null, AppError>>;
  /** `news_article.published_at`（ISO 字串）。 */
  getArticlePublishedAt(id: ArticleId): Promise<Result<string, AppError>>;
}

/** 預覽（mock 模式）才有：畫面據此顯示「預覽：假資料」，不需要知道資料模式。 */
export type PreviewInfo = {
  readonly marker: string;
  readonly unknownScenario: string | null;
};

export type ApiRuntime = {
  readonly client: ApiClient;
  readonly preview: PreviewInfo | null;
};
