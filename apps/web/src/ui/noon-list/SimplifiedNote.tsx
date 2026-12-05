import type { NoonFallbackReasonParsed } from '@english-coach/contracts';
import styles from './NoonListCard.module.css';
import { noonFallbackSentence } from './sentences';

/** 已凍結的簡化版名單題目上方那一句；沒有原因時不渲染任何節點。沒有按鈕（不放「重試」）。 */
export function SimplifiedNote({ reason }: { readonly reason: NoonFallbackReasonParsed | undefined }) {
  const sentence = noonFallbackSentence(reason);
  if (sentence === null) return null;
  return (
    <p className={styles['note']} role="status">
      {sentence}
    </p>
  );
}
