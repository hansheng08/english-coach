// Gemini TTS adapter（ARCHITECTURE §5.4.7；ADR-024）：`gemini-3.8-flash-tts`，不送格式欄位，預設回 WAV。
// 不自動重試、不自動改用 Azure；金鑰只放 `x-goog-api-key`；逾時由 openCall 的 AbortController 負責。
import { err, ok, tryCatch, type ProviderError, type Result, type TtsProvider, type TtsResult } from '@english-coach/contracts';
import { z } from 'zod';
import { parseTtsWav } from '../../tts/wav.ts';
import { classifyGeminiError, plainError, redact } from './errors.ts';
import { openCall, type GeminiDeps } from './transport.ts';

export type GeminiTtsDeps = { readonly apiKey: string; readonly fetch: typeof fetch };

export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TTS_MODEL}:generateContent`;
const VOICE_PREFIX = 'gemini:';

// 回應 schema 寬鬆（不用 strict；Gemini 會多帶欄位）。
const ResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(z.object({ inlineData: z.object({ mimeType: z.string(), data: z.string() }).optional() })).optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

/** 呼叫層共用的錯誤是 `llm`；這個 adapter 的所有錯誤都改標成 `tts`。 */
const asTts = (e: ProviderError): ProviderError => ({ ...e, capability: 'tts' });

function decodeBase64(data: string): Uint8Array | null {
  const bytes = tryCatch(
    () => Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
    () => null,
  );
  return bytes.ok ? bytes.value : null;
}

export function createGeminiTtsProvider(deps: GeminiTtsDeps): TtsProvider {
  const transport: GeminiDeps = { id: 'gemini', apiKey: deps.apiKey, fetch: deps.fetch };
  const invalid = (message: string): ProviderError => asTts(plainError({ id: 'gemini', apiKey: deps.apiKey }, 'invalid_response', message));

  const run = async (text: string, voice: string, timeoutMs: number): Promise<Result<TtsResult, ProviderError>> => {
    const call = openCall(transport, timeoutMs);
    try {
      const body = JSON.stringify({
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { voice: voice.slice(VOICE_PREFIX.length) } },
        },
      });
      const sent = await call.send(ENDPOINT, body);
      if (!sent.ok) return err(asTts(sent.error));
      const res = sent.value;
      const raw = await call.wait(res.text());
      if (!raw.ok) return err(asTts(raw.error));
      if (!res.ok) {
        if (res.status === 404) {
          const message = redact(`model ${GEMINI_TTS_MODEL} not found (HTTP 404)`, deps.apiKey);
          return err(asTts(plainError({ id: 'gemini', apiKey: deps.apiKey }, 'not_configured', message)));
        }
        return err(asTts(classifyGeminiError({ status: res.status, body: raw.value, id: 'gemini', model: 'gemini-3.8-flash', apiKey: deps.apiKey })));
      }
      const json = tryCatch(
        (): unknown => JSON.parse(raw.value),
        () => null,
      );
      const parsed = json.ok ? ResponseSchema.safeParse(json.value) : null;
      if (parsed === null || !parsed.success) return err(invalid('response is not valid JSON'));
      const inline = (parsed.data.candidates?.[0]?.content?.parts ?? []).find((p) => p.inlineData !== undefined)?.inlineData;
      if (inline === undefined) return err(invalid('no inlineData in response'));
      if (!inline.mimeType.startsWith('audio/wav')) return err(invalid(`unexpected mimeType ${inline.mimeType}`));
      const audio = decodeBase64(inline.data);
      const info = audio === null ? null : parseTtsWav(audio);
      if (audio === null || info === null) return err(invalid('audio is not a valid WAV'));
      return ok({ audio, mime: 'audio/wav', durationMs: info.durationMs });
    } finally {
      call.finish();
    }
  };

  return {
    id: 'gemini',
    capability: 'tts',
    tier: 'free',
    displayName: 'Gemini',
    synthesize: (text, voice, opts) => {
      if (!voice.startsWith(VOICE_PREFIX)) {
        const message = `voice not supported by gemini: ${voice}`;
        return Promise.resolve(err(asTts(plainError({ id: 'gemini', apiKey: deps.apiKey }, 'not_configured', message))));
      }
      return run(text, voice, opts.timeoutMs);
    },
  };
}
