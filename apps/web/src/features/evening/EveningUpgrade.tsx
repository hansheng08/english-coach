import { useEffect, useId, useRef, useState } from 'react';
import { Navigate } from 'react-router';
import type { AnswerId, AppError, UpgradeChunk } from '@english-coach/contracts';
import { useApi } from '../../api';
import { ErrorCard } from '../../ui/ErrorCard';
import { eveningErrorView } from './EveningMessages';
import styles from './EveningUpgrade.module.css';

type Status = { readonly kind: 'idle' } | { readonly kind: 'sending' } | { readonly kind: 'error'; readonly error: AppError };

const IDLE: Status = { kind: 'idle' };
const sameSet = (a: ReadonlySet<number>, b: readonly number[]): boolean => a.size === b.length && b.every((i) => a.has(i));

/** 升級語塊清單（AC-16、`evening.md` 診斷）：勾選 0～5 個，確認後送 `POST /evening/upgrade`；成功後只對新建的卡在背景補齊。 */
export function EveningUpgrade({ answerId, chunks }: { readonly answerId: AnswerId; readonly chunks: readonly UpgradeChunk[] }) {
  const { client } = useApi();
  const headingId = useId();
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [status, setStatus] = useState<Status>(IDLE);
  const [confirmed, setConfirmed] = useState<readonly number[] | null>(null);
  const sending = useRef(false);
  const count = chunks.length;

  const toggle = (index: number): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  // 電腦：數字鍵 1～5 切換對應的語塊（送出中不動；有修飾鍵時不攔）。
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey || sending.current) return;
      if (!/^[1-5]$/u.test(e.key)) return;
      const index = Number(e.key) - 1;
      if (index >= count) return;
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(index)) next.delete(index);
        else next.add(index);
        return next;
      });
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [count]);

  const confirm = (): void => {
    if (sending.current) return;
    sending.current = true;
    const chunkIndexes = [...selected].sort((a, b) => a - b);
    setStatus({ kind: 'sending' });
    void client.upgradeEvening({ answerId, chunkIndexes }).then((r) => {
      sending.current = false;
      if (!r.ok) {
        setStatus({ kind: 'error', error: r.error });
        return;
      }
      setConfirmed(chunkIndexes);
      setStatus(IDLE);
      // 只對新建的卡補齊；不等結果、失敗也不顯示（§4.17）。
      for (const item of r.value.items) {
        if (!item.alreadyCollected) void client.enrichCard(item.card.id);
      }
    });
  };

  if (status.kind === 'error' && status.error.kind === 'unauthenticated') return <Navigate to="/login" replace />;
  const busy = status.kind === 'sending';
  const done = confirmed !== null && sameSet(selected, confirmed);
  const view = status.kind === 'error' ? eveningErrorView(status.error, null, 'diagnose') : null;

  return (
    <section className={styles['box']} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles['h']}>
        勾選要加入的語塊（最多 5 個）
      </h2>
      <p className={styles['help']}>確認後變成字卡，明天中午優先出現在新卡。</p>
      <ul className={styles['list']} aria-label="可勾選的語塊">
        {chunks.map((chunk, index) => (
          <li key={index} className={styles['item']}>
            <label className={styles['pick']} data-checked={selected.has(index) ? 'true' : 'false'}>
              <input
                type="checkbox"
                className={styles['input']}
                checked={selected.has(index)}
                disabled={busy}
                onChange={() => {
                  toggle(index);
                }}
              />
              <span className={styles['circle']} aria-hidden="true" />
              <span className={styles['text']}>
                <span lang="en" className={styles['chunk']}>
                  {chunk.chunk}
                </span>
                <span className={styles['meaning']}>{chunk.meaning_zh}</span>
              </span>
              <kbd className={styles['key']} aria-hidden="true">
                {index + 1}
              </kbd>
            </label>
          </li>
        ))}
      </ul>
      {view === null ? null : (
        <div className={styles['error']}>
          <ErrorCard
            title={view.title}
            reason={view.reason}
            primary={{ label: '再試一次', onClick: confirm }}
          />
        </div>
      )}
      <button type="button" className={styles['confirm']} disabled={busy || done} onClick={confirm}>
        {`加入明天的新卡（${String(selected.size)}）`}
      </button>
      {confirmed === null ? null : (
        <p role="status" className={styles['saved']}>
          {`已加入 ${String(confirmed.length)} 個`}
        </p>
      )}
    </section>
  );
}
