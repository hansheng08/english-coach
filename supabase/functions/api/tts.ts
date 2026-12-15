import {
  httpStatusOf,
  normalizeTtsText,
  toApiErrorBody,
  TtsRequestSchema,
  TtsResponseSchema,
  type AppError,
} from '@english-coach/contracts';
import type { AuthContext } from '../_shared/db/auth.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import type { TtsStore } from '../_shared/db/tts-store.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { loadProviderPick } from '../_shared/settings/provider-settings.ts';
import { ttsObjectPath } from '../_shared/tts/cache.ts';
import { ensureTtsAudio, TTS_TIMEOUT_MS } from '../_shared/tts/ensure.ts';

export { TTS_TIMEOUT_MS };

/** router.ts 的 `RouteDeps`／`Route` 的結構子集；不從 router 匯入，避免循環相依（adr008-10-no-circular）。 */
type TtsRouteDeps = {
  readonly now: () => Date;
  readonly ttsStore: (ctx: AuthContext) => TtsStore;
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  readonly providers: Registry;
  /** 記帳失敗只留一行 log（§4.19）。 */
  readonly log: (line: string) => void;
};
type TtsRoute = (req: Request, ctx: AuthContext, deps: TtsRouteDeps) => Promise<Response>;

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function failure(e: AppError): Response {
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers: JSON_HEADERS });
}

async function readJson(req: Request): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }> {
  try {
    return { ok: true, value: (await req.json()) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * POST /tts（ARCHITECTURE §4.19、§4.12.1）：語音只從設定讀；物件已在就直接發 signed URL，不在才呼叫供應商、上傳、再發。
 * 只有真的呼叫了 synthesize 才寫 provider_call（成功與失敗各一筆）。
 */
export const postTts: TtsRoute = async (req, ctx, deps) => {
  const body = await readJson(req);
  if (!body.ok) {
    return failure({ kind: 'validation', message: 'invalid request', issues: [{ path: 'body', message: 'body must be JSON' }] });
  }
  const parsed = TtsRequestSchema.safeParse(body.value);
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
  const text = normalizeTtsText(parsed.data.text);

  const store = deps.ttsStore(ctx);
  const voice = await store.readVoice();
  if (!voice.ok) return failure(voice.error);
  const path = await ttsObjectPath(ctx.userId, voice.value, text);

  const pick = await loadProviderPick(deps.settingsStore(ctx));
  if (!pick.ok) return failure(pick.error);

  // 快取命中（大小與長度都合理）直接用；不存在、0 位元組或長度算不出正數視為未命中，重新合成（§4.19、§4.18.1）。
  const ensured = await ensureTtsAudio(
    { now: deps.now, store, settingsStore: deps.settingsStore(ctx), providers: deps.providers, settings: pick.value, log: deps.log },
    { path, text, voice: voice.value },
  );
  if (!ensured.ok) return failure(ensured.error);
  const { cached, durationMs, ttsProvider, path: usedPath } = ensured.value;

  const signed = await store.signedUrl(usedPath);
  if (!signed.ok) return failure(signed.error);

  const response = TtsResponseSchema.safeParse({
    audioUrl: signed.value,
    path: usedPath,
    durationMs,
    cached,
    meta: { ttsProvider, voice: voice.value },
  });
  if (!response.success) return failure({ kind: 'internal', message: 'tts response failed its own schema' });
  return new Response(JSON.stringify(response.data), { status: 200, headers: JSON_HEADERS });
};
