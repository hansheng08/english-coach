import { AlertIcon } from './icons';
import styles from './LoadState.module.css';

/** 區塊載入失敗與骨架的共用元件（`home.md` §6；T-044b 的 `/records` 重用）。 */
export const LOAD_RETRY_LABEL = '↻ 重新載入';

/** 數字位置的骨架（`.skel-v`）：只是佔位，不讀出。 */
export function SkelValue() {
  return <span className={styles['skelValue']} aria-hidden="true" />;
}

/** 線條（7 天長條、量尺）位置的骨架（`.skel-l`）：只是佔位，不讀出。 */
export function SkelLine() {
  return <span className={styles['skelLine']} aria-hidden="true" />;
}

/**
 * `.loaderr`：粗體一句＋說明（可省略）＋次要按鈕「↻ 重新載入」（≥48px）。
 * `role="status"`，出現時不搶焦點；`onRetry` 由呼叫端決定要重讀哪些來源。
 */
export function LoadError({ title, note, onRetry }: { readonly title: string; readonly note: string | null; readonly onRetry: () => void }) {
  return (
    <div className={styles['loaderr']} role="status" aria-label={title}>
      <span className={styles['icon']}>
        <AlertIcon />
      </span>
      <p className={styles['text']}>
        <strong className={styles['title']}>{title}</strong>
        {note === null ? null : <span className={styles['note']}>{note}</span>}
      </p>
      <button type="button" className={styles['retry']} onClick={onRetry}>
        {LOAD_RETRY_LABEL}
      </button>
    </div>
  );
}

/** 計畫第一次檢查還沒回來時的「讀取中」（T-071）：不是「素材還在準備」；`aria-busy`＋骨架線，版面高度固定。 */
export function PlanLoading() {
  return (
    <div className={styles['loading']} role="status" aria-busy="true">
      <strong className={styles['loadingTitle']}>讀取中</strong>
      <SkelLine />
      <SkelLine />
      <SkelLine />
    </div>
  );
}
