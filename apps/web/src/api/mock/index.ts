import {
  AnswerIdSchema,
  CardIdSchema,
  CardLookupRequestSchema,
  CheckinEventSchema,
  CreateCardRequestSchema,
  DEFAULT_TTS_VOICE,
  err,
  EveningUpgradeRequestSchema,
  NtdSchema,
  ok,
  PlanDateSchema,
  QuestionIdSchema,
  ResumeUploadSchema,
  SettingsPatchSchema,
  SettingsSchema,
  ShadowAttemptMetaSchema,
  SlotStartSchema,
  SrsSettingsSchema,
  StoragePathSchema,
  toApiErrorBody,
  UpgradeChunkSchema,
} from '@english-coach/contracts';
import type {
  AppError,
  Card,
  CheckinRecord,
  ChunkHitEntry,
  DailyPlan,
  DiagnoseResponse,
  NoonToday,
  PlanDate,
  ResumeView,
  Settings,
  SettingsPatch,
  SettingsResponse,
  ShadowResult,
  UpgradeChunk,
} from '@english-coach/contracts';
import { addDays, applyReview, buildNoonItem, chunkKey, toTaipeiPlanDate } from '@english-coach/domain';
import type { ApiClient, ApiRuntime } from '../client';
import { DEMO_USER_ID, demoSession } from './fixtures/demo-session';
import { MOCK_FALLBACK_PUBLISHED_AT, parseCheckinsParam, recordOf, withMorningContent } from './fixtures/morning/data';
import { generateVariantOf, mockGenerateEvents } from './fixtures/generate/data';
import { MOCK_LOG_DAYS, mockEveningAnswer, mockPracticeLog, mockWeeklyMetrics } from './fixtures/growth/data';
import { noonFixture } from './fixtures/noon';
import { MOCK_CARD_COUNTS, mockFirstCheckinDate, mockHistoryBetween, mockNoonCounts } from './fixtures/records/data';
import { mockResumeQuestions, mockResumeView, resumeVariantOf } from './fixtures/resume/data';
import type { NoonFixtureSize } from './fixtures/noon';

export const MOCK_MARKER = '__EC_MOCK__';
/** public/mock/tts.wav（約 0.1 秒的靜音）。 */
export const MOCK_TTS_URL = '/mock/tts.wav';
const MOCK_TTS_DURATION_MS = 100;
export const MOCK_EVENING_ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');
/** 同 `fixtures/morning/data.ts` 的 `tonightQuestion.id`：首答與今晚題目是同一題。 */
const MOCK_EVENING_QUESTION_ID = QuestionIdSchema.parse('00000000-0000-4000-a000-000000000001');
/** 無稿重答（`kind: 'no_script'`）送出後的 answerId（T-042a）。 */
export const MOCK_EVENING_NO_SCRIPT_ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e02');
export const MOCK_EVENING_TRANSCRIPT = 'mock: I usually work on my English every evening.';
export const MOCK_SCENARIOS = ['default', 'empty', 'error', 'fallback-article', 'prep-pending', 'offline'] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

const isScenario = (name: string): name is MockScenario => (MOCK_SCENARIOS as readonly string[]).includes(name);

/** `?scenario=<名稱>`：沒有參數 → default；不認得 → default，並把原字串放在 unknown。 */
export function parseScenario(search: string): { readonly scenario: MockScenario; readonly unknown: string | null } {
  const raw = new URLSearchParams(search).get('scenario');
  if (raw === null || raw === '') return { scenario: 'default', unknown: null };
  if (isScenario(raw)) return { scenario: raw, unknown: null };
  return { scenario: 'default', unknown: raw };
}

/** mock 的「本月付費用量（估算）」。 */
export const MOCK_PAID_USAGE_NTD = NtdSchema.parse(42);

function mergeMockPatch(current: Settings, patch: SettingsPatch): Settings {
  return {
    ...current,
    llm: overlay(current.llm, patch.llm),
    stt: overlay(current.stt, patch.stt),
    pronunciation: overlay(current.pronunciation, patch.pronunciation),
    tts: overlay(current.tts, patch.tts),
    cards: overlay(current.cards, patch.cards),
    srs: patch.srs ?? current.srs,
    news: patch.news ?? current.news,
    ui: {
      m2_seen: [...new Set([...current.ui.m2_seen, ...(patch.ui?.m2_seen ?? [])])].sort((a, b) => a - b),
      shadow_auto_listen: patch.ui?.shadow_auto_listen ?? current.ui.shadow_auto_listen,
    },
  };
}

function overlay<T extends object>(base: T, part: { readonly [K in keyof T]?: T[K] | undefined } | undefined): T {
  if (part === undefined) return base;
  return { ...base, ...Object.fromEntries(Object.entries(part).filter(([, v]) => v !== undefined)) };
}

const issuesOf = (e: { readonly issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[] }): AppError => ({
  kind: 'validation',
  message: 'invalid request',
  issues: e.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
});

/** `?noon=` 的值（沒有對應的情境名稱，`MOCK_SCENARIOS` 的清單由 QA 固定）；不認得的值當成沒帶。 */
type NoonVariant = 'short' | 'simplified' | 'simplified-short' | 'list-failed' | 'list-pending';
const NOON_VARIANTS: readonly NoonVariant[] = ['short', 'simplified', 'simplified-short', 'list-failed', 'list-pending'];

function noonVariantOf(search: string): NoonVariant | null {
  const raw = new URLSearchParams(search).get('noon');
  return NOON_VARIANTS.find((v) => v === raw) ?? null;
}

/** 中午複習的張數：`empty` 是 0 張；`?noon=short` 是 18 張；`simplified-short` 是 12 張；其餘 25 張。 */
function noonSizeOf(scenario: MockScenario, variant: NoonVariant | null): NoonFixtureSize {
  if (scenario === 'empty') return 0;
  if (variant === 'short') return 18;
  return variant === 'simplified-short' ? 12 : 25;
}

type ReadyNoon = Extract<NoonToday, { readonly status: 'ready' }>;

function noonReadyOf(plan: DailyPlan): NoonToday {
  if (plan.status !== 'ready') return { status: 'pending', planDate: plan.planDate };
  const ready: ReadyNoon = {
    status: 'ready',
    planDate: plan.planDate,
    cardIds: plan.cardIds,
    noonItems: plan.noonItems,
    seedRemaining: plan.seedRemaining,
    noonFallbackReason: plan.noonFallbackReason,
  };
  return ready;
}

function noonFailure(planDate: PlanDate): Extract<NoonToday, { readonly status: 'failed' }> {
  return {
    status: 'failed',
    planDate,
    failure: {
      step: 'noon',
      error: { kind: 'plan_not_ready', message: 'mock: the noon list is not ready', retryable: true },
      timeout_sec: null,
      failed_at: new Date().toISOString(),
    },
  };
}

/** 已評過的卡存在這個分頁的 sessionStorage（重新整理後接著做；關掉分頁就沒了）。讀寫失敗就只留在記憶體。 */
function loadReviewed(key: string): Set<string> {
  try {
    const raw = window.sessionStorage.getItem(key);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? (parsed as readonly unknown[]).filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveReviewed(key: string, ids: ReadonlySet<string>): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    // 寫不進去就算了：mock 資料本來就只是示範。
  }
}

/** 晚上勾選升級的語塊（T-040b）存在這個分頁的 sessionStorage，重新載入（例如假時鐘換到隔天）後仍在；讀寫失敗就只留在記憶體。 */
const UPGRADED_KEY = 'ec-mock-upgraded';

function loadUpgraded(): UpgradeChunk[] {
  try {
    const raw = window.sessionStorage.getItem(UPGRADED_KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as readonly unknown[]).flatMap((v) => {
      const chunk = UpgradeChunkSchema.safeParse(v);
      return chunk.success ? [chunk.data] : [];
    });
  } catch {
    return [];
  }
}

function saveUpgraded(chunks: readonly UpgradeChunk[]): void {
  try {
    window.sessionStorage.setItem(UPGRADED_KEY, JSON.stringify(chunks));
  } catch {
    // 寫不進去就算了：mock 資料本來就只是示範。
  }
}

const upgradedCardId = (n: number) => CardIdSchema.parse(`00000000-0000-4000-8000-${String(0x2000 + n).padStart(12, '0')}`);

function upgradedCardOf(chunk: UpgradeChunk, n: number): Card {
  return {
    id: upgradedCardId(n),
    chunk: chunk.chunk,
    meaningZh: chunk.meaning_zh,
    exampleEn: chunk.example_en,
    synonyms: [],
    sourceSentence: null,
    sourceType: 'evening',
    schedule: { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null },
    priorityNew: true,
    ttsPath: null,
    generatedBy: null,
    createdAt: new Date().toISOString(),
    masteredAt: null,
  };
}

/** 把先前勾選的語塊排在新卡的最前面（`priority_new` 優先）；沒有勾選或計畫還沒好就原樣回傳。 */
function withUpgradedCards(
  f: { readonly plan: DailyPlan; readonly cards: readonly Card[] },
  saved: readonly UpgradeChunk[],
  today: PlanDate,
): { readonly plan: DailyPlan; readonly cards: readonly Card[] } {
  const { plan } = f;
  if (saved.length === 0 || plan.status !== 'ready') return f;
  const added = saved.map(upgradedCardOf);
  const items = added.map((card) =>
    buildNoonItem({ cardId: card.id, chunk: card.chunk, state: 'collected', exampleEn: card.exampleEn, meaningZh: card.meaningZh }, undefined, today),
  );
  const found = f.cards.findIndex((card) => card.schedule.state === 'collected');
  const at = found < 0 ? f.cards.length : found;
  return {
    plan: {
      ...plan,
      cardIds: [...plan.cardIds.slice(0, at), ...added.map((card) => card.id), ...plan.cardIds.slice(at)],
      noonItems: [...plan.noonItems.slice(0, at), ...items, ...plan.noonItems.slice(at)],
    },
    cards: [...f.cards.slice(0, at), ...added, ...f.cards.slice(at)],
  };
}

type EveningSubmitScenario =
  | 'upload-fail'
  | 'upload-fail-once'
  | 'failed'
  | 'needs-retry'
  | 'rejected'
  | 'rate-limited'
  | 'not-configured'
  | 'paid-not-allowed';
const EVENING_SUBMIT_SCENARIOS: readonly EveningSubmitScenario[] = [
  'upload-fail',
  'upload-fail-once',
  'failed',
  'needs-retry',
  'rejected',
  'rate-limited',
  'not-configured',
  'paid-not-allowed',
];
/** 假的 `rate_limited` 要等幾秒才能重送（`?evsubmit=rate-limited`）。 */
const MOCK_RATE_LIMIT_SEC = 5;

/** 送出失敗的場景 → 伺服器留下的 `failed` 列的錯誤；沒有對應的場景回 `null`。 */
function eveningSubmitFailure(scenario: EveningSubmitScenario | null): AppError | null {
  switch (scenario) {
    case 'failed':
    case 'needs-retry':
      return { kind: 'quota_exhausted', provider: 'groq', capability: 'stt', message: 'mock: quota exhausted', retryAfterSec: null };
    case 'rate-limited':
      return { kind: 'rate_limited', provider: 'groq', capability: 'stt', message: 'mock: rate limited', retryAfterSec: MOCK_RATE_LIMIT_SEC };
    case 'not-configured':
      return { kind: 'not_configured', provider: 'groq', capability: 'stt', message: 'mock: not configured' };
    case 'paid-not-allowed':
      return { kind: 'paid_not_allowed', provider: 'gemini-paid', capability: 'llm', message: 'mock: no consent', reason: 'no_consent' };
    case 'upload-fail':
    case 'upload-fail-once':
    case 'rejected':
    case null:
      return null;
    default: {
      const unreachable: never = scenario;
      return unreachable;
    }
  }
}
const eveningSubmitOf = (raw: string | null): EveningSubmitScenario | null => EVENING_SUBMIT_SCENARIOS.find((s) => s === raw) ?? null;
const eveningFirstOf = (raw: string | null): 'diagnosed' | 'failed' | null => (raw === 'diagnosed' || raw === 'failed' ? raw : null);

/** 假診斷：字序號對 `MOCK_EVENING_TRANSCRIPT` 用空白切出的 9 個字；第 0 個字沒被 Senior 版蓋到，最後一句沒有來源。 */
function mockDiagnosis(llmModel: Settings['llm']['model']): DiagnoseResponse {
  return {
    answerId: MOCK_EVENING_ANSWER_ID,
    transcript: MOCK_EVENING_TRANSCRIPT,
    words: MOCK_EVENING_TRANSCRIPT.split(' '),
    diagnosis: {
      marks: [
        { type: 'filler', span: { start: 0, end: 1 }, suggestion: null },
        { type: 'grammar', span: { start: 3, end: 4 }, suggestion: 'work → have been working' },
        { type: 'plain', span: { start: 7, end: 8 }, suggestion: 'every → each' },
      ],
      senior: [
        { text: 'I usually spend my evenings practicing English.', source: { start: 1, end: 9 } },
        { text: 'It keeps my speaking sharp.', source: null },
      ],
      upgrade_chunks: [
        { chunk: 'spend my evenings', meaning_zh: '把晚上時間花在', example_en: 'I spend my evenings reading.', senior_index: 0 },
        { chunk: 'keep my speaking sharp', meaning_zh: '讓口說維持敏銳', example_en: 'Daily practice keeps my speaking sharp.', senior_index: 1 },
        { chunk: 'practice every day', meaning_zh: '每天練習', example_en: 'I practice every day.', senior_index: 0 },
      ],
      stats: { pause_count: 3, filler_count: 2, wpm: 96 },
    },
    meta: { llmModel },
  };
}

/** 資料在記憶體、不發任何網路請求。`error` 讓登入與存設定失敗、`empty` 是 0 張、`prep-pending` 是素材準備中，其他已知名稱同 default。 */
export function createMockApi(search: string): ApiRuntime {
  const { scenario, unknown } = parseScenario(search);
  let settings = SettingsSchema.parse({});
  let slotStart = SlotStartSchema.parse({});
  const snapshot = (): SettingsResponse => ({ settings, slotStart, paidUsageThisMonthNtd: MOCK_PAID_USAGE_NTD });
  const todayResult = toTaipeiPlanDate(new Date());
  const today = todayResult.ok ? todayResult.value : PlanDateSchema.parse('2026-11-29');
  const variant = noonVariantOf(search);
  const size = noonSizeOf(scenario, variant);
  const simplified = variant === 'simplified' || variant === 'simplified-short';
  const base = noonFixture(size, today, simplified ? 'llm_batch_failed' : null);
  const upgraded = loadUpgraded();
  const fixture = withUpgradedCards(
    {
      ...base,
      plan: base.plan.status === 'ready' ? withMorningContent(base.plan, scenario === 'fallback-article') : base.plan,
    },
    upgraded,
    today,
  );
  /** 本次執行的打卡：`?checkins=` 給的初始列，加上這次送出的（只在記憶體，重新整理就沒了）。 */
  const checkins: CheckinRecord[] = [...parseCheckinsParam(search, today, new Date().toISOString())];
  const statsFailed = new URLSearchParams(search).get('stats') === 'failed';
  const STATS_FAILED: AppError = { kind: 'db_failed', message: 'mock: stats read failed' };
  const listFailed = variant === 'list-failed' || variant === 'list-pending';
  let listFrozen = false; // list-failed：第一次「重試」之後名單就凍結了
  const planFailed: DailyPlan = noonFailure(today);
  const cards = new Map<string, Card>(fixture.cards.map((card) => [card.id, card]));
  const reviewKey = `ec-mock-reviewed:${today}:${String(size)}`;
  const reviewed = loadReviewed(reviewKey);
  const generateVariant = generateVariantOf(search);
  const resumeVariant = resumeVariantOf(search);
  let resume: ResumeView | null = resumeVariant === 'has' || resumeVariant === 'delete-fail' ? mockResumeView(new Date()) : null;
  const resumeFailures = new Set<string>(resumeVariant === null ? [] : [resumeVariant]);
  const shadowAttempts = new Map<number, number>();
  const params = new URLSearchParams(search);
  const eveningSubmit = eveningSubmitOf(params.get('evsubmit'));
  const eveningFirst = eveningFirstOf(params.get('evfirst'));
  const hintCount = Math.min(4, Math.max(0, Number.parseInt(params.get('evhints') ?? '3', 10) || 0));
  const weekEmpty = params.get('evweek') === 'none';
  let eveningAnswered = false;
  // 送出失敗後「伺服器留下的 failed 列」（T-043b）：重送成功就清掉。
  let eveningFailed: { readonly error: AppError; readonly failedAtMs: number } | null = null;
  // `?evsubmit=upload-fail-once`：第一次上傳失敗，之後成功。
  let uploadFailsOnce = eveningSubmit === 'upload-fail-once';
  // `?evupgrade=fail`：第一次「加入明天的新卡」失敗（db_failed），之後成功。
  let upgradeFailsOnce = params.get('evupgrade') === 'fail';
  // 勾選的升級語塊索引：`?evpicked=0,2`（或 `none`）給初始值；之後以最近一次 `upgradeEvening` 為準（T-042a）。沒按過 upgrade 是 `[]`。
  let pickedIndexes: readonly number[] = (params.get('evpicked') ?? '')
    .split(',')
    .map((s) => Number.parseInt(s, 10))
    .filter((n) => Number.isInteger(n) && n >= 0);
  // `?evchunks=fail`：第一次 `/chunks` 失敗（db_failed），之後成功。
  let chunksFailsOnce = params.get('evchunks') === 'fail';
  // 結果頁（T-042b）：`?evhits=full,partial,none` 指定每個目標的命中程度（照勾選順序，不足補 full）；
  // `?evmastered=N` Mastered 張數；`?evpromote=N` 這次 N 張 Reviewing 卡 full 並升到 Mastered；
  // `?m2seen=15,60` 已出現過的里程碑；`?m2save=fail` 存 `m2_seen` 失敗。
  const hitLevels = (params.get('evhits') ?? '')
    .split(',')
    .flatMap((s): ChunkHitEntry['level'][] => (s === 'full' || s === 'partial' || s === 'none' ? [s] : []));
  const masteredCount = Number.parseInt(params.get('evmastered') ?? '', 10);
  const promoteCount = Math.min(hintCount, Math.max(0, Number.parseInt(params.get('evpromote') ?? '0', 10) || 0));
  const m2SaveFails = params.get('m2save') === 'fail';
  const seenM2 = (params.get('m2seen') ?? '').split(',').flatMap((s) => (s === '15' ? [15 as const] : s === '60' ? [60 as const] : []));
  if (seenM2.length > 0) settings = { ...settings, ui: { ...settings.ui, m2_seen: seenM2 } };
  let chunksComputed = false;
  const noScriptHits = (): readonly ChunkHitEntry[] => {
    const chunks = mockDiagnosis(settings.llm.model).diagnosis.upgrade_chunks;
    const targets = [
      ...pickedIndexes.flatMap((i) => chunks[i]?.chunk ?? []),
      ...[...cards.values()].slice(0, promoteCount).map((c) => c.chunk),
    ];
    return targets.map((target, i) => {
      const level = hitLevels[i] ?? 'full';
      return { target, level, matchedText: level === 'none' ? null : target };
    });
  };
  const client: ApiClient = {
    getSettings: () => Promise.resolve(ok(snapshot())),
    saveSettings: (raw) => {
      if (scenario === 'error') return Promise.resolve(err({ kind: 'internal', message: 'mock scenario "error": save failed' }));
      const patch = SettingsPatchSchema.safeParse(raw);
      if (!patch.success) return Promise.resolve(err(issuesOf(patch.error)));
      if (m2SaveFails && patch.data.ui !== undefined) return Promise.resolve(err({ kind: 'db_failed', message: 'mock: m2_seen save failed' }));
      let next = mergeMockPatch(settings, patch.data);
      if (patch.data.paid !== undefined) {
        next = patch.data.paid.consent
          ? { ...next, paid_consent_at: new Date().toISOString(), monthly_paid_cap_ntd: patch.data.paid.monthly_cap_ntd ?? null }
          : { ...next, paid_consent_at: null, monthly_paid_cap_ntd: null };
      }
      const valid = SettingsSchema.safeParse(next);
      if (!valid.success) return Promise.resolve(err(issuesOf(valid.error)));
      settings = valid.data;
      slotStart = patch.data.slot_start ?? slotStart;
      return Promise.resolve(ok(snapshot()));
    },
    planToday: () => {
      if (scenario === 'prep-pending') return Promise.resolve(ok<DailyPlan>({ status: 'pending', planDate: today }));
      return Promise.resolve(ok<DailyPlan>(listFailed && !listFrozen ? planFailed : fixture.plan));
    },
    noonToday: (retry) => {
      if (variant === 'list-pending') return Promise.resolve(ok<NoonToday>({ status: 'pending', planDate: today }));
      if (variant === 'list-failed' && !listFrozen) {
        if (!retry) return Promise.resolve(ok<NoonToday>(noonFailure(today)));
        listFrozen = true;
      }
      return Promise.resolve(ok(noonReadyOf(fixture.plan)));
    },
    listCards: (ids) => Promise.resolve(ok(ids.flatMap((id) => cards.get(id) ?? []))),
    listReviewedCardIds: () => Promise.resolve(ok(fixture.cards.map((card) => card.id).filter((id) => reviewed.has(id)))),
    getSrsSettings: () => Promise.resolve(ok(SrsSettingsSchema.parse({}))),
    review: (req) => {
      const card = cards.get(req.cardId);
      if (card === undefined) return Promise.resolve(err({ kind: 'not_found', entity: 'card', message: 'mock card not found' }));
      if (reviewed.has(req.cardId)) return Promise.resolve(err({ kind: 'conflict', entity: 'card', message: 'mock card already reviewed today' }));
      const outcome = applyReview(card.schedule, req.rating, today, SrsSettingsSchema.parse({}));
      if (!outcome.ok) return Promise.resolve(err(outcome.error));
      const next: Card = { ...card, schedule: outcome.value.schedule };
      cards.set(req.cardId, next);
      reviewed.add(req.cardId);
      saveReviewed(reviewKey, reviewed);
      return Promise.resolve(ok(next));
    },
    checkin: (event) => {
      const parsed = CheckinEventSchema.safeParse(event);
      if (!parsed.success) return Promise.resolve(err(issuesOf(parsed.error)));
      const known = checkins.some((r) => r.planDate === parsed.data.planDate && r.slot === parsed.data.slot && r.step === parsed.data.step && r.status === parsed.data.status);
      if (!known) checkins.push(recordOf(parsed.data, new Date().toISOString()));
      return Promise.resolve(ok(null));
    },
    listCheckins: (planDate) => Promise.resolve(ok(checkins.filter((r) => r.planDate === planDate))),
    // 首頁統計與紀錄頁（T-044a）：假歷史只有今天以前；今天的打卡仍只看 `?checkins=`（加上這次送出的）。
    listCheckinsBetween: (from, to) =>
      statsFailed
        ? Promise.resolve(err(STATS_FAILED))
        : Promise.resolve(ok([...mockHistoryBetween(today, from, to), ...checkins.filter((r) => r.planDate >= from && r.planDate <= to)])),
    countCardsByState: () => Promise.resolve(statsFailed ? err(STATS_FAILED) : ok(Number.isInteger(masteredCount) && masteredCount >= 0 ? { ...MOCK_CARD_COUNTS, mastered: masteredCount } : MOCK_CARD_COUNTS)),
    // 成長曲線與練習紀錄（T-045）：固定的假資料，不發網路請求；`?stats=failed` 同樣讓讀取失敗。
    listWeeklyMetrics: () => Promise.resolve(statsFailed ? err(STATS_FAILED) : ok(mockWeeklyMetrics(today))),
    listPracticeLog: (from, to) => Promise.resolve(statsFailed ? err(STATS_FAILED) : ok(mockPracticeLog(today, from, to))),
    getEveningAnswer: (id) => {
      const detail = mockEveningAnswer(today, id);
      return Promise.resolve(detail === null ? err({ kind: 'not_found', entity: 'answer', message: 'mock answer not found' }) : ok(detail));
    },
    audioSignedUrl: () => Promise.resolve(ok(MOCK_TTS_URL)),
    // 練習紀錄的假資料往回 `MOCK_LOG_DAYS` 天，最早的打卡日取兩者較早的那一天。
    firstCheckinDate: () => {
      const logStart = addDays(today, -MOCK_LOG_DAYS);
      const earliest = [mockFirstCheckinDate(today), logStart.ok ? logStart.value : null].flatMap((d) => d ?? []).sort()[0];
      return Promise.resolve(ok<PlanDate | null>(earliest ?? null));
    },
    noonCardCounts: (from, to) => Promise.resolve(ok(mockNoonCounts(today, from, to))),
    // 建卡、反白查詢、補齊（T-027a）：只在記憶體、不發網路；重複用 domain 的 `chunkKey` 判斷（只給 mock 與測試用）。
    createCard: (req) => {
      const body = CreateCardRequestSchema.safeParse(req);
      if (!body.success) return Promise.resolve(err(issuesOf(body.error)));
      const key = chunkKey(body.data.chunk);
      const existing = [...cards.values()].find((c) => chunkKey(c.chunk) === key);
      if (existing !== undefined) return Promise.resolve(ok({ card: existing, alreadyCollected: true }));
      const id = CardIdSchema.parse(`00000000-0000-4000-8000-${String(0x1000 + cards.size).padStart(12, '0')}`);
      const card: Card = {
        id,
        chunk: body.data.chunk,
        meaningZh: body.data.meaningZh ?? null,
        exampleEn: body.data.exampleEn ?? null,
        synonyms: [...(body.data.synonyms ?? [])],
        sourceSentence: body.data.sourceSentence ?? null,
        sourceType: body.data.sourceType,
        schedule: { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null },
        priorityNew: false,
        ttsPath: null,
        generatedBy: null,
        createdAt: new Date().toISOString(),
        masteredAt: null,
      };
      cards.set(id, card);
      return Promise.resolve(ok({ card, alreadyCollected: false }));
    },
    lookupSelection: (req) => {
      const body = CardLookupRequestSchema.safeParse(req);
      if (!body.success) return Promise.resolve(err(issuesOf(body.error)));
      return Promise.resolve(
        ok({ meaningZh: '（預覽）假的中文意思', meta: { llmModel: settings.llm.model, provider: settings.llm.provider } }),
      );
    },
    enrichCard: (id) => {
      const card = cards.get(id);
      if (card === undefined) return Promise.resolve(err({ kind: 'not_found', entity: 'card', message: 'mock card not found' }));
      const next: Card = {
        ...card,
        exampleEn: card.exampleEn ?? `Mock example: ${card.chunk} in a sentence for the preview.`,
        meaningZh: card.meaningZh ?? '（預覽）假的中文意思',
        synonyms: card.synonyms.length === 0 ? ['mock synonym one', 'mock synonym two'] : card.synonyms,
        generatedBy: card.generatedBy ?? settings.llm.model,
      };
      cards.set(id, next);
      return Promise.resolve(ok(next));
    },
    // 手動生卡（T-034）：假串流，只在記憶體；`?gen=partial|fail|slow` 見 fixtures/generate.ts。
    generateCard: (input, signal) => mockGenerateEvents(input, generateVariant, settings.llm.model, signal),
    listRecentManualCards: (limit) =>
      Promise.resolve(ok([...cards.values()].filter((c) => c.sourceType === 'manual').reverse().slice(0, limit))),
    markArticleRead: () => Promise.resolve(ok(null)),
    getArticlePublishedAt: () =>
      Promise.resolve(ok(scenario === 'fallback-article' ? MOCK_FALLBACK_PUBLISHED_AT : new Date().toISOString())),
    getSession: () => Promise.resolve(demoSession()),
    signInWithPassword: () =>
      Promise.resolve(
        scenario === 'error' ? err({ kind: 'unauthenticated', message: 'mock scenario "error": invalid credentials' }) : demoSession(),
      ),
    signOut: () => Promise.resolve(ok(undefined)),
    // 不發網路請求：一律回同一個極短的靜音檔（apps/web/public/mock/tts.wav）。
    tts: () =>
      Promise.resolve(
        ok({
          audioUrl: MOCK_TTS_URL,
          path: StoragePathSchema.parse(`${DEMO_USER_ID}/${'0'.repeat(64)}.wav`),
          durationMs: MOCK_TTS_DURATION_MS,
          cached: true,
          meta: { ttsProvider: 'gemini' as const, voice: DEFAULT_TTS_VOICE },
        }),
      ),
    ttsSignedUrl: () => Promise.resolve(ok(MOCK_TTS_URL)),
    // 履歷（T-036）：資料只在記憶體；`?resume=` 決定初始狀態與哪一步第一次會失敗（見 fixtures/resume.ts）。
    getResume: () => Promise.resolve(ok(resume)),
    uploadResumeFile: () => {
      if (resumeFailures.has('storage-fail')) {
        resumeFailures.delete('storage-fail');
        return Promise.resolve(err({ kind: 'storage_failed', op: 'upload', message: 'mock: resume upload failed' }));
      }
      return Promise.resolve(ok(StoragePathSchema.parse(`${DEMO_USER_ID}/resume/${'0'.repeat(8)}-0000-4000-8000-000000000000.pdf`)));
    },
    removeResumeFile: () => Promise.resolve(ok(null)),
    createResume: (req) => {
      if (resumeFailures.has('fail')) {
        resumeFailures.delete('fail');
        return Promise.resolve(
          err({ kind: 'timeout', provider: 'gemini', capability: 'llm', message: 'mock: question generation timed out' }),
        );
      }
      const body = ResumeUploadSchema.safeParse(req);
      if (!body.success) return Promise.resolve(err(issuesOf(body.error)));
      const questions = mockResumeQuestions();
      resume = {
        fileName: body.data.originalFilename,
        piiRemoved: body.data.piiRemoved,
        uploadedAt: new Date().toISOString(),
        questions,
      };
      return Promise.resolve(ok({ questions, meta: { llmModel: settings.llm.model, provider: settings.llm.provider } }));
    },
    deleteResume: () => {
      if (resumeFailures.has('delete-fail')) {
        resumeFailures.delete('delete-fail');
        return Promise.resolve(err({ kind: 'db_failed', message: 'mock: resume delete failed' }));
      }
      resume = null;
      return Promise.resolve(ok(null));
    },
    // 晚上錄音（T-037b、T-039）：不發網路請求；`?evsubmit=upload-fail|failed|needs-retry|rejected` 讓送出走對應的失敗，預設回固定的 answerId 與逐字稿。
    uploadEveningAudio: () => {
      if (uploadFailsOnce) {
        uploadFailsOnce = false;
        return Promise.resolve(err({ kind: 'storage_failed', op: 'upload', message: 'mock: upload failed' }));
      }
      return Promise.resolve(eveningSubmit === 'upload-fail' ? err({ kind: 'storage_failed', op: 'upload', message: 'mock: upload failed' }) : ok(null));
    },
    submitEveningAnswer: (req) => {
      const failure = eveningSubmitFailure(eveningSubmit);
      if (failure !== null) {
        // 伺服器留下 failed 列；同一個錄音再送一次會收到 409（帶 answerId）。
        const known = eveningFailed !== null;
        eveningFailed = eveningFailed ?? { error: failure, failedAtMs: Date.now() };
        return Promise.resolve(
          eveningSubmit === 'needs-retry' || known
            ? err({ kind: 'conflict', entity: 'answer', message: 'mock: answer exists', answerId: MOCK_EVENING_ANSWER_ID })
            : err(failure),
        );
      }
      switch (eveningSubmit) {
        case 'rejected':
          return Promise.resolve(err({ kind: 'validation', message: 'mock: audio rejected', issues: [{ path: 'audio', message: 'too short' }] }));
        case 'failed':
        case 'needs-retry':
        case 'rate-limited':
        case 'not-configured':
        case 'paid-not-allowed':
        case 'upload-fail':
        case 'upload-fail-once':
        case null:
          if (req.kind === 'no_script') {
            return Promise.resolve(ok({ answerId: MOCK_EVENING_NO_SCRIPT_ANSWER_ID, transcript: MOCK_EVENING_TRANSCRIPT }));
          }
          eveningAnswered = true;
          return Promise.resolve(ok({ answerId: MOCK_EVENING_ANSWER_ID, transcript: MOCK_EVENING_TRANSCRIPT }));
        default: {
          const unreachable: never = eveningSubmit;
          return unreachable;
        }
      }
    },
    diagnoseEveningAnswer: (answerId) =>
      Promise.resolve(
        answerId === MOCK_EVENING_ANSWER_ID
          ? ok(mockDiagnosis(settings.llm.model))
          : err({ kind: 'not_found', entity: 'answer', message: 'mock answer not found' }),
      ),
    // 升級語塊（T-040b）：索引對應假診斷的 `upgrade_chunks`；已收藏的回 `alreadyCollected: true`；新建的存進 sessionStorage，隔天的中午名單會排在新卡最前面。
    upgradeEvening: (req) => {
      const body = EveningUpgradeRequestSchema.safeParse(req);
      if (!body.success) return Promise.resolve(err(issuesOf(body.error)));
      if (body.data.answerId !== MOCK_EVENING_ANSWER_ID) return Promise.resolve(err({ kind: 'not_found', entity: 'answer', message: 'mock answer not found' }));
      if (upgradeFailsOnce) {
        upgradeFailsOnce = false;
        return Promise.resolve(err({ kind: 'db_failed', message: 'mock: upgrade failed' }));
      }
      const chunks = mockDiagnosis(settings.llm.model).diagnosis.upgrade_chunks;
      const picked = [...new Set(body.data.chunkIndexes)].sort((a, b) => a - b);
      if (picked.some((i) => i < 0 || i >= chunks.length)) {
        return Promise.resolve(err({ kind: 'validation', message: 'invalid request', issues: [{ path: 'chunkIndexes', message: 'index out of range' }] }));
      }
      pickedIndexes = picked;
      const items = picked.flatMap((index) => {
        const chunk = chunks[index];
        if (chunk === undefined) return [];
        const existing = [...cards.values()].find((c) => chunkKey(c.chunk) === chunkKey(chunk.chunk));
        if (existing !== undefined) return [{ index, card: existing, alreadyCollected: true }];
        const card = upgradedCardOf(chunk, upgraded.length);
        upgraded.push(chunk);
        cards.set(card.id, card);
        return [{ index, card, alreadyCollected: false }];
      });
      saveUpgraded(upgraded);
      return Promise.resolve(ok({ answerId: body.data.answerId, items }));
    },
    // 提示 chunk 的來源：取假卡片的前 N 張當「今天評過的」（`?evhints=0～4`，預設 3）。
    listEveningHintSources: () => {
      const picks = [...cards.values()].slice(0, hintCount);
      // `?evpromote=N`：算過命中之後，前 N 張是「評的時候 Reviewing、現在 Mastered」（T-042b）。
      const promoted = (i: number): boolean => chunksComputed && i < promoteCount;
      return Promise.resolve(
        ok({
          reviewedToday: picks.map((card, i) => ({
            cardId: card.id,
            chunk: card.chunk,
            state: i < promoteCount ? ('reviewing' as const) : card.schedule.state,
            intervalStep: card.schedule.intervalStep,
            reviewedAtMs: i,
          })),
          reviewingFallback: [],
          states: new Map(picks.map((card, i) => [card.id, promoted(i) ? ('mastered' as const) : card.schedule.state])),
        }),
      );
    },
    // 當天首答：`?evfirst=diagnosed|failed` 先放一筆；沒有參數時，這次送出過才有。
    findEveningFirstAnswer: () => {
      const status = eveningFirst ?? (eveningFailed !== null ? 'failed' : eveningAnswered ? 'transcribed' : null);
      const failure =
        status !== 'failed'
          ? null
          : eveningFailed === null
            ? { step: 'stt' }
            : { step: 'stt', error: toApiErrorBody(eveningFailed.error).error, failed_at: new Date(eveningFailed.failedAtMs).toISOString(), attempt: 1 };
      return Promise.resolve(ok(status === null ? null : { id: MOCK_EVENING_ANSWER_ID, status, failure }));
    },
    // 重送（T-043b）：只有假首答的 failed 列可以重送；`rate_limited` 要等到 `retryAfterSec` 過了，之前回 429（剩餘秒數）。
    retryAnswer: (answerId) => {
      if (answerId !== MOCK_EVENING_ANSWER_ID) return Promise.resolve(err({ kind: 'not_found', entity: 'answer', message: 'mock answer not found' }));
      if (eveningFailed === null) return Promise.resolve(err({ kind: 'conflict', entity: 'answer', message: 'mock: answer is not failed' }));
      const { error, failedAtMs } = eveningFailed;
      if (error.kind === 'rate_limited' && error.retryAfterSec !== null) {
        const dueMs = failedAtMs + error.retryAfterSec * 1000;
        if (Date.now() < dueMs) return Promise.resolve(err({ ...error, retryAfterSec: Math.ceil((dueMs - Date.now()) / 1000) }));
      }
      eveningFailed = null;
      eveningAnswered = true;
      return Promise.resolve(ok({ step: 'stt' as const, result: { answerId: MOCK_EVENING_ANSWER_ID, transcript: MOCK_EVENING_TRANSCRIPT } }));
    },
    // 跟讀改寫版的來源（T-042a）：只有假首答讀得到；`?evfirst=failed` 時不是已診斷，回 `null`。
    readEveningRetellSource: (answerId) => {
      if (answerId !== MOCK_EVENING_ANSWER_ID || eveningFirst === 'failed') return Promise.resolve(ok(null));
      const { diagnosis } = mockDiagnosis(settings.llm.model);
      return Promise.resolve(
        ok({
          questionId: MOCK_EVENING_QUESTION_ID,
          senior: diagnosis.senior.map((s) => s.text),
          upgradeChunks: diagnosis.upgrade_chunks,
          selectedUpgradeIndexes: pickedIndexes.filter((i) => i < diagnosis.upgrade_chunks.length),
        }),
      );
    },
    // chunk 命中（T-042a）：只認無稿重答的 answerId；勾選的語塊全部算 full。
    chunksEveningAnswer: (answerId) => {
      if (answerId !== MOCK_EVENING_NO_SCRIPT_ANSWER_ID) return Promise.resolve(err({ kind: 'not_found', entity: 'answer', message: 'mock answer not found' }));
      if (chunksFailsOnce) {
        chunksFailsOnce = false;
        return Promise.resolve(err({ kind: 'db_failed', message: 'mock: chunks failed' }));
      }
      chunksComputed = true;
      const hits = noScriptHits();
      const full = hits.filter((h) => h.level === 'full').length;
      return Promise.resolve(ok({ answerId, kind: 'no_script' as const, hits: [...hits], score: full, targetCount: hits.length, fullHitCount: full }));
    },
    // 無稿重答那一列已存的命中（T-042b）：還沒呼叫過 `chunksEveningAnswer` 時 `hits` 是 `null`。
    readEveningChunkResult: (answerId) => {
      if (answerId !== MOCK_EVENING_NO_SCRIPT_ANSWER_ID) return Promise.resolve(ok(null));
      const hits = chunksComputed ? noScriptHits() : null;
      return Promise.resolve(
        ok({
          hits: hits === null ? null : [...hits],
          targetCount: hits === null ? null : hits.length,
          fullHitCount: hits === null ? null : hits.filter((h) => h.level === 'full').length,
          sttProvider: settings.stt.provider,
        }),
      );
    },
    // 上週平均：`?evweek=none` 沒有資料。
    lastWeekEveningAverages: () =>
      Promise.resolve(ok(weekEmpty ? { pauseCount: null, fillerCount: null, wpm: null } : { pauseCount: 5.5, fillerCount: 7.2, wpm: 92.4 })),
    // 跟讀（T-031a）：同一句第 1 次未達標（0.6）、第 2 次起達標；不發網路請求。
    submitShadowAttempt: (req) => {
      const meta = ShadowAttemptMetaSchema.safeParse({ planDate: req.planDate, itemIndex: req.itemIndex });
      if (!meta.success) return Promise.resolve(err(issuesOf(meta.error)));
      const item = fixture.plan.status === 'ready' ? fixture.plan.shadowItems[meta.data.itemIndex] : undefined;
      if (item === undefined) return Promise.resolve(err({ kind: 'not_found', entity: 'card', message: 'mock shadow item not found' }));
      const attempt = (shadowAttempts.get(meta.data.itemIndex) ?? 0) + 1;
      shadowAttempts.set(meta.data.itemIndex, attempt);
      const first = attempt === 1;
      const recognizedText = first
        ? item.text.split(/\s+/).filter((_, i) => i % 5 !== 1 && i % 5 !== 3).join(' ')
        : item.text;
      return Promise.resolve(
        ok<ShadowResult>({
          recognizedText,
          accuracy: first ? 0.6 : 1,
          speedRatio: 1,
          pronScore: first ? 70 : 90,
          passed: !first,
          scoring: 'azure',
          meta: { sttProvider: 'azure-speech', pronProvider: 'azure-speech' },
        }),
      );
    },
  };
  return { client, preview: { marker: MOCK_MARKER, unknownScenario: unknown } };
}
