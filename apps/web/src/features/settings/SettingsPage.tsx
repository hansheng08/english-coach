import type { AppError, SettingsResponse } from '@english-coach/contracts';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useApi } from '../../api';
import { clearPlanCache } from '../../api/plan-cache';
import { clearTtsCache } from '../../api/tts-cache';
import { readThemePreference, setThemePreference } from '../../ui/theme';
import type { ThemePreference } from '../../ui/theme';
import { PaidSection } from './PaidSection';
import { ProviderSection } from './ProviderSection';
import styles from './SettingsPage.module.css';
import { ResumeRow } from './ResumeRow';
import { SlotStartSection } from './SlotStartSection';
import { SrsSection } from './SrsSection';
import type { SaveSettings } from './shared';

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: AppError }
  | { readonly kind: 'ready'; readonly data: SettingsResponse };

/** 目錄與內容區的順序（`settings.md` §1；新聞輪替不放，時段開始時間由 T-047 加在外觀之後）。 */
const SECTIONS = [
  { id: 'appearance', label: '外觀' },
  { id: 'slots', label: '時段開始時間' },
  { id: 'srs', label: '複習間隔' },
  { id: 'providers', label: '模型與供應商' },
  { id: 'paid', label: '付費' },
  { id: 'resume', label: '履歷' },
  { id: 'account', label: '帳號' },
] as const;

const THEMES: readonly { readonly value: ThemePreference; readonly label: string }[] = [
  { value: 'light', label: '淺色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟隨系統' },
];

function AppearanceSection() {
  const [pref, setPref] = useState<ThemePreference>(() => readThemePreference());
  return (
    <section id="appearance" className={styles['card']} aria-labelledby="settings-appearance-h">
      <h2 id="settings-appearance-h" className={styles['cardTitle']}>
        外觀
      </h2>
      <div role="radiogroup" aria-label="外觀" className={styles['seg']}>
        {THEMES.map((t) => (
          <label key={t.value} className={styles['segItem']}>
            <input
              type="radio"
              name="settings-theme"
              className={styles['segInput']}
              value={t.value}
              checked={pref === t.value}
              onChange={() => {
                setPref(t.value);
                setThemePreference(t.value);
              }}
            />
            <span className={styles['segFace']}>{t.label}</span>
          </label>
        ))}
      </div>
      <p className={styles['hint']}>只存在這台裝置。</p>
    </section>
  );
}

function AccountSection() {
  const { client } = useApi();
  const navigate = useNavigate();
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void client.getSession().then((r) => {
      if (!cancelled && r.ok && r.value !== null) setEmail(r.value.email);
    });
    return () => {
      cancelled = true;
    };
  }, [client]);
  return (
    <section id="account" className={styles['card']} aria-labelledby="settings-account-h">
      <h2 id="settings-account-h" className={styles['cardTitle']}>
        帳號
      </h2>
      <p className={styles['hint']}>{email === null ? '目前登入中' : `目前登入：${email}`}</p>
      <div className={styles['actions']}>
        <button
          type="button"
          className={styles['secondary']}
          onClick={() => {
            void client.signOut().then((r) => {
              if (r.ok) {
                clearPlanCache();
                clearTtsCache();
              }
              void navigate('/login');
            });
          }}
        >
          登出
        </button>
      </div>
    </section>
  );
}

/** 設定頁（S8；AC-09、AC-24、AC-25）：手機單欄卡片，電腦左側 sticky 目錄＋右側內容欄。 */
export function SettingsPage() {
  const { client } = useApi();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    void client.getSettings().then((r) => {
      if (!cancelled) setState(r.ok ? { kind: 'ready', data: r.value } : { kind: 'error', error: r.error });
    });
    return () => {
      cancelled = true;
    };
  }, [client]);

  // 存檔成功後用回應取代本地狀態（Q-37「立即生效」）。
  const save: SaveSettings = useCallback(
    async (patch) => {
      const r = await client.saveSettings(patch);
      if (r.ok) {
        if ('tts' in patch) clearTtsCache();
        setState({ kind: 'ready', data: r.value });
      }
      return r;
    },
    [client],
  );

  return (
    <main className={styles['page']}>
      <header className={styles['head']}>
        <Link to="/" className={styles['back']}>
          回首頁
        </Link>
        <h1 className={styles['title']}>設定</h1>
      </header>
      <div className={styles['layout']}>
        <nav aria-label="設定目錄" className={styles['toc']}>
          <ul className={styles['tocList']}>
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className={styles['tocLink']}
                  onClick={(e) => {
                    const target = document.getElementById(s.id);
                    if (target === null) return;
                    e.preventDefault();
                    target.scrollIntoView();
                  }}
                >
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className={styles['content']}>
          <AppearanceSection />
          {state.kind === 'loading' ? <p className={styles['hint']}>載入設定中…</p> : null}
          {state.kind === 'error' ? (
            <p role="alert" className={styles['summary']}>
              讀不到設定，請稍後再試。（{state.error.kind}）
            </p>
          ) : null}
          {state.kind === 'ready' ? (
            <>
              <SlotStartSection slotStart={state.data.slotStart} save={save} />
              <SrsSection srs={state.data.settings.srs} save={save} />
              <ProviderSection settings={state.data.settings} save={save} />
              <PaidSection data={state.data} save={save} />
            </>
          ) : null}
          <section id="resume" className={styles['card']} aria-labelledby="settings-resume-h">
            <h2 id="settings-resume-h" className={styles['cardTitle']}>
              履歷
            </h2>
            <ResumeRow />
          </section>
          <AccountSection />
        </div>
      </div>
    </main>
  );
}
