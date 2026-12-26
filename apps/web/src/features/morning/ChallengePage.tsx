import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router';
import type { NewsChunk, SettingsResponse } from '@english-coach/contracts';
import { useApi } from '../../api';
import type { RecorderDeps } from '../../audio/recorder';
import { AccountMenu } from '../../ui/AccountMenu';
import { PlanLoading } from '../../ui/LoadState';
import styles from './Challenge.module.css';
import { ChallengeSentence } from './ChallengeSentence';
import { useChallengeRecorder } from './ChallengeRecorder';
import { coreChunkOf, sentenceLabel } from './ChallengeState';
import { PrepCard } from './PrepCard';
import { initialPlanState, startPlanFlow } from './planFlow';
import type { PlanFlow, PlanFlowState, ReadyPlan } from './planFlow';
import { WIDE_MIN_PX } from './selection';
import { browserShadowDeps } from './shadow-session';
import type { ShadowDeps } from './shadow-session';
import { useShadowSession } from './useShadowSession';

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

/** 電腦（≥ 900px）：操作列在焦點卡下；手機：底部固定列。 */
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

const noop = (): void => undefined;

/** 送出就算，失敗不擋、不顯示（下次進頁面走完時再補）。 */
function fireAndForget(p: Promise<unknown> | undefined): void {
  if (p !== undefined) void p.then(() => undefined, () => undefined);
}

function Runner({ plan, shadow, recorder: recorderDeps }: { readonly plan: ReadyPlan; readonly shadow: ShadowDeps | undefined; readonly recorder: RecorderDeps | undefined }) {
  const { client } = useApi();
  const items = plan.shadowItems;
  const total = items.length;
  const { sentences, chunks } = plan.article;
  const shadowDeps = useRef<ShadowDeps>(shadow ?? browserShadowDeps()).current;
  const wide = useIsWide();
  const [index, setIndex] = useState(0);
  const [passed, setPassed] = useState<ReadonlySet<number>>(() => new Set());

  const cores = useMemo(() => items.map((item) => coreChunkOf(item, sentences, chunks)), [items, sentences, chunks]);
  // 跟唸列要的語塊：每一句一個（名稱是核心語塊或句首），進度只在這一頁的記憶體。
  const sayChunks = useMemo<readonly NewsChunk[]>(
    () => items.map((item, i) => ({ chunk: sentenceLabel(item, cores[i] ?? null), meaning_zh: '', sentence_index: i })),
    [items, cores],
  );
  const { session, view } = useShadowSession({ client, chunks: sayChunks, sentences: items.map((i) => i.text), deps: shadowDeps, onAllDone: noop });
  const { recorder, state: recState } = useChallengeRecorder(recorderDeps);

  const onPassed = useCallback(() => {
    setPassed((prev) => (prev.has(index) ? prev : new Set(prev).add(index)));
  }, [index]);
  const onNext = useCallback(() => {
    setIndex((i) => i + 1);
  }, []);

  // 5 句都過關：早上第 2 步打卡，只送 1 次；失敗不擋。
  const sent = useRef(false);
  const { planDate } = plan;
  useEffect(() => {
    if (total === 0 || passed.size < total || sent.current) return;
    sent.current = true;
    fireAndForget(client.checkin({ planDate, slot: 'morning', step: 'shadowing', status: 'completed' }));
  }, [client, planDate, passed, total]);

  const item = items[index];
  if (item === undefined) return null;
  return (
    <ChallengeSentence
      key={index}
      index={index}
      total={total}
      item={item}
      core={cores[index] ?? null}
      planDate={planDate}
      wide={wide}
      shadowDeps={shadowDeps}
      session={session}
      view={view}
      sayChunks={sayChunks}
      recorder={recorder}
      recState={recState}
      onPassed={onPassed}
      onNext={onNext}
    />
  );
}

/** `shadow`、`recorder` 只給測試換掉瀏覽器物件（播放器、麥克風、計時器、錄音）；正式環境不傳。 */
export function ChallengePage({ shadow, recorder }: { readonly shadow?: ShadowDeps; readonly recorder?: RecorderDeps } = {}) {
  const { client } = useApi();
  const plan = usePlan();
  const [settings, setSettings] = useState<SettingsResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    void client.getSettings().then((r) => {
      if (!cancelled) setSettings(r.ok ? r.value : null);
    });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const { state } = plan;
  if (state.kind === 'ready' && state.plan.shadowItems.length === 0) return <Navigate to="/" replace />;
  return (
    <div className={styles['page']}>
      <header className={styles['top']}>
        <Link to="/" className={styles['back']} aria-label="返回今天">
          <span aria-hidden="true">← </span>
          今天
        </Link>
        <span className={styles['step']}>早上｜第 2 步，共 2 步</span>
        <AccountMenu />
      </header>
      <main className={styles['main']}>
        {state.kind === 'ready' ? (
          <Runner plan={state.plan} shadow={shadow} recorder={recorder} />
        ) : state.kind === 'checking' ? (
          <PlanLoading />
        ) : (
          <PrepCard
            eyebrow={null}
            state={
              state.kind === 'failed' || state.kind === 'retrying'
                ? { kind: 'failed', failure: state.failure, retrying: state.kind === 'retrying' }
                : { kind: 'pending' }
            }
            noonFrozen={false}
            capNtd={settings?.settings.monthly_paid_cap_ntd ?? null}
            onRetry={plan.retry}
          />
        )}
      </main>
    </div>
  );
}
