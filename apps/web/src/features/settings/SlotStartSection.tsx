import { SLOTS, type Slot, type SlotStart } from '@english-coach/contracts';
import { useId, useRef, useState } from 'react';
import styles from './SettingsPage.module.css';
import { describeError, useSavedFlag, type SaveSettings } from './shared';
import {
  defaultSlotForm,
  HOUR_OPTIONS,
  issuesToErrors,
  MINUTE_OPTIONS,
  serverSlotErrors,
  SLOT_LABELS,
  slotFormIssues,
  withHour,
  withMinute,
  type SlotErrors,
} from './slot-form';

const MORNING_HINT = '早上時段從 00:00 起算';
const RULES = ['中午至少比早上晚 30 分', '晚上至少比中午晚 20 分', '晚上最晚 23:25'] as const;
const NOTE =
  '儲存後首頁立即換成新時間，另一台裝置重新整理後同步；今天已記錄的「進入」不重新判定。各時段的步驟與分鐘數（早 30／午 20／晚 30）不能修改。';
const RESET_NOTE = '「還原預設」只會把欄位填回預設值，要按「儲存」才會生效。';

/** 時段開始時間（AC-26）：早、中、晚各一組「時」＋「分」原生下拉；「還原預設」只填回欄位（ARCHITECTURE §4.15.2、§4.15.3）。 */
export function SlotStartSection({ slotStart, save }: { readonly slotStart: SlotStart; readonly save: SaveSettings }) {
  const [form, setForm] = useState<SlotStart>(slotStart);
  const [errors, setErrors] = useState<SlotErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flag = useSavedFlag();
  const refs = useRef<Partial<Record<Slot, HTMLSelectElement | null>>>({});
  const base = useId();

  // 儲存成功後用回應取代本地欄位；伺服器的值沒變時不清掉還沒儲存的輸入。
  const key = JSON.stringify(slotStart);
  const [seenKey, setSeenKey] = useState(key);
  if (seenKey !== key) {
    setSeenKey(key);
    setForm(slotStart);
    setErrors({});
  }

  const invalid = SLOTS.filter((s) => errors[s] !== undefined);
  const focusFirst = (found: SlotErrors) => {
    const first = SLOTS.find((s) => found[s] !== undefined);
    if (first !== undefined) refs.current[first]?.focus();
  };

  const submit = async () => {
    const found = issuesToErrors(slotFormIssues(form));
    if (Object.keys(found).length > 0) {
      setErrors(found);
      focusFirst(found);
      return;
    }
    setErrors({});
    setFailure(null);
    setBusy(true);
    const r = await save({ slot_start: form });
    setBusy(false);
    if (r.ok) {
      flag.flash();
      return;
    }
    if (r.error.kind === 'validation') {
      const fromServer = serverSlotErrors(r.error.issues, form);
      if (Object.keys(fromServer).length > 0) {
        setErrors(fromServer);
        focusFirst(fromServer);
        return;
      }
    }
    setFailure(describeError(r.error));
  };

  return (
    <section id="slots" className={styles['card']} aria-labelledby={`${base}-h`}>
      <h2 id={`${base}-h`} className={styles['cardTitle']}>
        時段開始時間
      </h2>
      <div className={styles['slotGrid']}>
        {SLOTS.map((slot) => {
          const id = `${base}-${slot}`;
          const message = errors[slot];
          const bad = message !== undefined;
          const cls = bad ? `${styles['input'] ?? ''} ${styles['inputBad'] ?? ''}` : styles['input'];
          return (
            <div key={slot} className={styles['field']}>
              <span id={`${id}-l`} className={styles['label']}>
                {SLOT_LABELS[slot]}
              </span>
              <div role="group" aria-labelledby={`${id}-l`} className={styles['timeRow']}>
                <select
                  ref={(el) => {
                    refs.current[slot] = el;
                  }}
                  className={cls}
                  aria-label={`${SLOT_LABELS[slot]} 時`}
                  value={form[slot].slice(0, 2)}
                  aria-invalid={bad ? 'true' : undefined}
                  aria-describedby={bad ? `${id}-err` : undefined}
                  onChange={(e) => {
                    setForm(withHour(form, slot, e.target.value));
                  }}
                >
                  {HOUR_OPTIONS.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
                <span aria-hidden="true">:</span>
                <select
                  className={cls}
                  aria-label={`${SLOT_LABELS[slot]} 分`}
                  value={form[slot].slice(3, 5)}
                  aria-invalid={bad ? 'true' : undefined}
                  aria-describedby={bad ? `${id}-err` : undefined}
                  onChange={(e) => {
                    setForm(withMinute(form, slot, e.target.value));
                  }}
                >
                  {MINUTE_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              {slot === 'morning' ? <p className={styles['hint']}>{MORNING_HINT}</p> : null}
              {bad ? (
                <p id={`${id}-err`} className={styles['fieldError']}>
                  {message}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      <ul className={styles['rules']}>
        {RULES.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <div className={styles['actions']}>
        <button
          type="button"
          className={styles['primary']}
          disabled={busy}
          aria-label={busy ? undefined : '儲存時段開始時間'}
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
          aria-label="還原預設時段開始時間"
          onClick={() => {
            setForm(defaultSlotForm());
            setErrors({});
          }}
        >
          還原預設
        </button>
        {flag.saved ? <span className={styles['saved']}>✓ 已儲存</span> : null}
      </div>
      <p className={styles['hint']}>{RESET_NOTE}</p>
      <p className={styles['hint']}>{NOTE}</p>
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
