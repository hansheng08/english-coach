import type { ReactNode } from 'react';
import { Link, Navigate } from 'react-router';
import type { AppError } from '@english-coach/contracts';
import { AccountMenu } from '../../ui/AccountMenu';
import { ErrorCard } from '../../ui/ErrorCard';
import { eveningErrorView } from './EveningMessages';
import type { RetellSourceState } from './EveningRetellData';
import styles from './EveningRetell.module.css';

/** 跟讀頁與無稿重答頁共用的外框：頁首（返回今天、第 3 步、帳號）＋讀取首答的三種非完成狀態。 */
export function RetellFrame({
  state,
  onRetry,
  children,
}: {
  readonly state: RetellSourceState;
  readonly onRetry: () => void;
  readonly children: ReactNode;
}) {
  if (state.kind === 'missing') return <Navigate to="/evening" replace />;
  return (
    <div className={styles['page']}>
      <header className={styles['top']}>
        <Link to="/" className={styles['back']} aria-label="返回今天">
          <span aria-hidden="true">← </span>
          今天
        </Link>
        <span className={styles['step']}>晚上｜第 3 步，共 3 步</span>
        <AccountMenu />
      </header>
      <main>
        {state.kind === 'loading' ? (
          <section className={styles['loading']} aria-busy="true">
            <h1 className={styles['title']}>讀取中</h1>
            <p role="status">正在讀取你的診斷結果</p>
          </section>
        ) : state.kind === 'error' ? (
          <SourceError error={state.error} onRetry={onRetry} />
        ) : (
          children
        )}
      </main>
    </div>
  );
}

function SourceError({ error, onRetry }: { readonly error: AppError; readonly onRetry: () => void }) {
  if (error.kind === 'unauthenticated') return <Navigate to="/login" replace />;
  const view = eveningErrorView(error, null, 'diagnose');
  return <ErrorCard title="這次讀不到診斷結果" reason={view.reason} primary={{ label: '重試', onClick: onRetry }} secondary={{ label: '回今天', to: '/' }} />;
}
