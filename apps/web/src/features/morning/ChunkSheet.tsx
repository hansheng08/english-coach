import { useEffect, useId, useRef } from 'react';
import { stripBreaks } from '@english-coach/contracts';
import type { NewsChunk } from '@english-coach/contracts';
import { CollectButton, CollectNote } from './CollectUi';
import { useCollect } from './collect';
import lookup from './Lookup.module.css';
import styles from './Morning.module.css';

/**
 * 語塊 sheet（`morning.md`「新聞閱讀」第 2 行）：標題＝語塊、中文意思、所在整句（去掉「/」）、「＋ 收錄成字卡」。
 * 開關 sheet 不發網路請求；只有按「＋」才送 `createCard`（`sourceType: 'news'`、帶 `meaning_zh`）。
 */
export function ChunkSheet({
  chunk,
  sentences,
  onClose,
  onCollected,
}: {
  readonly chunk: NewsChunk;
  readonly sentences: readonly string[];
  readonly onClose: () => void;
  readonly onCollected: (chunk: string) => void;
}) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const collect = useCollect(onCollected);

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
  const settled = collect.state.kind === 'done' || collect.state.kind === 'dup';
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
        <CollectNote state={collect.state} />
        <div className={lookup['sheetActions']}>
          <CollectButton
            state={collect.state}
            label="＋ 收錄成字卡"
            blocked={false}
            className={lookup['collectBtn'] ?? ''}
            onCollect={() => {
              collect.run({ chunk: chunk.chunk, sourceSentence: sentence, sourceType: 'news', meaningZh: chunk.meaning_zh });
            }}
          />
          <button ref={closeRef} type="button" className={styles['sheetClose']} onClick={onClose}>
            關閉
          </button>
        </div>
        {settled ? null : <p className={lookup['sheetHelp']}>收錄後狀態是 Collected，之後會排進中午的新卡</p>}
      </div>
    </div>
  );
}
