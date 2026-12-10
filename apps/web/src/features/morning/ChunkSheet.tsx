import { useEffect, useId, useRef } from 'react';
import { stripBreaks } from '@english-coach/contracts';
import type { NewsChunk } from '@english-coach/contracts';
import styles from './Morning.module.css';

/** 語塊 sheet（`morning.md`「新聞閱讀」）：標題＝語塊、中文意思、所在整句（去掉「/」）。資料都在計畫裡，不發網路請求；沒有用法說明列。 */
export function ChunkSheet({
  chunk,
  sentences,
  onClose,
}: {
  readonly chunk: NewsChunk;
  readonly sentences: readonly string[];
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const sentence = stripBreaks(sentences[chunk.sentence_index] ?? '');
  return (
    <div className={styles['sheetLayer']}>
      <div className={styles['scrim']} onClick={onClose} aria-hidden="true" />
      <div className={styles['sheet']} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles['sheetTitle']}>
          {chunk.chunk}
        </h2>
        <p className={styles['sheetMeaning']}>{chunk.meaning_zh}</p>
        <p className={styles['sheetLabel']}>所在整句</p>
        <p className={styles['sheetSentence']}>{sentence}</p>
        <button ref={closeRef} type="button" className={styles['sheetClose']} onClick={onClose}>
          關閉
        </button>
      </div>
    </div>
  );
}
