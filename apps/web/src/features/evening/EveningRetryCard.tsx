// 晚上步驟失敗的錯誤卡＋右欄「這次使用」（T-043b；`errors.md` §1～§3）。倒數用瀏覽器時間，每秒更新一次。
import { useEffect, useState } from 'react';
import { ErrorCard } from '../../ui/ErrorCard';
import type { ErrorAction } from '../../ui/ErrorCard';
import { ProviderMeta } from '../../ui/ProviderMeta';
import { retryTimeText } from '../../ui/retry-time';
import { cardActions, remainingSec } from './EveningRetry';
import type { RetryInfo } from './EveningRetry';
import { keptLine } from './EveningMessages';
import type { ErrorView } from './EveningMessages';
import styles from './EveningRetry.module.css';

const NO_AUTO_FALLBACK = '不會自動改用其他供應商，也不會改用付費方案。';

/** 目前時間（毫秒）；`dueAtMs` 還沒到時每秒更新，到了就停。 */
function useNowMs(dueAtMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (dueAtMs === null) return undefined;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= dueAtMs) window.clearInterval(timer);
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [dueAtMs]);
  return now;
}

export type EveningRetryCardProps = {
  readonly view: ErrorView;
  readonly info: RetryInfo | null;
  /** 這台裝置保留的錄音長度；沒有保留錄音是 `null`（不顯示「保留」列）。 */
  readonly durationMs: number | null;
  readonly retrying: boolean;
  readonly onRetry: () => void;
};

export function EveningRetryCard({ view, info, durationMs, retrying, onRetry }: EveningRetryCardProps) {
  const nowMs = useNowMs(info?.dueAtMs ?? null);
  const actions = cardActions(info, view, nowMs);
  const { primary } = actions;
  let primaryAction: ErrorAction;
  if (primary.kind === 'link') {
    primaryAction = { label: primary.label, to: primary.to };
  } else if (retrying) {
    primaryAction = { label: '重送中…', onClick: onRetry, disabled: true, busy: true };
  } else if (primary.waitSec > 0) {
    primaryAction = { label: `${primary.label}（${String(primary.waitSec)} 秒）`, onClick: onRetry, disabled: true };
  } else {
    primaryAction = { label: primary.label, onClick: onRetry };
  }
  return (
    <ErrorCard
      title={view.title}
      reason={view.reason}
      primary={primaryAction}
      {...(actions.secondary === undefined ? {} : { secondary: actions.secondary })}
      {...(durationMs === null ? {} : { kept: keptLine(durationMs) })}
      {...(primary.kind === 'retry' ? { note: '按「重送」只會再試一次，送給同一個供應商。' } : {})}
    />
  );
}

/** 右欄「這次使用」（`errors.md` §1）：供應商、可重送時間、固定說明。 */
export function EveningRetryUsage({ info }: { readonly info: RetryInfo }) {
  const nowMs = useNowMs(info.dueAtMs);
  const { provider } = info.error;
  const when = retryTimeText(info.error, new Date(nowMs));
  const waitSec = remainingSec(info.dueAtMs, nowMs);
  return (
    <section className={styles['usage']} aria-labelledby="evening-retry-usage">
      <h2 id="evening-retry-usage" className={styles['usageTitle']}>
        這次使用
      </h2>
      <dl className={styles['kv']}>
        {provider === undefined ? null : (
          <div className={styles['kvRow']}>
            <dt>供應商</dt>
            <dd>
              <ProviderMeta provider={provider} />
            </dd>
          </div>
        )}
        {when === '' ? null : (
          <div className={styles['kvRow']}>
            <dt>可重送</dt>
            <dd>{waitSec > 0 && info.error.kind === 'rate_limited' ? `${String(waitSec)} 秒後` : when}</dd>
          </div>
        )}
      </dl>
      <p className={styles['usageNote']}>{NO_AUTO_FALLBACK}</p>
    </section>
  );
}
