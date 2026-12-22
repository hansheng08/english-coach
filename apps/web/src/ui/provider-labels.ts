// 供應商、模型、朗讀語音的顯示名稱（ARCHITECTURE §5.9.4）。Record 窮舉：新增 ID 沒寫名稱就編譯失敗。
import type { LlmModelId, ProviderId, SttModelId, VoiceId } from '@english-coach/contracts';

export const PROVIDER_LABELS: Readonly<Record<ProviderId, string>> = {
  gemini: 'Gemini',
  'gemini-paid': 'Gemini（付費）',
  groq: 'Groq',
  'azure-speech': 'Azure 語音',
  'azure-speech-paid': 'Azure 語音（付費）',
  webspeech: '瀏覽器內建語音',
};

export const MODEL_LABELS: Readonly<Record<LlmModelId | SttModelId, string>> = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash-Lite',
  'whisper-large-v3-turbo': 'Whisper Large v3 Turbo',
  'gemini-3.5-transcribe': 'Gemini 3.5 Transcribe',
  'azure-stt-short': 'Azure 短語音辨識',
};

/** 朗讀語音：「{短名}（{女聲或男聲}）」（PRD v1.6 AC-24、Q-43）。 */
export const VOICE_LABELS: Readonly<Record<VoiceId, string>> = {
  'azure:en-US-AvaNeural': 'Ava（女聲）',
  'azure:en-US-AndrewNeural': 'Andrew（男聲）',
  // v1.33（ADR-024）：Gemini 官方 30 個內建語音；性別依 2026-12-22 GET /v1beta/voices 的 gender（§5.9.4）。
  'gemini:Zephyr': 'Zephyr（女聲）',
  'gemini:Puck': 'Puck（男聲）',
  'gemini:Charon': 'Charon（男聲）',
  'gemini:Kore': 'Kore（女聲）',
  'gemini:Fenrir': 'Fenrir（男聲）',
  'gemini:Leda': 'Leda（女聲）',
  'gemini:Orus': 'Orus（男聲）',
  'gemini:Aoede': 'Aoede（女聲）',
  'gemini:Callirrhoe': 'Callirrhoe（女聲）',
  'gemini:Autonoe': 'Autonoe（女聲）',
  'gemini:Enceladus': 'Enceladus（男聲）',
  'gemini:Iapetus': 'Iapetus（男聲）',
  'gemini:Umbriel': 'Umbriel（男聲）',
  'gemini:Algieba': 'Algieba（男聲）',
  'gemini:Despina': 'Despina（女聲）',
  'gemini:Erinome': 'Erinome（女聲）',
  'gemini:Algenib': 'Algenib（男聲）',
  'gemini:Rasalgethi': 'Rasalgethi（男聲）',
  'gemini:Laomedeia': 'Laomedeia（女聲）',
  'gemini:Achernar': 'Achernar（女聲）',
  'gemini:Alnilam': 'Alnilam（男聲）',
  'gemini:Schedar': 'Schedar（男聲）',
  'gemini:Gacrux': 'Gacrux（女聲）',
  'gemini:Pulcherrima': 'Pulcherrima（中性）',
  'gemini:Achird': 'Achird（男聲）',
  'gemini:Zubenelgenubi': 'Zubenelgenubi（男聲）',
  'gemini:Vindemiatrix': 'Vindemiatrix（女聲）',
  'gemini:Sadachbia': 'Sadachbia（男聲）',
  'gemini:Sadaltager': 'Sadaltager（男聲）',
  'gemini:Sulafat': 'Sulafat（女聲）',
};
