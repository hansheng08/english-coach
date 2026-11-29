import type { Card, CardState, PlanDate, ReviewRating, SrsSettings } from '@english-coach/contracts';
import { applyReview } from '@english-coach/domain';
import type { ReactNode } from 'react';
import styles from './Noon.module.css';

export const NO_MIC_TEXT = '不用出聲・不需要麥克風';

const STATE_LABEL: Record<CardState, { readonly name: string; readonly shape: string }> = {
  collected: { name: 'Collected', shape: '○' },
  learning: { name: 'Learning', shape: '◐' },
  reviewing: { name: 'Reviewing', shape: '●' },
  mastered: { name: 'Mastered', shape: '◆' },
};

/** 卡片狀態：形狀＋英文名稱，不只靠顏色（DESIGN §7）。 */
export function StateTag({ state }: { readonly state: CardState }) {
  const { name, shape } = STATE_LABEL[state];
  return (
    <span className={styles['stateTag']}>
      <span aria-hidden="true">{shape}</span> {name}
    </span>
  );
}

/** 焦點卡：一次只放一張卡。`chip` 是題型名稱。 */
export function QuestionFrame({ chip, state, children }: { readonly chip: string; readonly state: CardState; readonly children: ReactNode }) {
  return (
    <section className={styles['card']}>
      <div className={styles['chips']}>
        <span className={styles['chip']}>{chip}</span>
        <StateTag state={state} />
      </div>
      {children}
      <p className={styles['noMic']}>{NO_MIC_TEXT}</p>
    </section>
  );
}

/** 手機固定在底部；電腦放在卡片下方、不固定（DESIGN §2）。 */
export function ActionBar({ children }: { readonly children: ReactNode }) {
  return <div className={styles['actionbar']}>{children}</div>;
}

/** 在文字裡把 chunk 標成粗體（找不到就原樣顯示）。 */
export function Highlight({ text, chunk }: { readonly text: string; readonly chunk: string }) {
  const at = text.toLowerCase().indexOf(chunk.toLowerCase());
  if (at < 0 || chunk.length === 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <strong>{text.slice(at, at + chunk.length)}</strong>
      {text.slice(at + chunk.length)}
    </>
  );
}

export function intervalLabel(days: number): string {
  return days === 1 ? '明天' : `${String(days)} 天後`;
}

const RATINGS: readonly { readonly rating: ReviewRating; readonly label: string }[] = [
  { rating: 'fast', label: '秒答' },
  { rating: 'hesitant', label: '猶豫' },
  { rating: 'forgot', label: '忘記' },
];

export type RateProps = {
  readonly today: PlanDate;
  readonly srs: SrsSettings;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onRate: (rating: ReviewRating) => void;
};

/** 三段自評；下方的天數用 `applyReview`（和伺服器同一個函式）算，不寫死。 */
export function RatingBar({ card, rate }: { readonly card: Card; readonly rate: RateProps }) {
  return (
    <ActionBar>
      {rate.error === null ? null : (
        <p className={styles['rateError']} role="alert">
          <span aria-hidden="true">✕ </span>
          {rate.error}
        </p>
      )}
      <div className={styles['ratings']}>
        {RATINGS.map(({ rating, label }) => {
          const outcome = applyReview(card.schedule, rating, rate.today, rate.srs);
          return (
            <button
              key={rating}
              type="button"
              className={styles['rateBtn']}
              disabled={rate.busy}
              onClick={() => {
                rate.onRate(rating);
              }}
            >
              <span className={styles['rateLabel']}>{label}</span>
              <span className={styles['rateNext']}>{outcome.ok ? intervalLabel(outcome.value.intervalDaysApplied) : '—'}</span>
            </button>
          );
        })}
      </div>
      <p className={styles['rateHint']}>按鈕上的天數是下次複習的時間</p>
    </ActionBar>
  );
}
