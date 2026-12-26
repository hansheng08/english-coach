import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router';
import type { CardId, CardState, PlanFailure } from '@english-coach/contracts';
import { selectEveningHintChunks } from '@english-coach/domain';
import { useApi } from '../../api';
import type { ApiClient } from '../../api/client';
import { PlanLoading } from '../../ui/LoadState';
import { AccountMenu } from '../../ui/AccountMenu';
import { MicIcon, StopIcon } from '../../ui/icons';
import { MicHelp } from '../../ui/MicHelp';
import { planFailureMessage } from '../../ui/error-messages';
import { browserEveningDeps } from './EveningRecorder';
import type { EveningBrowserDeps } from './EveningRecorder';
import {
  AFTER_SUBMIT_STEPS,
  ANSWER_TIPS,
  CARD_STATE_NAMES,
  CITED_NONE,
  CITED_NONE_LINK,
  clock,
  MIC_HELP_NOTE,
  MIC_NOT_FOUND,
  MIC_UNAVAILABLE,
  RECOMMENDED_LENGTH,
} from './EveningMessages';
import styles from './Evening.module.css';
import { initialPlanState, startPlanFlow } from './EveningPlan';
import { EveningRetryCard, EveningRetryUsage } from './EveningRetryCard';
import type { RetryInfo } from './EveningRetry';
import type { PlanFlow, PlanFlowState, ReadyPlan } from './EveningPlan';
import { useEveningSession } from './EveningSession';
import type { EveningSession } from './EveningSession';

/** 電腦（≥ 900px）：控制列在面板內；手機：底部固定列（DESIGN §2）。 */
const WIDE_MIN_PX = 900;
const MAX_MS = 180_000;
const SUGGESTED_MS = 120_000;

function usePlan(): { readonly state: PlanFlowState; readonly retry: () => void } {
  const { client } = useApi();
  const [state, setState] = useState<PlanFlowState>(initialPlanState);
  const flowRef = useRef<PlanFlow | null>(null);
  useEffect(() => {
    setState(initialPlanState());
    const flow = startPlanFlow(client, setState);
    flowRef.current = flow;
    return () => {
      flow.cancel();
      flowRef.current = null;
    };
  }, [client]);
  const retry = useCallback(() => {
    flowRef.current?.retry();
  }, []);
  return { state, retry };
}

function useIsWide(): boolean {
  const [wide, setWide] = useState(() => window.innerWidth >= WIDE_MIN_PX);
  useEffect(() => {
    const onResize = (): void => {
      setWide(window.innerWidth >= WIDE_MIN_PX);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return wide;
}

type Hint = { readonly cardId: CardId; readonly chunk: string; readonly state: CardState };

/** 今天複習過的 3 個語塊（ARCHITECTURE §4.5）；讀不到就當成沒有（提示不擋作答）。 */
function useHints(client: ApiClient, planDate: ReadyPlan['planDate']): readonly Hint[] | null {
  const [hints, setHints] = useState<readonly Hint[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void client.listEveningHintSources(planDate).then((r) => {
      if (cancelled) return;
      if (!r.ok) {
        setHints([]);
        return;
      }
      const { reviewedToday, reviewingFallback, states } = r.value;
      const picks = selectEveningHintChunks(reviewedToday, reviewingFallback);
      setHints(
        picks.map((p) => ({
          cardId: p.cardId,
          chunk: p.chunk,
          state: states.get(p.cardId) ?? reviewedToday.find((c) => c.cardId === p.cardId)?.state ?? 'reviewing',
        })),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [client, planDate]);
  return hints;
}

/** `null`＝還在讀。 */
function useHasResume(client: ApiClient): boolean | null {
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void client.getResume().then((r) => {
      if (!cancelled) setHas(r.ok ? r.value !== null : null);
    });
    return () => {
      cancelled = true;
    };
  }, [client]);
  return has;
}

function HintList({ hints }: { readonly hints: readonly Hint[] | null }) {
  if (hints === null || hints.length === 0) return null;
  return (
    <section className={styles['card']} aria-labelledby="evening-hints">
      <h2 id="evening-hints" className={styles['h']}>
        今天複習過的語塊
      </h2>
      <ul className={styles['list']}>
        {hints.map((h) => (
          <li key={h.cardId} className={styles['hint']}>
            <span lang="en">{h.chunk}</span>
            <span className={styles['state']}>
              <span className={styles['shape']} data-state={h.state} aria-hidden="true" />
              {CARD_STATE_NAMES[h.state]}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Rail({ hints, usage }: { readonly hints: readonly Hint[] | null; readonly usage: RetryInfo | null }) {
  return (
    <aside className={styles['rail']} aria-label="提示">
      {usage === null ? null : <EveningRetryUsage info={usage} />}
      <HintList hints={hints} />
      <section className={styles['card']} aria-labelledby="evening-tips">
        <h2 id="evening-tips" className={styles['h']}>
          回答前提示
        </h2>
        <ul className={styles['tips']}>
          {ANSWER_TIPS.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      </section>
      <section className={styles['card']} aria-labelledby="evening-after">
        <h2 id="evening-after" className={styles['h']}>
          送出後
        </h2>
        <ol className={styles['tips']}>
          {AFTER_SUBMIT_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>
    </aside>
  );
}

function Segments() {
  return (
    <ol className={styles['segs']} aria-hidden="true">
      <li className={styles['seg']} data-state="next" />
      <li className={styles['seg']} data-state="todo" />
      <li className={styles['seg']} data-state="todo" />
    </ol>
  );
}

function RecordingPanel({ session, fixed }: { readonly session: EveningSession; readonly fixed: boolean }) {
  const capturedMs = session.recState.kind === 'recording' || session.recState.kind === 'limit' ? session.recState.capturedMs : 0;
  const ratio = Math.min(1, capturedMs / MAX_MS);
  const barRef = useRef<HTMLDivElement>(null);
  // 手機：量出固定列的高度，頁面底部留出同樣的空間，最後一個內容才不會被蓋住。
  useEffect(() => {
    const bar = barRef.current;
    const cols = bar?.closest('[data-bar]');
    if (bar === null || !(cols instanceof HTMLElement)) return undefined;
    const apply = (): void => {
      cols.style.setProperty('--evening-bar-h', `${String(bar.offsetHeight)}px`);
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(apply);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      cols.style.removeProperty('--evening-bar-h');
    };
  }, [fixed]);
  return (
    <section className={styles['panel']} aria-label="錄音中">
      <p className={styles['rec']}>
        <span className={styles['recDot']} aria-hidden="true" />
        錄音中
      </p>
      <p className={styles['timer']} role="timer" aria-label="錄音時間">
        {clock(capturedMs)}
      </p>
      <div
        className={styles['track']}
        role="progressbar"
        aria-label="錄音進度（到 3:00）"
        aria-valuemin={0}
        aria-valuemax={MAX_MS / 1000}
        aria-valuenow={Math.floor(capturedMs / 1000)}
        aria-valuetext={`${clock(capturedMs)}，建議 2:00，最長 3:00`}
      >
        <div className={styles['fill']} style={{ transform: `scaleX(${String(ratio)})` }} />
      </div>
      <div className={styles['scale']} aria-hidden="true">
        <span className={styles['tickStart']}>0:00</span>
        <span className={styles['tick']} style={{ left: `${String((SUGGESTED_MS / MAX_MS) * 100)}%` }}>
          2:00
        </span>
        <span className={styles['tickEnd']}>3:00</span>
      </div>
      <div ref={barRef} className={styles['bar']} data-fixed={fixed ? 'true' : 'false'}>
        <button type="button" className={styles['btn2']} onClick={session.restart}>
          重新開始
        </button>
        <button type="button" className={styles['btn']} onClick={session.stop}>
          <StopIcon />
          停止後送出
        </button>
      </div>
    </section>
  );
}

function Prep({ state, onRetry }: { readonly state: PlanFlowState; readonly onRetry: () => void }) {
  if (state.kind === 'failed' || state.kind === 'retrying') {
    const failure: PlanFailure = state.failure;
    return (
      <section className={styles['prep']}>
        <h1 className={styles['question']}>今天的素材沒備好</h1>
        <p role="alert">{planFailureMessage(failure, new Date(), null)}</p>
        {state.kind === 'retrying' ? (
          <button type="button" className={styles['btn']} disabled aria-busy="true">
            重試中…
          </button>
        ) : (
          <button type="button" className={styles['btn']} onClick={onRetry}>
            重試
          </button>
        )}
      </section>
    );
  }
  return (
    <section className={styles['prep']} aria-busy="true">
      <h1 className={styles['question']}>今天的素材還在準備</h1>
      <p>每天 05:00 自動備料。今天的新聞、跟讀句和今晚題目還沒好，好了這裡會換成第一步。</p>
      <p role="status">會自動再檢查（每 5 秒一次，最多等 3 分鐘）；還沒好就顯示原因和『重試』。</p>
    </section>
  );
}

function Runner({ plan, deps }: { readonly plan: ReadyPlan; readonly deps: EveningBrowserDeps }) {
  const { client } = useApi();
  const { planDate, tonightQuestion: question } = plan;
  const wide = useIsWide();
  const hints = useHints(client, planDate);
  const hasResume = useHasResume(client);

  // 打開作答頁就算晚上「進入」（AC-26）：畫出題目後送 1 次，同一次掛載不重送；失敗不擋作答。
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void client.checkin({ planDate, slot: 'evening', step: 'slot', status: 'opened' }).then(
      () => undefined,
      () => undefined,
    );
  }, [client, planDate]);

  if (question === null) return <Navigate to="/" replace />;
  return <Screen client={client} deps={deps} planDate={planDate} question={question} hints={hints} hasResume={hasResume} wide={wide} />;
}

function Screen({
  client,
  deps,
  planDate,
  question,
  hints,
  hasResume,
  wide,
}: {
  readonly client: ApiClient;
  readonly deps: EveningBrowserDeps;
  readonly planDate: ReadyPlan['planDate'];
  readonly question: NonNullable<ReadyPlan['tonightQuestion']>;
  readonly hints: readonly Hint[] | null;
  readonly hasResume: boolean | null;
  readonly wide: boolean;
}) {
  const session = useEveningSession({ client, deps, planDate, questionId: question.id, capNtd: null });
  const { phase, recState, mic } = session;
  const recording = recState.kind === 'recording' || recState.kind === 'limit';
  const starting = recState.kind === 'starting';
  const showStart = phase.kind === 'ready' && !recording;
  const cited =
    hasResume === false ? (
      <p className={styles['cited']}>
        {CITED_NONE}
        <Link to="/resume" className={styles['citedLink']}>
          {CITED_NONE_LINK}
        </Link>
      </p>
    ) : question.citedExperience === null ? null : (
      <p className={styles['cited']}>{`引用你的履歷：${question.citedExperience}`}</p>
    );
  const fixedBar = recording && !wide;
  return (
    <div className={styles['cols']} data-bar={fixedBar ? 'true' : 'false'}>
      <div className={styles['mainCol']}>
        <section className={styles['hero']} aria-labelledby="evening-question">
          <p className={styles['eyebrow']}>今晚</p>
          <h1 id="evening-question" className={styles['question']}>
            {question.text}
          </h1>
          {cited}
          <Segments />
          {showStart ? (
            <>
              <button type="button" className={styles['btn']} onClick={session.start} disabled={starting} aria-busy={starting ? 'true' : undefined}>
                <MicIcon />
                開始錄音
              </button>
              <p className={styles['note']}>{RECOMMENDED_LENGTH}</p>
              {mic === 'denied' ? <MicHelp note={MIC_HELP_NOTE} className={styles['micTrigger'] ?? ''} /> : null}
              {mic === 'not_found' ? (
                <p className={styles['micMsg']} role="alert">
                  {MIC_NOT_FOUND}
                </p>
              ) : null}
              {mic === 'unavailable' ? (
                <p className={styles['micMsg']} role="alert">
                  {MIC_UNAVAILABLE}
                </p>
              ) : null}
            </>
          ) : null}
        </section>
        {recording ? <RecordingPanel session={session} fixed={fixedBar} /> : null}
        {phase.kind === 'sending' ? (
          <section className={styles['sending']} aria-busy="true">
            <h2 className={styles['h']}>送出中</h2>
            <p role="status" className={styles['note']}>
              {AFTER_SUBMIT_STEPS[0]}
            </p>
            <button type="button" className={styles['btn2']} disabled aria-busy="true">
              送出中…
            </button>
          </section>
        ) : null}
        {phase.kind === 'transcribed' ? (
          <section className={styles['sending']} aria-labelledby="evening-transcript">
            <h2 id="evening-transcript" className={styles['h']}>
              逐字稿
            </h2>
            <p lang="en" className={styles['transcript']}>
              {phase.transcript}
            </p>
            <Link to={`/evening/diagnosis/${phase.answerId}`} className={styles['primary']}>
              看診斷
            </Link>
          </section>
        ) : null}
        {phase.kind === 'error' ? (
          <EveningRetryCard view={phase.view} info={phase.retry} durationMs={phase.durationMs} retrying={phase.retrying} onRetry={session.retry} />
        ) : null}
      </div>
      <Rail hints={hints} usage={phase.kind === 'error' ? phase.retry : null} />
    </div>
  );
}

/** `deps` 只給測試換掉瀏覽器物件（麥克風、MediaRecorder、IndexedDB、計時器）；正式環境不傳。 */
export function EveningPage({ deps }: { readonly deps?: EveningBrowserDeps } = {}) {
  const plan = usePlan();
  const browserDeps = useMemo(() => deps ?? browserEveningDeps(), [deps]);
  const { state } = plan;
  if (state.kind === 'ready' && state.plan.tonightQuestion === null) return <Navigate to="/" replace />;
  return (
    <div className={styles['page']}>
      <header className={styles['top']}>
        <Link to="/" className={styles['back']} aria-label="返回今天">
          <span aria-hidden="true">← </span>
          今天
        </Link>
        <span className={styles['step']}>晚上｜第 1 步，共 3 步</span>
        <AccountMenu />
      </header>
      <main>
        {state.kind === 'ready' ? (
          <Runner plan={state.plan} deps={browserDeps} />
        ) : state.kind === 'checking' ? <PlanLoading /> : (
          <Prep state={state} onRetry={plan.retry} />
        )}
      </main>
    </div>
  );
}
