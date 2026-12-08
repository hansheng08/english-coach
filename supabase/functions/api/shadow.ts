import {
  httpStatusOf,
  normalizeTtsText,
  parseWav16kMono,
  SettingsSchema,
  ShadowAttemptMetaSchema,
  ShadowResultSchema,
  SHADOW_AUDIO_MAX_BYTES,
  SHADOW_AUDIO_MAX_DURATION_MS,
  SHADOW_AUDIO_MIN_DURATION_MS,
  StoragePathSchema,
  stripBreaks,
  toApiErrorBody,
  type AppError,
  type PronunciationResult,
  type ProviderError,
  type ShadowAttemptMeta,
  type ValidationIssue,
  type Wav16kMono,
} from '@english-coach/contracts';
import { scoreShadowAttempt, toTaipeiPlanDate } from '@english-coach/domain';
import type { AuthContext } from '../_shared/db/auth.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import type { ShadowStore } from '../_shared/db/shadow-store.ts';
import type { TtsStore } from '../_shared/db/tts-store.ts';
import type { UserDb } from '../_shared/db/user-db.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { ttsObjectPath } from '../_shared/tts/cache.ts';
import { ensureTtsAudio } from '../_shared/tts/ensure.ts';

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type ShadowRouteDeps = {
  readonly now: () => Date;
  readonly userDb: (ctx: AuthContext) => UserDb;
  readonly ttsStore: (ctx: AuthContext) => TtsStore;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  readonly shadowStore: (ctx: AuthContext) => ShadowStore;
  readonly providers: Registry;
  /** 單行 log，不含辨識文字、原句、路徑與錯誤訊息（§4.19）。 */
  readonly log: (line: string) => void;
};
type ShadowRoute = (req: Request, ctx: AuthContext, deps: ShadowRouteDeps) => Promise<Response>;

/** 發音評估逾時（端點目標 ≤ 5 s，§5.1）。 */
export const ASSESS_TIMEOUT_MS = 8000;
/** 「不評分」模式的 STT 逾時（§6 第 6 點）。 */
export const SHADOW_STT_TIMEOUT_MS = 25_000;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;
const UNSPECIFIED_MIME = 'application/octet-stream';
const ACCEPTED_MIME =new Set(['audio/wav', 'audio/wave', 'audio/x-wav']);

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

function invalidRequest(issues: readonly ValidationIssue[]): Response {
  return failure({ kind: 'validation', message: 'invalid request', issues: [...issues] });
}

type Parsed<T> = { readonly value: T; readonly issues: readonly [] } | { readonly value: null; readonly issues: readonly ValidationIssue[] };

/** 同名欄位：恰好一個才取；缺或重複回 issue（path 是欄位名）。 */
function single(form: FormData, name: 'audio' | 'meta'): Parsed<FormDataEntryValue> {
  const all = form.getAll(name);
  const first = all[0];
  if (first === undefined) return { value: null, issues: [{ path: name, message: `${name} is required` }] };
  if (all.length > 1) return { value: null, issues: [{ path: name, message: `${name} must appear once` }] };
  return { value: first, issues: [] };
}

async function parseAudio(form: FormData): Promise<Parsed<Wav16kMono>> {
  const entry = single(form, 'audio');
  if (entry.value === null) return { value: null, issues: entry.issues };
  const file = entry.value;
  if (typeof file === 'string') return { value: null, issues: [{ path: 'audio', message: 'audio must be a file' }] };
  const mime = (file.type.split(';')[0] ?? '').trim().toLowerCase();
  // 沒給 MIME 也可以：multipart 序列化會把空的 type 寫成 application/octet-stream，視同沒給，由位元組判斷。
  if (mime !== '' && mime !== UNSPECIFIED_MIME && !ACCEPTED_MIME.has(mime)) {
    return { value: null, issues: [{ path: 'audio', message: 'audio must be a WAV file' }] };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > SHADOW_AUDIO_MAX_BYTES) return { value: null, issues: [{ path: 'audio', message: 'audio is too large' }] };
  const wav = parseWav16kMono(bytes, SHADOW_AUDIO_MAX_DURATION_MS, SHADOW_AUDIO_MIN_DURATION_MS);
  if (!wav.ok) return { value: null, issues: wav.error.issues.map((i) => ({ path: 'audio', message: i.message })) };
  return { value: wav.value, issues: [] };
}

function parseMeta(form: FormData): Parsed<ShadowAttemptMeta> {
  const entry = single(form, 'meta');
  if (entry.value === null) return { value: null, issues: entry.issues };
  const raw = entry.value;
  if (typeof raw !== 'string') return { value: null, issues: [{ path: 'meta', message: 'meta must be a JSON string' }] };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { value: null, issues: [{ path: 'meta', message: 'meta must be valid JSON' }] };
  }
  const parsed = ShadowAttemptMetaSchema.safeParse(json);
  if (parsed.success) return { value: parsed.data, issues: [] };
  const issues = parsed.error.issues.flatMap((i): ValidationIssue[] =>
    i.code === 'unrecognized_keys'
      ? i.keys.map((key) => ({ path: `meta.${key}`, message: 'unrecognized key' }))
      : [{ path: ['meta', ...i.path.map(String)].join('.'), message: i.message }],
  );
  return { value: null, issues };
}

const providerCall = (
  deps: Pick<ShadowRouteDeps, 'log'>,
  userDb: UserDb,
  record: ProviderCallRecord,
): Promise<void> =>
  userDb.insertProviderCall(record).then((r) => {
    if (!r.ok) deps.log(`shadow recordCall kind=${r.error.kind}`);
  });

type Scored = {
  readonly recognizedText: string;
  readonly words: PronunciationResult['words'];
  readonly pronScore: number | null;
  readonly sttProvider: PronunciationResult['provider'];
  readonly pronProvider: PronunciationResult['provider'] | null;
  readonly scoring: 'azure' | 'off';
};

/**
 * POST /shadow/attempts（ARCHITECTURE §4.18、§4.18.1）：multipart（`audio`＋`meta`）→ 驗證與正規化 → 讀計畫 → 設定 →
 * 參考時長（TTS 快取）→ 發音評估或 STT → 評分 → 上傳正規化 WAV → 寫 `shadow_attempt`。
 * 供應商失敗不上傳、不寫列、不換供應商（AC-25、ADR-003）。
 */
export const postShadowAttempt: ShadowRoute = async (req, ctx, deps) => {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return invalidRequest([{ path: 'body', message: 'body must be multipart/form-data' }]);
  }

  const audio = await parseAudio(form);
  const meta = parseMeta(form);
  const issues: ValidationIssue[] = [...audio.issues, ...meta.issues];
  if (meta.value !== null) {
    const today = toTaipeiPlanDate(deps.now());
    if (!today.ok) return failure({ kind: 'internal', message: 'cannot compute the plan date' });
    if (meta.value.planDate !== today.value) issues.push({ path: 'meta.planDate', message: 'planDate must be today (Asia/Taipei)' });
  }
  if (issues.length > 0 || audio.value === null || meta.value === null) return invalidRequest(issues);
  const wav = audio.value;
  const { planDate, itemIndex } = meta.value;

  const shadow = deps.shadowStore(ctx);
  const item = await shadow.readShadowItem(planDate, itemIndex);
  if (!item.ok) return failure(item.error);
  if (item.value === null) return failure({ kind: 'plan_not_ready', message: 'shadow item is not ready' });
  const referenceText = stripBreaks(item.value.text);

  const settingsStore = deps.settingsStore(ctx);
  const read = await settingsStore.read();
  if (!read.ok) return failure(read.error);
  const parsedSettings = SettingsSchema.safeParse(read.value.settings);
  if (!parsedSettings.success) return failure({ kind: 'internal', message: 'stored settings are invalid' });
  const settings = parsedSettings.data;

  // 參考時長來自 TTS 快取物件；不存在或損壞就重新合成（§4.18.1 順序 3）。
  const ttsStore = deps.ttsStore(ctx);
  const path = await ttsObjectPath(ctx.userId, settings.tts.voice, normalizeTtsText(item.value.text));
  const reference = await ensureTtsAudio(
    { now: deps.now, store: ttsStore, settingsStore, providers: deps.providers, settings, log: deps.log },
    { path, text: normalizeTtsText(item.value.text), voice: settings.tts.voice },
  );
  if (!reference.ok) return failure(reference.error);

  const userDb = deps.userDb(ctx);
  const startedAt = deps.now().getTime();
  const used = await settingsStore.paidUsageThisMonthNtd(new Date(startedAt));
  if (!used.ok) return failure(used.error);

  let scored: Scored;
  if (settings.pronunciation.scoring) {
    const provider = deps.providers.resolve('pronunciation', settings, used.value);
    if (!provider.ok) return failure(provider.error);
    const assessed = await provider.value.assess(wav, referenceText, { timeoutMs: ASSESS_TIMEOUT_MS });
    await providerCall(deps, userDb, {
      capability: 'pronunciation',
      provider: provider.value.id,
      model: null,
      tier: provider.value.tier,
      errorKind: assessed.ok ? null : assessed.error.kind,
      latencyMs: deps.now().getTime() - startedAt,
    });
    if (!assessed.ok) return failure(assessed.error);
    scored = {
      recognizedText: assessed.value.recognizedText,
      words: assessed.value.words,
      pronScore: assessed.value.score0to100,
      sttProvider: provider.value.id,
      pronProvider: provider.value.id,
      scoring: 'azure',
    };
  } else {
    const provider = deps.providers.resolve('stt', settings, used.value);
    if (!provider.ok) return failure(provider.error);
    const transcript = await provider.value.transcribe(
      { format: 'wav-pcm16-16k-mono', wav },
      { language: 'en', wordTimestamps: true, timeoutMs: SHADOW_STT_TIMEOUT_MS },
    );
    await providerCall(deps, userDb, {
      capability: 'stt',
      provider: provider.value.id,
      model: transcript.ok ? transcript.value.model : null,
      tier: provider.value.tier,
      errorKind: transcript.ok ? null : transcript.error.kind,
      latencyMs: deps.now().getTime() - startedAt,
    });
    if (!transcript.ok) return failure(transcript.error);
    const t = transcript.value;
    const noTiming: ProviderError = {
      kind: 'invalid_response',
      provider: provider.value.id,
      capability: 'stt',
      message: 'transcript has no word timings',
    };
    if (t.timing !== 'words') return failure(noTiming);
    if (t.text.trim() !== '' && t.words.length === 0) return failure(noTiming);
    scored = {
      recognizedText: t.text,
      words: t.words,
      pronScore: null,
      sttProvider: provider.value.id,
      pronProvider: null,
      scoring: 'off',
    };
  }

  const score = scoreShadowAttempt(referenceText, reference.value.durationMs, scored);
  if (!score.ok) return failure({ kind: 'internal', message: 'cannot score the attempt' });

  const audioPath = StoragePathSchema.safeParse(`${ctx.userId.toLowerCase()}/shadow/${planDate}/${String(itemIndex)}-${crypto.randomUUID()}.wav`);
  if (!audioPath.success) return failure({ kind: 'internal', message: 'audio path is invalid' });

  const uploaded = await shadow.uploadAudio(audioPath.data, wav.bytes);
  if (!uploaded.ok) return failure(uploaded.error);

  const inserted = await shadow.insertAttempt({
    planDate,
    itemIndex,
    audioPath: audioPath.data,
    recognizedText: scored.recognizedText,
    accuracy: score.value.accuracy,
    speedRatio: score.value.speedRatio,
    pronScore: scored.pronScore,
    sttProvider: scored.sttProvider,
    pronProvider: scored.pronProvider,
    passed: score.value.unlocked,
  });
  if (!inserted.ok) {
    deps.log('shadow insert kind=db_failed');
    return failure({ kind: 'db_failed', message: 'insert shadow_attempt failed' });
  }

  const body = ShadowResultSchema.safeParse({
    recognizedText: scored.recognizedText,
    accuracy: score.value.accuracy,
    speedRatio: score.value.speedRatio,
    pronScore: scored.pronScore,
    passed: score.value.unlocked,
    scoring: scored.scoring,
    meta: { sttProvider: scored.sttProvider, pronProvider: scored.pronProvider },
  });
  if (!body.success) return failure({ kind: 'internal', message: 'shadow response failed its own schema' });
  return new Response(JSON.stringify(body.data), { status: 200, headers: JSON_HEADERS });
};
