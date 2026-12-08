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
  'gemini:Kore': 'Kore（女聲）',
  'gemini:Puck': 'Puck（男聲）',
};
