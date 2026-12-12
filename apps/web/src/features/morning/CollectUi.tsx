import { BadgeCheckIcon, CheckIcon } from '../../ui/icons';
import type { CollectState } from './collect';
import styles from './Lookup.module.css';

function Dots() {
  return (
    <span className={styles['dots']} aria-hidden="true">
      <span className={styles['dot']} />
      <span className={styles['dot']} />
      <span className={styles['dot']} />
    </span>
  );
}

/**
 * 「＋ 收錄」按鈕與它的各種狀態（`morning.md` 增補 §2）：收錄中不能再按、成功換成「✓ 已收錄」、重複換成「已收藏」、失敗回到「再試一次」。
 * `blocked`（不可收錄：格式不合或斷線）用 `aria-disabled`，不真的 `disabled`，焦點才不會掉。
 */
export function CollectButton({
  state,
  label,
  blocked,
  onCollect,
  className,
}: {
  readonly state: CollectState;
  readonly label: string;
  readonly blocked: boolean;
  readonly onCollect: () => void;
  readonly className: string;
}) {
  switch (state.kind) {
    case 'done':
      return (
        <span className={styles['had']} data-tone="ok">
          ✓ 已收錄
        </span>
      );
    case 'dup':
      return (
        <span className={styles['had']} data-tone="dup">
          <BadgeCheckIcon />
          已收藏
        </span>
      );
    case 'busy':
      return (
        <button type="button" className={className} aria-busy="true" aria-disabled="true">
          <Dots />
          收錄中…
        </button>
      );
    case 'idle':
    case 'error':
      return (
        <button
          type="button"
          className={className}
          aria-disabled={blocked ? 'true' : undefined}
          onClick={() => {
            if (!blocked) onCollect();
          }}
        >
          {state.kind === 'error' ? '再試一次' : label}
        </button>
      );
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

/** 收錄後取代原位置的內容：收錄卡、重複收藏句、失敗一行。`idle`／`busy` 不畫。 */
export function CollectNote({ state }: { readonly state: CollectState }) {
  switch (state.kind) {
    case 'done':
      return (
        <div className={styles['saved']} role="status">
          <p className={styles['savedHead']}>
            <CheckIcon />
            已收進字卡
          </p>
          <p className={styles['savedChunk']} lang="en">
            {state.chunk}
          </p>
          <p className={styles['savedMeaning']}>
            {state.meaningZh === null ? <span className={styles['soft']}>中文意思之後再補</span> : state.meaningZh}
            <span className={styles['stateTag']}>Collected</span>
          </p>
          <p className={styles['savedNote']}>之後會排進中午的新卡</p>
        </div>
      );
    case 'dup':
      return (
        <p className={styles['dup']} role="status">
          <BadgeCheckIcon />
          <span>
            <strong lang="en">{state.chunk}</strong> 已經在你的字卡裡了，這次沒有再新增一張。
          </span>
        </p>
      );
    case 'error':
      return (
        <p className={styles['failed']} role="alert">
          {`沒有收進字卡。${state.reason}`}
        </p>
      );
    case 'idle':
    case 'busy':
      return null;
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}
