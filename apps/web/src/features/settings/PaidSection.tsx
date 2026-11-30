import {
  MONTHLY_PAID_CAP_NTD_MAX,
  MONTHLY_PAID_CAP_NTD_PREFILL,
  MonthlyPaidCapNtdSchema,
  PROVIDER_TIERS,
  SettingsSchema,
  type Settings,
  type SettingsPatch,
  type SettingsResponse,
} from '@english-coach/contracts';
import { useId, useState } from 'react';
import styles from './SettingsPage.module.css';
import { describeError, useSavedFlag, type SaveSettings } from './shared';

/** 撤回同意時，已選付費的組退回預設免費選項（預設值從 schema 算，不寫死；ARCHITECTURE §4.15.1）。 */
function freePatch(settings: Settings): SettingsPatch {
  const d = SettingsSchema.parse({});
  const patch: { -readonly [K in keyof SettingsPatch]: SettingsPatch[K] } = {};
  if (PROVIDER_TIERS[settings.llm.provider] === 'paid') patch.llm = { provider: d.llm.provider };
  if (PROVIDER_TIERS[settings.stt.provider] === 'paid') patch.stt = { provider: d.stt.provider, model: d.stt.model };
  if (PROVIDER_TIERS[settings.pronunciation.provider] === 'paid') patch.pronunciation = { provider: d.pronunciation.provider };
  if (PROVIDER_TIERS[settings.tts.provider] === 'paid') patch.tts = { provider: d.tts.provider, voice: d.tts.voice };
  return patch;
}

/** 付費（AC-25、ADR-003、ADR-019）：預設關；同意時上限必填（0～1000，含 0），打開時預填 300，要按「儲存」才寫入。 */
export function PaidSection({ data, save }: { readonly data: SettingsResponse; readonly save: SaveSettings }) {
  const consent = data.settings.paid_consent_at !== null;
  const cap = data.settings.monthly_paid_cap_ntd;
  const [enabled, setEnabled] = useState(consent);
  const [capText, setCapText] = useState(cap === null ? '' : String(cap));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flag = useSavedFlag();
  const base = useId();
  const capId = `${base}-cap`;

  // 伺服器的值變了才換掉本地狀態。
  const serverKey = `${String(consent)}|${String(cap)}`;
  const [seenKey, setSeenKey] = useState(serverKey);
  if (seenKey !== serverKey) {
    setSeenKey(serverKey);
    setEnabled(consent);
    setCapText(cap === null ? '' : String(cap));
  }

  const toggle = async (next: boolean) => {
    setError(null);
    if (next) {
      setEnabled(true);
      if (capText === '') setCapText(String(MONTHLY_PAID_CAP_NTD_PREFILL));
      return;
    }
    setEnabled(false);
    if (!consent) return;
    setBusy(true);
    const r = await save({ ...freePatch(data.settings), paid: { consent: false } });
    setBusy(false);
    if (r.ok) flag.flash();
    else {
      setEnabled(true);
      setError(describeError(r.error));
    }
  };

  const submit = async () => {
    const value = MonthlyPaidCapNtdSchema.safeParse(capText.trim() === '' ? Number.NaN : Number(capText));
    if (!value.success) {
      setError(`每月上限要填 0～${String(MONTHLY_PAID_CAP_NTD_MAX)} 的整數。`);
      return;
    }
    setError(null);
    setBusy(true);
    const r = await save({ paid: { consent: true, monthly_cap_ntd: value.data } });
    setBusy(false);
    if (r.ok) flag.flash();
    else setError(describeError(r.error));
  };

  return (
    <section id="paid" className={styles['card']} aria-labelledby={`${base}-h`}>
      <h2 id={`${base}-h`} className={styles['cardTitle']}>
        付費
      </h2>
      <label className={styles['toggle']}>
        <input
          type="checkbox"
          className={styles['check']}
          checked={enabled}
          disabled={busy}
          onChange={(e) => {
            void toggle(e.target.checked);
          }}
        />
        <span>允許使用付費供應商</span>
      </label>
      <p className={styles['hint']}>關閉時只會用免費方案；免費額度用完也不會自動改用付費。</p>
      <div className={styles['field']}>
        <label htmlFor={capId} className={styles['label']}>
          每月上限（NT$）
        </label>
        <input
          id={capId}
          className={error === null ? styles['input'] : `${styles['input'] ?? ''} ${styles['inputBad'] ?? ''}`}
          type="number"
          inputMode="numeric"
          min={0}
          max={MONTHLY_PAID_CAP_NTD_MAX}
          value={capText}
          disabled={!enabled}
          aria-invalid={error === null || !enabled ? undefined : 'true'}
          aria-describedby={error === null ? undefined : `${capId}-err`}
          onChange={(e) => {
            setCapText(e.target.value);
          }}
        />
        {enabled && cap === 0 ? <p className={styles['hint']}>上限為 0 時，付費供應商這個月都無法使用。</p> : null}
        {error === null ? null : (
          <p id={`${capId}-err`} role="alert" className={styles['fieldError']}>
            {error}
          </p>
        )}
      </div>
      {enabled ? (
        <div className={styles['actions']}>
          <button
            type="button"
            className={styles['primary']}
            disabled={busy}
            aria-busy={busy ? 'true' : undefined}
            onClick={() => {
              void submit();
            }}
          >
            {busy ? '儲存中…' : '儲存'}
          </button>
          {flag.saved ? <span className={styles['saved']}>✓ 已儲存</span> : null}
        </div>
      ) : flag.saved ? (
        <p className={styles['saved']}>✓ 已儲存</p>
      ) : null}
      <p className={styles['usage']}>
        <span>本月付費用量：</span>
        <span>{`NT$${String(data.paidUsageThisMonthNtd)}（估算，實際費用以供應商帳單為準）`}</span>
      </p>
    </section>
  );
}
