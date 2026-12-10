import { useEffect, useRef } from 'react';
import styles from './ResumePage.module.css';
import { TEXT } from './text';

export type DeleteSheetProps = {
  readonly busy: boolean;
  readonly failed: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
};

/** 刪除確認（resume.md §1）：手機是底部 sheet、電腦是置中卡；開啟時焦點移到「取消」，Esc 與「取消」關閉。 */
export function DeleteSheet({ busy, failed, onConfirm, onCancel }: DeleteSheetProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [busy, onCancel]);

  return (
    <div className={styles['scrim']}>
      <div role="dialog" aria-modal="true" aria-labelledby="resume-delete-h" className={styles['sheet']}>
        <h2 id="resume-delete-h" className={styles['sheetTitle']}>
          {TEXT.deleteTitle}
        </h2>
        <p className={styles['sheetBody']}>{TEXT.deleteBody}</p>
        <p className={styles['sheetBody']}>{TEXT.deleteNote}</p>
        {failed ? (
          <p role="alert" className={styles['alert']}>
            {TEXT.deleteFailed}
          </p>
        ) : null}
        <div className={styles['sheetActions']}>
          <button type="button" className={styles['btnDanger']} disabled={busy} onClick={onConfirm}>
            {busy ? TEXT.deleting : TEXT.deleteConfirm}
          </button>
          <button type="button" ref={cancelRef} className={styles['btnGhost']} disabled={busy} onClick={onCancel}>
            {TEXT.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}
