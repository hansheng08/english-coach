import { Link } from 'react-router';
import { AccountMenu } from '../../ui/AccountMenu';
import styles from './HomePage.module.css';

/** 觸控目標 ≥48×48（DESIGN §5、§10）；module CSS 不在本單範圍，所以用 token 的行內樣式。 */
const NOON_LINK_STYLE = {
  display: 'inline-flex',
  alignItems: 'center',
  minWidth: 'var(--space-tap-min)',
  minHeight: 'var(--space-tap-min)',
} as const;

/** 本單只有頁面外殼：右上頭像（主題切換入口）。今日任務內容是 T-026。 */
export function HomePage() {
  return (
    <div className={styles['page']}>
      <header className={styles['top']}>
        <span className={styles['brand']}>English Coach</span>
        <AccountMenu />
      </header>
      <main className={styles['main']}>
        <h1 className={styles['title']}>今天</h1>
        <p className={styles['hint']}>今日任務會顯示在這裡。</p>
        <Link to="/noon" style={NOON_LINK_STYLE}>
          中午複習
        </Link>
      </main>
    </div>
  );
}
