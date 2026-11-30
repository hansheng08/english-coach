import type { SrsSettings } from '@english-coach/contracts';
import { useId, useRef, useState } from 'react';
import styles from './SettingsPage.module.css';
import { describeError, useSavedFlag, type SaveSettings } from './shared';
import { defaultSrsForm, parseSrsForm, serverSrsErrors, SRS_FIELDS, SRS_LABELS, srsToForm, type SrsErrors, type SrsField, type SrsForm } from './srs-form';

/** 複習間隔（AC-09）：5 格；「還原預設」只填回欄位，按「儲存」才送整組（ARCHITECTURE §4.15.2）。 */
export function SrsSection({ srs, save }: { readonly srs: SrsSettings; readonly save: SaveSettings }) {
  const [form, setForm] = useState<SrsForm>(() => srsToForm(srs));
  const [errors, setErrors] = useState<SrsErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flag = useSavedFlag();
  const refs = useRef<Partial<Record<SrsField, HTMLInputElement | null>>>({});
  const base = useId();

  // 儲存成功後，用回應取代本地欄位（Q-37「立即生效」）。
  // 伺服器的值變了才換掉欄位；存別區的設定時（內容相同）不清掉還沒儲存的輸入。
  const srsKey = JSON.stringify(srs);
  const [seenKey, setSeenKey] = useState(srsKey);
  if (seenKey !== srsKey) {
    setSeenKey(srsKey);
    setForm(srsToForm(srs));
    setErrors({});
  }

  const invalid = SRS_FIELDS.filter((f) => errors[f] !== undefined);
  /** 焦點移到第一個錯的欄位（輸入框本來就在畫面上，不必等重繪）。 */
  const focusFirst = (found: SrsErrors) => {
    const first = SRS_FIELDS.find((f) => found[f] !== undefined);
    if (first !== undefined) refs.current[first]?.focus();
  };

  const submit = async () => {
    const parsed = parseSrsForm(form);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      focusFirst(parsed.errors);
      return;
    }
    setErrors({});
    setFailure(null);
    setBusy(true);
    const r = await save({ srs: parsed.value });
    setBusy(false);
    if (r.ok) {
      flag.flash();
      return;
    }
    if (r.error.kind === 'validation') {
      const fromServer = serverSrsErrors(r.error.issues, form);
      if (Object.keys(fromServer).length > 0) {
        setErrors(fromServer);
        focusFirst(fromServer);
        return;
      }
    }
    setFailure(describeError(r.error));
  };

  return (
    <section id="srs" className={styles['card']} aria-labelledby={`${base}-h`}>
      <h2 id={`${base}-h`} className={styles['cardTitle']}>
        複習間隔
      </h2>
      <p className={styles['hint']}>只影響之後的排程。每格 1～365 的整數；第 1～3 階要越來越長，第 3 階之後不小於第 3 階，忘記後不大於第 1 階。</p>
      <div className={styles['srsGrid']}>
        {SRS_FIELDS.map((field) => {
          const id = `${base}-${field}`;
          const message = errors[field];
          return (
            <div key={field} className={styles['field']}>
              <label htmlFor={id} className={styles['label']}>
                {SRS_LABELS[field]}（天）
              </label>
              <input
                id={id}
                ref={(el) => {
                  refs.current[field] = el;
                }}
                className={message === undefined ? styles['input'] : `${styles['input'] ?? ''} ${styles['inputBad'] ?? ''}`}
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                value={form[field]}
                aria-invalid={message === undefined ? undefined : 'true'}
                aria-describedby={message === undefined ? undefined : `${id}-err`}
                onChange={(e) => {
                  setForm({ ...form, [field]: e.target.value });
                }}
              />
              {message === undefined ? null : (
                <p id={`${id}-err`} className={styles['fieldError']}>
                  {message}
                </p>
              )}
            </div>
          );
        })}
      </div>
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
        <button
          type="button"
          className={styles['secondary']}
          onClick={() => {
            setForm(defaultSrsForm());
            setErrors({});
          }}
        >
          還原預設
        </button>
        {flag.saved ? <span className={styles['saved']}>✓ 已儲存</span> : null}
      </div>
      <p className={styles['hint']}>「還原預設」只會把欄位填回預設值，要按「儲存」才會生效。</p>
      {invalid.length > 0 ? (
        <p role="alert" className={styles['summary']}>
          有 {invalid.length} 個欄位不符合規則，改好才能儲存。
        </p>
      ) : null}
      {failure === null ? null : (
        <p role="alert" className={styles['summary']}>
          {failure}
        </p>
      )}
    </section>
  );
}
