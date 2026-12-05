import type { PlanFailure } from '@english-coach/contracts';
import { planFailureMessage } from '../../ui/error-messages';
import styles from './PrepCard.module.css';

/** 「素材還在準備」「素材沒備好」（`prep.md` §1）：與首頁同一張卡。小標由呼叫端依 `slotAt` 與設定組好。 */
export function PrepCard({
  eyebrow,
  state,
  noonFrozen,
  capNtd,
  onRetry,
}: {
  readonly eyebrow: string | null;
  readonly state: { readonly kind: 'pending' } | { readonly kind: 'failed'; readonly failure: PlanFailure; readonly retrying: boolean };
  /** 中午名單已凍結時才寫「中午的字卡複習不需要今天的素材」。 */
  readonly noonFrozen: boolean;
  readonly capNtd: number | null;
  readonly onRetry: () => void;
}) {
  if (state.kind === 'pending') {
    return (
      <section className={styles['card']} aria-busy="true">
        <div className={styles['row']}>
          {eyebrow === null ? <span /> : <p className={styles['eyebrow']}>{eyebrow}</p>}
          <p className={styles['aside']}>
            <span className={styles['dots']} aria-hidden="true">
              <span className={styles['dot']} />
              <span className={styles['dot']} />
              <span className={styles['dot']} />
            </span>
            準備中
          </p>
        </div>
        <h2 className={styles['title']}>今天的素材還在準備</h2>
        <p className={styles['body']}>每天 05:00 自動備料。今天的新聞、跟讀句和今晚題目還沒好，好了這裡會換成第一步。</p>
        {noonFrozen ? <p className={styles['body']}>中午的字卡複習不需要今天的素材。</p> : null}
        <p className={styles['status']} role="status">
          會自動再檢查（每 5 秒一次，最多等 3 分鐘）；還沒好就顯示原因和『重試』。
        </p>
      </section>
    );
  }
  return (
    <section className={styles['card']}>
      <div className={styles['row']}>
        {eyebrow === null ? <span /> : <p className={styles['eyebrow']}>{eyebrow}</p>}
        <p className={styles['aside']}>已自動重試 1 次</p>
      </div>
      <h2 className={styles['title']}>今天的素材沒備好</h2>
      <p className={styles['why']} role="alert">
        {planFailureMessage(state.failure, new Date(), capNtd)}
      </p>
      {noonFrozen ? <p className={styles['body']}>中午的字卡複習不需要今天的素材，照常可以做。</p> : null}
      {state.retrying ? (
        <button type="button" className={styles['btn']} disabled aria-busy="true">
          重試中…
        </button>
      ) : (
        <button type="button" className={styles['btn']} onClick={onRetry}>
          重試
        </button>
      )}
    </section>
  );
}
