import { LLM_MODEL_IDS, VOICE_IDS, VoiceIdSchema, type LlmModelId, type Settings, type SettingsPatch, type SttModelId, type VoiceId } from '@english-coach/contracts';
import { useId, useState } from 'react';
import { MODEL_LABELS, PROVIDER_LABELS, VOICE_LABELS } from '../../ui/provider-labels';
import styles from './SettingsPage.module.css';
import { describeError, useSavedFlag, type SaveSettings } from './shared';

type Option = { readonly value: string; readonly label: string; readonly paid?: boolean };

const LLM_PROVIDERS = ['gemini', 'gemini-paid'] as const;
const PRONUNCIATION_PROVIDERS = ['azure-speech', 'azure-speech-paid'] as const;
const TTS_PROVIDERS = ['azure-speech', 'azure-speech-paid', 'gemini', 'gemini-paid'] as const;
/** 語音轉文字的選項（供應商＋模型一起選；§5.3 MVP 沒有付費 STT）。 */
const STT_CHOICES = [
  { provider: 'groq', model: 'whisper-large-v3-turbo' },
  { provider: 'gemini', model: 'gemini-3.5-transcribe' },
  { provider: 'azure-speech', model: 'azure-stt-short' },
] as const satisfies readonly { readonly provider: 'groq' | 'gemini' | 'azure-speech'; readonly model: SttModelId }[];

const NEEDS_CONSENT = '先在下方「付費」開啟同意並設定每月上限';

const llmModelLabel = (id: LlmModelId): string => (id === 'gemini-3.8-flash' ? `${MODEL_LABELS[id]}（免費層每天約 20 次）` : MODEL_LABELS[id]);

const voicePrefix = (provider: string): 'azure:' | 'gemini:' => (provider.startsWith('azure-speech') ? 'azure:' : 'gemini:');

/** 換供應商時，目前聲音不屬於新供應商就改成這個（ARCH §5.9.4、ADR-024；不是清單第一個）。 */
const DEFAULT_VOICE_BY_PREFIX: Readonly<Record<'azure:' | 'gemini:', VoiceId>> = {
  'azure:': 'azure:en-US-AvaNeural',
  'gemini:': 'gemini:Kore',
};

const voicesOf =(provider: string): readonly VoiceId[] => VOICE_IDS.filter((v) => v.startsWith(voicePrefix(provider)));

/** 一組選項：選了就送出；失敗時值仍來自伺服器的設定（等於退回原選項），並在下方顯示原因（AC-T20-9）。 */
function SelectGroup(props: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly Option[];
  readonly consent: boolean;
  readonly toPatch: (value: string) => SettingsPatch | null;
  readonly save: SaveSettings;
}) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flag = useSavedFlag();
  const hasPaid = props.options.some((o) => o.paid === true);
  const pick = async (value: string) => {
    const patch = props.toPatch(value);
    if (patch === null) return;
    setError(null);
    setBusy(true);
    const r = await props.save(patch);
    setBusy(false);
    if (r.ok) flag.flash();
    else setError(describeError(r.error));
  };
  const note = hasPaid && !props.consent ? `${id}-note` : null;
  const errId = `${id}-err`;
  return (
    <div className={styles['field']}>
      <label htmlFor={id} className={styles['label']}>
        {props.label}
      </label>
      <select
        id={id}
        className={styles['input']}
        value={props.value}
        disabled={busy}
        aria-describedby={[note, error === null ? null : errId].filter((x) => x !== null).join(' ') || undefined}
        onChange={(e) => {
          void pick(e.target.value);
        }}
      >
        {props.options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.paid === true && !props.consent}>
            {o.label}
          </option>
        ))}
      </select>
      {note === null ? null : (
        <p id={note} className={styles['hint']}>
          {NEEDS_CONSENT}
        </p>
      )}
      {flag.saved ? <p className={styles['saved']}>✓ 已儲存</p> : null}
      {error === null ? null : (
        <p id={errId} role="alert" className={styles['fieldError']}>
          {error}
        </p>
      )}
    </div>
  );
}

function ToggleGroup(props: { readonly label: string; readonly checked: boolean; readonly toPatch: (checked: boolean) => SettingsPatch; readonly save: SaveSettings }) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const flag = useSavedFlag();
  return (
    <div className={styles['field']}>
      <label htmlFor={id} className={styles['toggle']}>
        <input
          id={id}
          type="checkbox"
          className={styles['check']}
          checked={props.checked}
          onChange={(e) => {
            const checked = e.target.checked;
            setError(null);
            void props.save(props.toPatch(checked)).then((r) => {
              if (r.ok) flag.flash();
              else setError(describeError(r.error));
            });
          }}
        />
        <span>{props.label}</span>
      </label>
      {flag.saved ? <p className={styles['saved']}>✓ 已儲存</p> : null}
      {error === null ? null : (
        <p role="alert" className={styles['fieldError']}>
          {error}
        </p>
      )}
    </div>
  );
}

/** 模型與供應商（AC-24）：「付費」標籤跟著供應商；沒同意付費時付費選項停用（AC-25）。 */
export function ProviderSection({ settings, save }: { readonly settings: Settings; readonly save: SaveSettings }) {
  const consent = settings.paid_consent_at !== null;
  const headingId = useId();
  const sttValue = `${settings.stt.provider}|${settings.stt.model}`;
  const sttOptions: Option[] = STT_CHOICES.map((c) => ({
    value: `${c.provider}|${c.model}`,
    label: `${PROVIDER_LABELS[c.provider]}・${MODEL_LABELS[c.model]}`,
  }));
  const providerOptions = (ids: readonly (keyof typeof PROVIDER_LABELS)[]): Option[] =>
    ids.map((p) => ({ value: p, label: PROVIDER_LABELS[p], paid: p.endsWith('-paid') }));

  return (
    <section id="providers" className={styles['card']} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles['cardTitle']}>
        模型與供應商
      </h2>
      <p className={styles['hint']}>選了就生效，下一次請求就用新的選項。</p>

      <SelectGroup
        label="AI 模型"
        value={settings.llm.model}
        consent={consent}
        options={LLM_MODEL_IDS.map((m) => ({ value: m, label: llmModelLabel(m) }))}
        toPatch={(v) => {
          const model = LLM_MODEL_IDS.find((m) => m === v);
          return model === undefined ? null : { llm: { model } };
        }}
        save={save}
      />
      <SelectGroup
        label="晚上診斷用的模型"
        value={settings.llm.diagnose_model ?? ''}
        consent={consent}
        options={[{ value: '', label: '和上面相同' }, ...LLM_MODEL_IDS.map((m) => ({ value: m, label: llmModelLabel(m) }))]}
        toPatch={(v) => {
          if (v === '') return { llm: { diagnose_model: null } };
          const model = LLM_MODEL_IDS.find((m) => m === v);
          return model === undefined ? null : { llm: { diagnose_model: model } };
        }}
        save={save}
      />
      <SelectGroup
        label="AI 供應商"
        value={settings.llm.provider}
        consent={consent}
        options={providerOptions(LLM_PROVIDERS)}
        toPatch={(v) => {
          const provider = LLM_PROVIDERS.find((p) => p === v);
          return provider === undefined ? null : { llm: { provider } };
        }}
        save={save}
      />
      <SelectGroup
        label="語音轉文字"
        value={sttValue}
        consent={consent}
        options={sttOptions}
        toPatch={(v) => {
          const choice = STT_CHOICES.find((c) => `${c.provider}|${c.model}` === v);
          return choice === undefined ? null : { stt: { provider: choice.provider, model: choice.model } };
        }}
        save={save}
      />
      <ToggleGroup
        label="評發音分數"
        checked={settings.pronunciation.scoring}
        toPatch={(scoring) => ({ pronunciation: { scoring } })}
        save={save}
      />
      <SelectGroup
        label="發音評分的供應商"
        value={settings.pronunciation.provider}
        consent={consent}
        options={providerOptions(PRONUNCIATION_PROVIDERS)}
        toPatch={(v) => {
          const provider = PRONUNCIATION_PROVIDERS.find((p) => p === v);
          return provider === undefined ? null : { pronunciation: { provider } };
        }}
        save={save}
      />
      <SelectGroup
        label="朗讀"
        value={settings.tts.provider}
        consent={consent}
        options={providerOptions(TTS_PROVIDERS)}
        toPatch={(v) => {
          const provider = TTS_PROVIDERS.find((p) => p === v);
          if (provider === undefined) return null;
          // 換供應商時聲音也要換成同一家的（伺服器會檢查前綴，§4.15.1）。
          const keep = voicesOf(provider).find((x) => x === settings.tts.voice);
          const voice = keep ?? DEFAULT_VOICE_BY_PREFIX[voicePrefix(provider)];
          return { tts: { provider, voice } };
        }}
        save={save}
      />
      <SelectGroup
        label="聲音"
        value={settings.tts.voice}
        consent={consent}
        options={voicesOf(settings.tts.provider).map((v) => ({ value: v, label: VOICE_LABELS[v] }))}
        toPatch={(v) => {
          const voice = VoiceIdSchema.safeParse(v);
          return voice.success ? { tts: { voice: voice.data } } : null;
        }}
        save={save}
      />
      <ToggleGroup
        label="打字停下就先開始產生"
        checked={settings.cards.prefetch}
        toPatch={(prefetch) => ({ cards: { prefetch } })}
        save={save}
      />
      <ToggleGroup
        label="語音播完後自動開始跟唸"
        checked={settings.ui.shadow_auto_listen}
        toPatch={(shadow_auto_listen) => ({ ui: { shadow_auto_listen } })}
        save={save}
      />
    </section>
  );
}
