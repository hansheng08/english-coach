import { expectTypeOf } from 'vitest';
import type {
  AnswerId,
  AppError,
  AppErrorKind,
  Capability,
  CapabilitySchema,
  CardId,
  DailyPlan,
  Entity,
  HttpErrorStatus,
  LlmModelId,
  LlmProvider,
  NewsCategory,
  NoonFallbackReason,
  NoonFallbackReasonParsed,
  NoonToday,
  Ntd,
  PlanDate,
  PlanFailure,
  PlanMeta,
  PronunciationProvider,
  ProviderError,
  ProviderErrorKind,
  ProviderId,
  SttModelId,
  SttProvider,
  Tier,
  Transcript,
  TtsProvider,
  VoiceId,
} from './index.ts';

// ── 字面值聯集：完整成員 ──
expectTypeOf<Tier>().toEqualTypeOf<'free' | 'paid'>();
expectTypeOf<Capability>().toEqualTypeOf<'llm' | 'stt' | 'pronunciation' | 'tts'>();
expectTypeOf<ProviderErrorKind>().toEqualTypeOf<
  | 'quota_exhausted'
  | 'rate_limited'
  | 'unavailable'
  | 'timeout'
  | 'auth'
  | 'region_blocked'
  | 'invalid_response'
  | 'not_configured'
  | 'paid_not_allowed'
>();
expectTypeOf<ProviderId>().toEqualTypeOf<
  'gemini' | 'gemini-paid' | 'groq' | 'azure-speech' | 'azure-speech-paid' | 'webspeech'
>();
expectTypeOf<LlmModelId>().toEqualTypeOf<'gemini-3.5-flash-lite' | 'gemini-3.8-flash' | 'gemini-3.1-flash-lite'>();
expectTypeOf<SttModelId>().toEqualTypeOf<'whisper-large-v3-turbo' | 'gemini-3.5-transcribe' | 'azure-stt-short'>();
expectTypeOf<VoiceId>().toEqualTypeOf<
  | 'azure:en-US-AvaNeural' | 'azure:en-US-AndrewNeural'
  | 'gemini:Zephyr' | 'gemini:Puck' | 'gemini:Charon' | 'gemini:Kore' | 'gemini:Fenrir' | 'gemini:Leda'
  | 'gemini:Orus' | 'gemini:Aoede' | 'gemini:Callirrhoe' | 'gemini:Autonoe' | 'gemini:Enceladus'
  | 'gemini:Iapetus' | 'gemini:Umbriel' | 'gemini:Algieba' | 'gemini:Despina' | 'gemini:Erinome'
  | 'gemini:Algenib' | 'gemini:Rasalgethi' | 'gemini:Laomedeia' | 'gemini:Achernar' | 'gemini:Alnilam'
  | 'gemini:Schedar' | 'gemini:Gacrux' | 'gemini:Pulcherrima' | 'gemini:Achird' | 'gemini:Zubenelgenubi'
  | 'gemini:Vindemiatrix' | 'gemini:Sadachbia' | 'gemini:Sadaltager' | 'gemini:Sulafat'
>();
expectTypeOf<NewsCategory>().toEqualTypeOf<'ai' | 'software' | 'semiconductor'>();
expectTypeOf<AppErrorKind>().toEqualTypeOf<
  | 'quota_exhausted'
  | 'rate_limited'
  | 'unavailable'
  | 'timeout'
  | 'auth'
  | 'region_blocked'
  | 'invalid_response'
  | 'not_configured'
  | 'paid_not_allowed'
  | 'validation'
  | 'unauthenticated'
  | 'not_found'
  | 'conflict'
  | 'storage_failed'
  | 'db_failed'
  | 'news_unavailable'
  | 'plan_not_ready'
  | 'internal'
>();
expectTypeOf<HttpErrorStatus>().toEqualTypeOf<400 | 401 | 403 | 404 | 409 | 429 | 500 | 502 | 503 | 504>();
expectTypeOf<Entity>().toEqualTypeOf<'card' | 'answer' | 'question' | 'plan' | 'resume' | 'article' | 'audio'>();

// ── 互相對應 ──
expectTypeOf<AppErrorKind>().toEqualTypeOf<AppError['kind']>();
expectTypeOf<ProviderErrorKind>().toEqualTypeOf<ProviderError['kind']>();
// z.infer<typeof CapabilitySchema> 等於 schema 的 _output（adr008-02t：測試不得 import zod）
expectTypeOf<(typeof CapabilitySchema)['_output']>().toEqualTypeOf<Capability>();

// ── 品牌型別不能混用 ──
expectTypeOf<CardId>().not.toEqualTypeOf<AnswerId>();
expectTypeOf<CardId>().not.toEqualTypeOf<string>();
expectTypeOf<PlanDate>().not.toEqualTypeOf<string>();
expectTypeOf<Ntd>().not.toEqualTypeOf<number>();
declare const cardId: CardId;
declare const plainString: string;
declare const plainNumber: number;

// @ts-expect-error CardId 不能指定給 AnswerId
export const answerId: AnswerId = cardId;
// @ts-expect-error string 不能指定給 PlanDate
export const planDate: PlanDate = plainString;
// @ts-expect-error number 不能指定給 Ntd
export const ntd: Ntd = plainNumber;

// ── Transcript 要用 timing 縮小才能讀 words ──
declare const transcript: Transcript;
// @ts-expect-error 沒用 timing 縮小就讀 words
export type NoNarrowing = Transcript['words'];
if (transcript.timing === 'words') {
  expectTypeOf(transcript.words).not.toBeAny();
}

// ── 四種介面固定 capability ──
expectTypeOf<LlmProvider['capability']>().toEqualTypeOf<'llm'>();
expectTypeOf<SttProvider['capability']>().toEqualTypeOf<'stt'>();
expectTypeOf<PronunciationProvider['capability']>().toEqualTypeOf<'pronunciation'>();
expectTypeOf<TtsProvider['capability']>().toEqualTypeOf<'tts'>();

// ── (AC-T56-8) (TC-10) ready 的 DailyPlan：meta、fallbackReason 組裝時必填（可為 null） ──
type ReadyPlan = Extract<DailyPlan, { status: 'ready' }>;
declare const readyWithoutMeta: Omit<ReadyPlan, 'meta'>;
declare const readyWithoutFallback: Omit<ReadyPlan, 'fallbackReason'>;
declare const readyWithBoth: Omit<ReadyPlan, 'meta' | 'fallbackReason'>;
// @ts-expect-error 少 meta
export const missingMeta: ReadyPlan = readyWithoutMeta;
// @ts-expect-error 少 fallbackReason
export const missingFallback: ReadyPlan = readyWithoutFallback;
export const bothNull: ReadyPlan = { ...readyWithBoth, meta: null, fallbackReason: null };
expectTypeOf<ReadyPlan['meta']>().toEqualTypeOf<PlanMeta | null>();
expectTypeOf<ReadyPlan['fallbackReason']>().toEqualTypeOf<PlanFailure | null>();

// ── (AC-T61-5) (TC-8) ready 的 DailyPlan 與 NoonToday：noonFallbackReason 組裝時必填（值可為 null） ──
type ReadyNoon = Extract<NoonToday, { status: 'ready' }>;
declare const readyWithoutNoonReason: Omit<ReadyPlan, 'noonFallbackReason'>;
declare const noonReadyWithoutReason: Omit<ReadyNoon, 'noonFallbackReason'>;
// @ts-expect-error 少 noonFallbackReason
export const missingNoonReason: ReadyPlan = readyWithoutNoonReason;
// @ts-expect-error 少 noonFallbackReason
export const missingNoonTodayReason: ReadyNoon = noonReadyWithoutReason;
export const nullNoonReason: ReadyPlan = { ...readyWithoutNoonReason, noonFallbackReason: null };
export const nullNoonTodayReason: ReadyNoon = { ...noonReadyWithoutReason, noonFallbackReason: null };
expectTypeOf<ReadyPlan['noonFallbackReason']>().toEqualTypeOf<NoonFallbackReasonParsed>();
expectTypeOf<ReadyNoon['noonFallbackReason']>().toEqualTypeOf<NoonFallbackReasonParsed>();
expectTypeOf<NoonFallbackReasonParsed>().toEqualTypeOf<NoonFallbackReason | 'unknown' | null>();
