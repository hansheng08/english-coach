import { Link } from 'react-router';
import { AlertIcon } from './icons';
import styles from './ErrorCard.module.css';

/** 按鈕動作：連結（`to`）或點擊（`onClick`）。 */
export type ErrorAction =
  | { readonly label: string; readonly to: string }
  | { readonly label: string; readonly onClick: () => void };

export type ErrorCardProps = {
  /** 標題說結果（例「沒有產生字卡」）。 */
  readonly title: string;
  /** 一句原因（文字讀 `ui/error-messages.ts`）；`role="alert"`。 */
  readonly reason: string;
  /** 主按鈕：可以馬上做的事。 */
  readonly primary: ErrorAction;
  readonly secondary?: ErrorAction;
  /** 按鈕下方一行灰字，說按了會怎樣。 */
  readonly note?: string;
};

function Action({ action, kind }: { readonly action: ErrorAction; readonly kind: 'primary' | 'secondary' }) {
  const className = kind === 'primary' ? styles['primary'] : styles['secondary'];
  return 'to' in action ? (
    <Link to={action.to} className={className}>
      {action.label}
    </Link>
  ) : (
    <button type="button" className={className} onClick={action.onClick}>
      {action.label}
    </button>
  );
}

/** 錯誤卡（`errors.md` §1）：警告圖示、標題、原因、按鈕列。不顯示錯誤代碼、HTTP 狀態或英文訊息。 */
export function ErrorCard({ title, reason, primary, secondary, note }: ErrorCardProps) {
  return (
    <section className={styles['card']}>
      <h2 className={styles['title']}>
        <span className={styles['icon']}>
          <AlertIcon />
        </span>
        {title}
      </h2>
      <p role="alert" className={styles['reason']}>
        {reason}
      </p>
      <div className={styles['actions']}>
        <Action action={primary} kind="primary" />
        {secondary === undefined ? null : <Action action={secondary} kind="secondary" />}
      </div>
      {note === undefined ? null : <p className={styles['note']}>{note}</p>}
    </section>
  );
}
