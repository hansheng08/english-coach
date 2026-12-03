import { useEffect, useState } from 'react';
import { SlotStartSchema } from '@english-coach/contracts';
import type { SlotStart } from '@english-coach/contracts';
import { slotAt, taipeiMinuteOfDay } from '@english-coach/domain';
import { useApi } from '../../api';
import { planFailureMessage } from '../error-messages';
import styles from './NoonListCard.module.css';
import { slotEyebrow } from './sentences';
import type { NoonListState } from './flow';

export type NoonListCardState = Extract<NoonListState, { readonly kind: 'waiting' | 'retrying' | 'failed' }>;

const WAITING_TEXT = '會自動再檢查（每 3 秒一次，最多等 3 分鐘）；還沒好就顯示原因和『重試』。';
const RETRYING_TEXT = '正在重算中午的字卡名單，好了會自動開始。最多等 170 秒；逾時會再顯示原因和『重試』。';

/** 「沒備好」「準備中」「重試中」三張卡（`noon.md` §0b）。只有 `failed` 有可按的「重試」。 */
export function NoonListCard({
  state,
  eyebrow,
  onRetry,
}: {
  readonly state: NoonListCardState;
  readonly eyebrow: string | null;
  readonly onRetry: () => void;
}) {
  const failed = state.kind === 'failed';
  return (
    <section className={styles['card']}>
      {eyebrow === null ? null : <p className={styles['eyebrow']}>{eyebrow}</p>}
      <h2 className={styles['title']}>{failed ? '中午的字卡沒備好' : '中午的字卡還在準備'}</h2>
      {state.kind === 'failed' ? (
        <>
          <p className={styles['reason']} role="alert">
            {planFailureMessage(state.failure)}
          </p>
          <button type="button" className={styles['retry']} onClick={onRetry}>
            重試
          </button>
        </>
      ) : (
        <>
          <p className={styles['status']} role="status">
            <span className={styles['dots']} aria-hidden="true">
              <span className={styles['dot']} />
              <span className={styles['dot']} />
              <span className={styles['dot']} />
            </span>
            {state.kind === 'waiting' ? WAITING_TEXT : RETRYING_TEXT}
          </p>
          {state.kind === 'retrying' ? (
            <button type="button" className={styles['retry']} disabled aria-busy="true">
              重試中…
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * 三張卡加上時段小標：掛載時讀一次 `getSettings().slotStart`，讀不到用預設值（不顯示錯誤）。
 * 小標跟目前台北時間的 `slotAt`，時間不寫死（`home.md` §2.3）。
 */
export function NoonListStatus({ state, onRetry }: { readonly state: NoonListCardState; readonly onRetry: () => void }) {
  const { client } = useApi();
  const [start, setStart] = useState<SlotStart | null>(null);

  useEffect(() => {
    let cancelled = false;
    void client.getSettings().then((result) => {
      if (!cancelled) setStart(result.ok ? result.value.slotStart : SlotStartSchema.parse({}));
    });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const eyebrow = start === null ? null : slotEyebrow(slotAt(taipeiMinuteOfDay(new Date()), start), start);
  return <NoonListCard state={state} eyebrow={eyebrow} onRetry={onRetry} />;
}
