import { useId } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { CheckinRecord, NewsCategory, PlanFailure, Slot, SlotStart } from '@english-coach/contracts';
import { NoonListCard, SimplifiedNote, slotEyebrow } from '../../ui/noon-list';
import type { NoonList, NoonListCardState } from '../../ui/noon-list';
import { planFailureMessage } from '../../ui/error-messages';
import styles from './FocusCard.module.css';
import { CATEGORY_NAMES, NOT_OPEN, SLOT_MINUTES, SLOT_TITLES, STEP_NAMES } from './labels';
import type { ReadyPlan } from './planFlow';
import { slotOpened, stepStates } from './today';
import type { StepState } from './today';

const FULL_DAY = 25;

export type NoonStats = { readonly collected: number | null; readonly answered: number | null };

/** 焦點卡（`home.md` §2、`prep.md` §1）：小標 → 標題 → 內容 → 進度 → 主按鈕。 */
export type FocusProps = {
  readonly slot: Slot;
  readonly start: SlotStart | null;
  readonly events: readonly CheckinRecord[];
  readonly capNtd: number | null;
  /** 計畫不是 `ready` 時的原因；`ready` 時為 `null`。 */
  readonly prep: { readonly kind: 'pending' } | { readonly kind: 'failed'; readonly failure: PlanFailure; readonly retrying: boolean } | null;
  readonly plan: ReadyPlan | null;
  /** 中午名單已凍結時的內容（計畫 `ready` 時就是計畫的名單）。 */
  readonly frozen: NoonList | null;
  /** 中午時段、名單沒凍結時用的卡；`null`＝還不知道（沿用準備中的卡）。 */
  readonly noonCard: NoonListCardState | null;
  readonly stats: NoonStats;
  readonly onRetryPlan: () => void;
  readonly onRetryNoon: () => void;
  /** 「看診斷」的目的地（T-039）：當天有可看的首答時是診斷頁，否則是 `/evening`；沒傳就是 `/evening`。 */
  readonly diagnosisTo?: string;
};

function eyebrowOf(slot: Slot, start: SlotStart | null): string {
  return start === null ? (slot === 'evening' ? '今晚' : SLOT_TITLES[slot]) : slotEyebrow(slot, start);
}

function Shell({
  eyebrow,
  aside,
  title,
  children,
  busy,
}: {
  readonly eyebrow: string;
  readonly aside?: ReactNode;
  readonly title: string;
  readonly children?: ReactNode;
  readonly busy?: boolean;
}) {
  return (
    <section className={styles['hero']} aria-busy={busy === true ? 'true' : undefined}>
      <div className={styles['eyebrowRow']}>
        <p className={styles['eyebrow']}>{eyebrow}</p>
        {aside === undefined ? null : <p className={styles['aside']}>{aside}</p>}
      </div>
      <h2 className={styles['title']}>{title}</h2>
      {children}
    </section>
  );
}

const minutes = (slot: Slot): string => `約 ${String(SLOT_MINUTES[slot])} 分鐘`;

function Segments({ states }: { readonly states: readonly StepState[] }) {
  return (
    <ol className={styles['segs']} aria-hidden="true">
      {states.map((state, i) => (
        <li key={i} className={styles['seg']} data-state={state} />
      ))}
    </ol>
  );
}

/** 還沒上線的入口（`home.md` §4）：`aria-disabled`、不是連結、說明句用 `aria-describedby` 連上，點擊不做任何事。 */
function DisabledAction({ label, note }: { readonly label: string; readonly note: string }) {
  const id = useId();
  return (
    <div className={styles['actions']}>
      <button type="button" className={styles['btnOff']} aria-disabled="true" aria-describedby={id}>
        {label}
      </button>
      <p id={id} className={styles['note']}>
        {note}
      </p>
    </div>
  );
}

const SKIPPED_NOTE = '跳過的步驟不算完成，還可以再做。';

/** 未完成態（`home.md` §2.1、§2.2）：每一步不是 done 就是 skipped、至少一步 skipped，沒有下一步。 */
const isUnfinished = (states: readonly StepState[]): boolean => states.every((s) => s === 'done' || s === 'skipped') && states.some((s) => s === 'skipped');

/** 未完成卡的次按鈕：目的頁上線（`to`）就是連結，否則停用並沿用原說明句（`home.md` §4）。 */
type SkipAction = { readonly label: string; readonly to: string | null; readonly note: string | null };

function SkipActions({ actions }: { readonly actions: readonly SkipAction[] }) {
  return (
    <div className={styles['actionList']}>
      {actions.map((a) =>
        a.to !== null ? (
          <div key={a.label} className={styles['actions']}>
            <Link to={a.to} className={styles['btn2']}>
              {a.label}
            </Link>
          </div>
        ) : (
          <DisabledAction key={a.label} label={a.label} note={a.note ?? ''} />
        ),
      )}
    </div>
  );
}

function PrimaryLink({ to, label }: { readonly to: string; readonly label: string }) {
  return (
    <div className={styles['actions']}>
      <Link to={to} className={styles['btn']}>
        {label}
      </Link>
    </div>
  );
}

function Dots() {
  return (
    <span className={styles['dots']} aria-hidden="true">
      <span className={styles['dot']} />
      <span className={styles['dot']} />
      <span className={styles['dot']} />
    </span>
  );
}

function PrepCard({ p }: { readonly p: FocusProps }) {
  const eyebrow = eyebrowOf(p.slot, p.start);
  const prep = p.prep ?? { kind: 'pending' as const };
  const noonNote = p.frozen !== null;
  if (prep.kind === 'pending') {
    return (
      <Shell
        eyebrow={eyebrow}
        aside={
          <>
            <Dots /> 準備中
          </>
        }
        title="今天的素材還在準備"
        busy
      >
        <p className={styles['body']}>每天 05:00 自動備料。今天的新聞、跟讀句和今晚題目還沒好，好了這裡會換成第一步。</p>
        {noonNote ? <p className={styles['body']}>中午的字卡複習不需要今天的素材。</p> : null}
        <p className={styles['status']} role="status">
          會自動再檢查（每 5 秒一次，最多等 3 分鐘）；還沒好就顯示原因和『重試』。
        </p>
      </Shell>
    );
  }
  return (
    <Shell eyebrow={eyebrow} aside="已自動重試 1 次" title="今天的素材沒備好">
      <p className={styles['why']} role="alert">
        {planFailureMessage(prep.failure, new Date(), p.capNtd)}
      </p>
      {noonNote ? <p className={styles['body']}>中午的字卡複習不需要今天的素材，照常可以做。</p> : null}
      <div className={styles['actions']}>
        {prep.retrying ? (
          <button type="button" className={styles['btn']} disabled aria-busy="true">
            重試中…
          </button>
        ) : (
          <button type="button" className={styles['btn']} onClick={p.onRetryPlan}>
            重試
          </button>
        )}
      </div>
    </Shell>
  );
}

function MorningCard({ p, plan }: { readonly p: FocusProps; readonly plan: ReadyPlan }) {
  const eyebrow = eyebrowOf('morning', p.start);
  const states = stepStates('morning', p.events);
  const names = STEP_NAMES.morning;
  if (states.every((s) => s === 'done')) {
    return (
      <Shell eyebrow={eyebrow} title="早上完成了">
        <p className={styles['body']}>{names.join('、')}。</p>
        <Segments states={states} />
      </Shell>
    );
  }
  if (isUnfinished(states)) {
    const opened = slotOpened('morning', p.events);
    const actions: readonly SkipAction[] = [
      { label: opened ? '繼續閱讀' : '開始閱讀', to: '/morning', note: null },
      { label: '繼續跟讀', to: '/shadow', note: null },
    ];
    return (
      <Shell eyebrow={eyebrow} title="早上還沒完成">
        <p className={styles['body']}>{CATEGORY_NAMES[plan.actualCategory]}</p>
        <p className={styles['body']}>{SKIPPED_NOTE}</p>
        {opened ? null : <p className={styles['body']}>要先開始閱讀，早上才算有進入。</p>}
        <Segments states={states} />
        <SkipActions actions={actions.filter((_, i) => states[i] === 'skipped')} />
      </Shell>
    );
  }
  // 第 1 步已完成或已跳過、第 2 步還沒做：焦點卡往後移到第 2 步，不退回第 1 步（AC-T47-10、`home.md` §2.1）。
  const readingDone = states[0] !== 'next';
  const aside = minutes('morning');
  if (readingDone) {
    return (
      <Shell eyebrow={eyebrow} aside={aside} title={`第 2 步：${names[1] ?? ''}`}>
        <p className={styles['body']}>共 5 句</p>
        <Segments states={states} />
        <PrimaryLink to="/shadow" label="繼續跟讀" />
      </Shell>
    );
  }
  const category: NewsCategory = plan.actualCategory;
  return (
    <Shell eyebrow={eyebrow} aside={aside} title={`第 1 步：${names[0] ?? ''}`}>
      <p className={styles['body']}>{CATEGORY_NAMES[category]}</p>
      <Segments states={states} />
      <PrimaryLink to="/morning" label={slotOpened('morning', p.events) ? '繼續閱讀' : '開始閱讀'} />
    </Shell>
  );
}

function NoonCard({ p, list }: { readonly p: FocusProps; readonly list: NoonList }) {
  const eyebrow = eyebrowOf('noon', p.start);
  const n = list.cardIds.length;
  const done = stepStates('noon', p.events)[0] === 'done';
  if (done) {
    return (
      <Shell eyebrow={eyebrow} title="中午完成了">
        <p className={styles['body']}>{n === 0 ? '0／0 張・今天只有 0 張' : `${String(n)}／${String(n)} 張答完`}</p>
        <Segments states={['done']} />
      </Shell>
    );
  }
  const answered = Math.min(p.stats.answered ?? 0, n);
  const collected = p.stats.collected;
  return (
    <Shell eyebrow={eyebrow} aside={minutes('noon')} title={`複習 ${String(n)} 張字卡`}>
      <SimplifiedNote reason={list.noonFallbackReason} />
      {n === FULL_DAY ? (
        collected === null ? null : (
          <p className={styles['body']}>{`到期舊卡 ${String(n - collected)}、新卡 ${String(collected)}`}</p>
        )
      ) : (
        <p className={styles['body']}>{`今天只有 ${String(n)} 張`}</p>
      )}
      <p className={styles['progress']}>{`${String(answered)}／${String(n)} 張`}</p>
      <Segments states={['next']} />
      <PrimaryLink to="/noon" label={answered === 0 ? '開始複習' : '繼續複習'} />
    </Shell>
  );
}

/** 晚上三步的入口（`home.md` §4）：`to` 為 null＝目的頁還沒上線（停用並顯示說明句）。 */
type EveningAction = { readonly label: string; readonly to: string | null; readonly note: string | null };

const eveningActions = (diagnosisTo: string): readonly EveningAction[] => [
  { label: '開始錄音', to: '/evening', note: null },
  { label: '看診斷', to: diagnosisTo, note: null },
  { label: '開始跟讀', to: null, note: NOT_OPEN.retell },
];

function EveningCard({ p, plan }: { readonly p: FocusProps; readonly plan: ReadyPlan }) {
  const eyebrow = eyebrowOf('evening', p.start);
  const states = stepStates('evening', p.events);
  const names = STEP_NAMES.evening;
  const eveningAll = eveningActions(p.diagnosisTo ?? '/evening');
  const eveningDone = states.every((s) => s === 'done');
  const morningStates = stepStates('morning', p.events);
  const allDone = eveningDone && morningStates.every((s) => s === 'done') && stepStates('noon', p.events)[0] === 'done';
  if (allDone) {
    const n = p.frozen?.cardIds.length ?? 0;
    return (
      <Shell eyebrow={eyebrow} title="今天三段都完成了">
        <p className={styles['body']}>
          {`早上 ${String(morningStates.length)}／${String(morningStates.length)} 步、中午 ${String(n)}／${String(n)} 張、晚上 ${String(states.length)}／${String(states.length)} 步。`}
        </p>
        <Segments states={states} />
      </Shell>
    );
  }
  if (plan.tonightQuestion === null) {
    return (
      <Shell eyebrow={eyebrow} title="今晚還沒有題目">
        <div className={styles['actions']}>
          <Link to="/settings#resume" className={styles['btn']}>
            上傳履歷
          </Link>
        </div>
      </Shell>
    );
  }
  if (eveningDone) {
    return (
      <Shell eyebrow={eyebrow} title="晚上完成了">
        <p className={styles['body']}>{names.join('、')}。</p>
        <Segments states={states} />
      </Shell>
    );
  }
  if (isUnfinished(states)) {
    const actions = eveningAll.filter((_, i) => states[i] === 'skipped');
    return (
      <Shell eyebrow={eyebrow} title="晚上還沒完成">
        <p className={styles['question']}>{plan.tonightQuestion.text}</p>
        {plan.tonightQuestion.citedExperience === null ? null : (
          <p className={styles['body']}>{`題目引用你的履歷：${plan.tonightQuestion.citedExperience}`}</p>
        )}
        <p className={styles['body']}>{SKIPPED_NOTE}</p>
        {slotOpened('evening', p.events) ? null : <p className={styles['body']}>要先開始錄音，今晚才算有進入。</p>}
        <Segments states={states} />
        <SkipActions actions={actions} />
      </Shell>
    );
  }
  const index = Math.max(0, states.findIndex((s) => s === 'next'));
  const action = eveningAll[index];
  return (
    <Shell eyebrow={eyebrow} aside={minutes('evening')} title={index === 0 ? '第 1 步：錄音回答' : `第 ${String(index + 1)} 步：${names[index] ?? ''}`}>
      <p className={styles['question']}>{plan.tonightQuestion.text}</p>
      {plan.tonightQuestion.citedExperience === null ? null : (
        <p className={styles['body']}>{`題目引用你的履歷：${plan.tonightQuestion.citedExperience}`}</p>
      )}
      <Segments states={states} />
      {action === undefined ? null : action.to === null ? (
        <DisabledAction label={action.label} note={action.note ?? ''} />
      ) : (
        <PrimaryLink to={action.to} label={action.label} />
      )}
    </Shell>
  );
}

export function FocusCard(p: FocusProps) {
  // 中午名單已凍結：中午時段永遠是複習卡，不管計畫狀態（`home.md` §2.3 組合表）。
  if (p.slot === 'noon' && p.frozen !== null) return <NoonCard p={p} list={p.frozen} />;
  if (p.plan !== null) {
    switch (p.slot) {
      case 'morning':
        return <MorningCard p={p} plan={p.plan} />;
      case 'noon':
        return p.frozen === null ? <PrepCard p={p} /> : <NoonCard p={p} list={p.frozen} />;
      case 'evening':
        return <EveningCard p={p} plan={p.plan} />;
      default: {
        const unreachable: never = p.slot;
        return unreachable;
      }
    }
  }
  if (p.slot === 'noon' && p.noonCard !== null) {
    return <NoonListCard state={p.noonCard} eyebrow={eyebrowOf('noon', p.start)} onRetry={p.onRetryNoon} />;
  }
  return <PrepCard p={p} />;
}
