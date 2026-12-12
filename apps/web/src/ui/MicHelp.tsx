import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './MicHelp.module.css';

/** 電腦（滑鼠、≥ 900px）先列電腦的步驟；觸控先列 Android（`errors.md` §4「順序」）。 */
const DESKTOP_FIRST_QUERY = '(min-width: 900px) and (pointer: fine)';

function useDesktopFirst(): boolean {
  const read = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia(DESKTOP_FIRST_QUERY).matches;
  const [desktopFirst, setDesktopFirst] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(DESKTOP_FIRST_QUERY);
    const onChange = (): void => {
      setDesktopFirst(query.matches);
    };
    onChange();
    if (typeof query.addEventListener !== 'function') return undefined;
    query.addEventListener('change', onChange);
    return () => {
      query.removeEventListener('change', onChange);
    };
  }, []);
  return desktopFirst;
}

function AndroidSteps() {
  return (
    <section className={styles['group']}>
      <h3 className={styles['groupTitle']}>Android 手機（Chrome）</h3>
      <ol className={styles['steps']}>
        <li>點 Chrome 右上角的 ⋮，選「設定」→「網站設定」→「麥克風」。</li>
        <li>在「已封鎖」裡找到這個網站，點進去改成「允許」。</li>
        <li>從主畫面圖示打開的 App，也可以長按圖示 →「應用程式資訊」→「權限」→「麥克風」→「允許」。</li>
        <li>手機快速設定裡的「麥克風存取權」如果關著，也要打開。</li>
      </ol>
    </section>
  );
}

function DesktopSteps() {
  return (
    <section className={styles['group']}>
      <h3 className={styles['groupTitle']}>電腦（Chrome 或 Edge）</h3>
      <ol className={styles['steps']}>
        <li>點網址列最左邊的網站資訊圖示。</li>
        <li>把「麥克風」改成「允許」。</li>
        <li>重新整理這一頁，再按一次。</li>
      </ol>
    </section>
  );
}

/**
 * 「怎麼開麥克風」入口＋共用說明（`errors.md` §4；早上跟唸與晚上錄音共用，晚上由 T-039 接）。
 * 入口是一顆 48px 高的連結樣式按鈕；只有按它才打開說明（手機底部 sheet、電腦置中對話框），不自動跳出、不換頁。
 * 關閉（Esc、「知道了」、點背景）後焦點回到入口。不顯示瀏覽器的錯誤名稱。
 */
export function MicHelp({ note, className }: {
  /** 情境一句：早上「不開麥克風也能完成早上：每唸完一遍，按「手動 +1」。」；晚上由呼叫端傳入。 */
  readonly note: string;
  /** 入口按鈕的額外 class。 */
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const desktopFirst = useDesktopFirst();

  useEffect(() => {
    if (!open) return undefined;
    titleRef.current?.focus();
    // 在 window 的捕捉階段先收 Esc 並擋下：說明在別的 sheet 上面時，只關說明。
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const close = (): void => {
    setOpen(false);
  };
  // 不論怎麼關（Esc、「知道了」、點背景），對話框拿掉之後焦點都回到入口。
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) triggerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={className === undefined ? styles['trigger'] : `${styles['trigger'] ?? ''} ${className}`}
        onClick={() => {
          setOpen(true);
        }}
      >
        怎麼開麥克風
      </button>
      {open
        ? createPortal(
            <div className={styles['layer']}>
              <div className={styles['scrim']} onClick={close} aria-hidden="true" />
              <div className={styles['sheet']} role="dialog" aria-modal="true" aria-labelledby={titleId}>
                <h2 id={titleId} ref={titleRef} tabIndex={-1} className={styles['title']}>
                  怎麼開麥克風
                </h2>
                <p className={styles['lead']}>這個網站的麥克風權限被關掉了。照下面的步驟改成「允許」，回到這一頁再按一次就可以。</p>
                {desktopFirst ? (
                  <>
                    <DesktopSteps />
                    <AndroidSteps />
                  </>
                ) : (
                  <>
                    <AndroidSteps />
                    <DesktopSteps />
                  </>
                )}
                <p className={styles['note']}>{note}</p>
                <button type="button" className={styles['done']} onClick={close}>
                  知道了
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
