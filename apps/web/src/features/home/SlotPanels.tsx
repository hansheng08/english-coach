import { useId } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { SLOTS } from '@english-coach/contracts';
import type { AppError, CheckinRecord, Slot, SlotStart } from '@english-coach/contracts';
import { StepDoneIcon, StepNextIcon, StepSkippedIcon, StepTodoIcon, StepWaitIcon } from '../../ui/icons';
import { SLOT_TITLES, STEP_NAMES, STEP_NOT_OPEN, settingsErrorLine } from './labels';
import styles from './SlotPanels.module.css';
import { slotOpened, stepStates } from './today';
import type { StepState } from './today';

/** 中午那一列的名單狀態（`home.md` §2.3）：名單沒凍結時用等待點與 meta；其他照一般的步驟列。 */
export type NoonRowState = 'ready' | 'preparing' | 'missing';

export type SlotPanelsProps = {
  /** `null`＝設定還沒回來或讀不到：標題不寫時間（不退回預設時間）。 */
  readonly start: SlotStart | null;
  readonly settingsError: AppError | null;
  readonly onRetrySettings: () => void;
  readonly events: readonly CheckinRecord[];
  readonly noonRow: NoonRowState;
  /** false＝計畫還沒回來、pending、failed、重試中：早上與晚上列是等待點、不可點。 */
  readonly planReady: boolean;
  /** 中午排入的張數；還不知道時是 `null`。 */
  readonly noonCount: number | null;
};

const STATE_LABELS: Readonly<Record<StepState, string>> = { done: '完成', next: '下一步', todo: '未做', skipped: '已跳過' };

function StateIcon({ state, waiting }: { readonly state: StepState; readonly waiting: boolean }) {
  if (waiting) return <StepWaitIcon />;
  switch (state) {
    case 'done':
      return <StepDoneIcon />;
    case 'next':
      return <StepNextIcon />;
    case 'todo':
      return <StepTodoIcon />;
    case 'skipped':
      return <StepSkippedIcon />;
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

type RowProps = {
  readonly state: StepState;
  readonly name: string;
  /** 連結目的地；`null`＝還沒上線（`aria-disabled`、不是連結）。 */
  readonly to: string | null;
  readonly meta: string | null;
  readonly waiting: boolean;
  /** 計畫還沒備好的早上／晚上列：名稱用灰字。 */
  readonly muted?: boolean;
};

const SKIPPED_META = '已跳過，不算完成';

function Row({ state, name, to, meta, waiting, muted = false }: RowProps) {
  const metaId = useId();
  const struck = state === 'skipped' && !waiting;
  const nameClass = [styles['name'], muted ? styles['muted'] : undefined, struck ? styles['struck'] : undefined].filter((c) => c !== undefined).join(' ');
  const content: ReactNode = (
    <>
      <span className={styles['icon']} data-state={waiting ? 'wait' : state}>
        <StateIcon state={state} waiting={waiting} />
      </span>
      <span className={nameClass}>{name}</span>
      <span className={styles['state']}>{STATE_LABELS[state]}</span>
    </>
  );
  return (
    <li className={styles['item']}>
      {to === null ? (
        <button type="button" className={styles['row']} aria-disabled="true" aria-describedby={metaId}>
          {content}
        </button>
      ) : (
        <Link to={to} className={styles['row']}>
          {content}
        </Link>
      )}
      {struck ? <p className={styles['meta']}>{SKIPPED_META}</p> : null}
      {meta === null ? null : (
        <p id={metaId} className={styles['meta']}>
          {meta}
        </p>
      )}
    </li>
  );
}

function rowsOf(slot: Slot, p: SlotPanelsProps): readonly RowProps[] {
  const states = stepStates(slot, p.events);
  const names = STEP_NAMES[slot];
  return states.map((state, i): RowProps => {
    const notOpen = STEP_NOT_OPEN[slot][i] ?? null;
    if (slot === 'noon') {
      const waiting = p.noonRow !== 'ready';
      const meta = p.noonRow === 'preparing' ? '中午的字卡還在準備' : p.noonRow === 'missing' ? '中午的字卡還沒備好' : null;
      const name = p.noonCount === null ? (names[i] ?? '') : `複習 ${String(p.noonCount)} 張字卡`;
      return { state, name, to: '/noon', meta, waiting };
    }
    if (!p.planReady) return { state, name: names[i] ?? '', to: null, meta: notOpen, waiting: true, muted: true };
    return { state, name: names[i] ?? '', to: notOpen === null ? '/morning' : null, meta: notOpen, waiting: false };
  });
}

function Panel({ slot, p }: { readonly slot: Slot; readonly p: SlotPanelsProps }) {
  const headingId = useId();
  const rows = rowsOf(slot, p);
  const done = stepStates(slot, p.events).filter((s) => s === 'done').length;
  const progress = slot === 'evening' && !slotOpened('evening', p.events) ? '還沒開始' : `${String(done)}／${String(rows.length)} 完成`;
  const title = p.start === null ? SLOT_TITLES[slot] : `${SLOT_TITLES[slot]} ${p.start[slot]} 開始`;
  return (
    <section className={styles['panel']} aria-labelledby={headingId}>
      <div className={styles['head']}>
        <h3 id={headingId} className={styles['heading']}>
          {title}
        </h3>
        <p className={styles['progress']}>{progress}</p>
      </div>
      <ul className={styles['list']}>
        {rows.map((row) => (
          <Row key={row.name} {...row} />
        ))}
      </ul>
    </section>
  );
}

/** 「隨時可用」面板（`noon.md` §3 入口 1）：不算步驟，永遠可按（素材沒備好或額度用完都不停用）。 */
function AnytimePanel() {
  const headingId = useId();
  return (
    <section className={styles['panel']} aria-labelledby={headingId}>
      <div className={styles['head']}>
        <h3 id={headingId} className={styles['heading']}>
          隨時可用
        </h3>
        <p className={styles['note']}>不算步驟，不影響打勾與連續</p>
      </div>
      <ul className={styles['list']}>
        <li className={styles['item']}>
          <Link to="/cards/new" className={styles['row']}>
            <span className={styles['name']}>新增字卡</span>
            <span className={styles['state']}>單字、短句或中文意思</span>
          </Link>
        </li>
      </ul>
    </section>
  );
}

/** 三個時段面板（`home.md` 第 7 行）。標題的時間來自設定的 `slotStart`，任何時段與計畫狀態都顯示。 */
export function SlotPanels(p: SlotPanelsProps) {
  return (
    <div className={styles['wrap']}>
      {p.settingsError === null ? null : (
        <div className={styles['error']}>
          <p role="alert" className={styles['errorText']}>
            {settingsErrorLine(p.settingsError)}
          </p>
          <button type="button" className={styles['retry']} onClick={p.onRetrySettings}>
            重試
          </button>
        </div>
      )}
      <div className={styles['panels']}>
        {SLOTS.map((slot) => (
          <Panel key={slot} slot={slot} p={p} />
        ))}
      </div>
      <AnytimePanel />
    </div>
  );
}
