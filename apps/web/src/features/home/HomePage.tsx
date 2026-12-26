import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { err, ok, SlotStartSchema } from '@english-coach/contracts';
import type { AppError, CheckinRecord, DailyPlan, PlanDate, PlanFailure, Result, SettingsResponse, Slot, SlotStep } from '@english-coach/contracts';
import { slotAt, taipeiMinuteOfDay, toTaipeiPlanDate } from '@english-coach/domain';
import { ApiProvider, useApi } from '../../api';
import { AccountMenu } from '../../ui/AccountMenu';
import { useNoonList } from '../../ui/noon-list';
import type { NoonList, NoonListCardState, NoonListState } from '../../ui/noon-list';
import { FocusCard } from './FocusCard';
import type { NoonStats } from './FocusCard';
import styles from './HomePage.module.css';
import { GREETINGS } from './labels';
import { initialPlanState, startPlanFlow } from './planFlow';
import type { PlanFlow, PlanFlowState } from './planFlow';
import { SlotPanels } from './SlotPanels';
import { StatsRail } from './StatsRail';
import type { NoonRowState } from './SlotPanels';

const DEFAULT_SLOT_START = SlotStartSchema.parse({});
const TICK_MS = 30_000;
const WEEKDAYS: Readonly<Record<string, string>> = { Sun: '日', Mon: '一', Tue: '二', Wed: '三', Thu: '四', Fri: '五', Sat: '六' };

/** 判定時段才讀現在時間；每 30 秒更新一次，讓跨過時段邊界時畫面跟著換。 */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => {
      setNow(new Date());
    }, TICK_MS);
    return () => {
      clearInterval(id);
    };
  }, []);
  return now;
}

/** 「週X M/D」（台北日期）。 */
function dateLabel(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', weekday: 'short', month: 'numeric', day: 'numeric' }).formatToParts(now);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `週${WEEKDAYS[part('weekday')] ?? ''} ${part('month')}/${part('day')}`;
}

type Loaded<T> = { readonly kind: 'loading' } | { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'error'; readonly error: AppError };

function useSettings(): { readonly state: Loaded<SettingsResponse>; readonly retry: () => void } {
  const { client } = useApi();
  const [state, setState] = useState<Loaded<SettingsResponse>>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    void client.getSettings().then((r) => {
      if (!cancelled) setState(r.ok ? { kind: 'ok', value: r.value } : { kind: 'error', error: r.error });
    });
    return () => {
      cancelled = true;
    };
  }, [client, attempt]);
  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);
  return { state, retry };
}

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

/** 今天的打卡；讀不到就當成沒有（首頁沒有這個錯誤的文案）。 */
function useCheckins(planDate: PlanDate | null): {
  readonly events: readonly CheckinRecord[];
  /** 送「跳過」（沒有 `planDate` 時是 `null`）；成功時先重讀打卡紀錄再回。 */
  readonly skip: ((slot: Slot, step: SlotStep) => Promise<Result<null, AppError>>) | null;
} {
  const { client } = useApi();
  const [events, setEvents] = useState<readonly CheckinRecord[]>([]);
  useEffect(() => {
    if (planDate === null) return undefined;
    let cancelled = false;
    void client.listCheckins(planDate).then((r) => {
      if (!cancelled) setEvents(r.ok ? r.value : []);
    });
    return () => {
      cancelled = true;
    };
  }, [client, planDate]);
  const { checkin } = client;
  const skip = useCallback(
    async (slot: Slot, step: SlotStep): Promise<Result<null, AppError>> => {
      if (planDate === null) return err({ kind: 'internal', message: 'checkin is not available' });
      const sent = await checkin({ planDate, slot, step, status: 'skipped' });
      if (!sent.ok) return sent;
      const fresh = await client.listCheckins(planDate);
      // 重讀失敗時，把這筆事件補進畫面（伺服器已寫入）。
      setEvents(fresh.ok ? fresh.value : (prev) => [...prev, { planDate, slot, step, status: 'skipped', recordedAt: new Date().toISOString() }]);
      return ok(null);
    },
    [checkin, client, planDate],
  );
  return { events, skip: planDate === null ? null : skip };
}

type EveningTargets = { readonly diagnosisTo: string; readonly retellTo: string; readonly retryStep: 0 | 1 | null };

/**
 * 晚上第 2、3 步的目的地：
 * 「看診斷」（T-039）當天有可看的首答（不是 `failed`）→ 診斷頁；「開始跟讀」（T-042a）只有首答 `diagnosed` → 跟讀頁；沒有或讀不到 → `/evening`。
 */
function useEveningTargets(planDate: PlanDate | null): EveningTargets {
  const { client } = useApi();
  const [targets, setTargets] = useState<EveningTargets>({ diagnosisTo: '/evening', retellTo: '/evening', retryStep: null });
  useEffect(() => {
    if (planDate === null) return undefined;
    let cancelled = false;
    void client.findEveningFirstAnswer(planDate).then((r) => {
      const answer = r.ok ? r.value : null;
      if (cancelled) return;
      setTargets({
        diagnosisTo: answer === null || answer.status === 'failed' ? '/evening' : `/evening/diagnosis/${answer.id}`,
        retellTo: answer?.status === 'diagnosed' ? `/evening/retell/${answer.id}` : '/evening',
        // 首答 failed：「待重送」標在失敗的那一步（診斷失敗標第 2 步，其餘標第 1 步），點了回到 `/evening` 的同一張錯誤卡。
        retryStep: answer?.status === 'failed' ? (answer.failure?.['step'] === 'diagnose' ? 1 : 0) : null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [client, planDate]);
  return targets;
}

/** 中午名單已凍結時：舊卡／新卡的張數（`collected`＝新卡）與今天已答的張數。 */
function useNoonStats(list: NoonList | null): NoonStats {
  const { client } = useApi();
  const [stats, setStats] = useState<NoonStats>({ collected: null, answered: null });
  useEffect(() => {
    setStats({ collected: null, answered: null });
    if (list === null) return undefined;
    let cancelled = false;
    /** 函式呼叫讓 TypeScript 不把 `cancelled` 在 await 之後還當成 false。 */
    const isCancelled = (): boolean => cancelled;
    const { listCards, listReviewedCardIds } = client;
    void (async () => {
      const cards = await listCards(list.cardIds);
      const reviewed = await listReviewedCardIds(list.planDate);
      if (isCancelled()) return;
      setStats({
        collected: cards.ok ? cards.value.filter((c) => c.schedule.state === 'collected').length : null,
        answered: reviewed.ok ? list.cardIds.filter((id) => reviewed.value.includes(id)).length : null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [client, list]);
  return stats;
}

/** 計畫不是 `ready` 時，給 `useNoonList` 的合成回應：它的流程第一步是 `planToday`，這裡直接回「沒備好」，讓它只檢查名單（`noonToday(false)`），不另外輪詢計畫。 */
function NoonScope({ enabled, planDate, children }: { readonly enabled: boolean; readonly planDate: PlanDate | null; readonly children: (noon: { readonly state: NoonListState; readonly retry: () => void }) => ReactNode }) {
  const runtime = useApi();
  const scoped = useMemo(() => {
    if (planDate === null) return runtime;
    const plan: Result<DailyPlan, AppError> = ok<DailyPlan>({
      status: 'failed',
      planDate,
      failure: {
        step: 'news',
        error: { kind: 'plan_not_ready', message: 'the plan is not ready', retryable: true },
        timeout_sec: null,
        failed_at: new Date().toISOString(),
      },
    });
    return { ...runtime, client: { ...runtime.client, planToday: () => Promise.resolve(plan) } };
  }, [runtime, planDate]);
  return (
    <ApiProvider runtime={scoped}>
      <NoonBridge enabled={enabled && planDate !== null}>{children}</NoonBridge>
    </ApiProvider>
  );
}

function NoonBridge({ enabled, children }: { readonly enabled: boolean; readonly children: (noon: { readonly state: NoonListState; readonly retry: () => void }) => ReactNode }) {
  const noon = useNoonList(enabled);
  return <>{children(noon)}</>;
}

function noonFailure(): PlanFailure {
  return {
    step: 'noon',
    error: { kind: 'plan_not_ready', message: 'the noon list is not ready', retryable: true },
    timeout_sec: null,
    failed_at: new Date().toISOString(),
  };
}

function View({
  now,
  planDate,
  plan,
  noon,
  onRetryPlan,
}: {
  readonly now: Date;
  readonly planDate: PlanDate | null;
  readonly plan: PlanFlowState;
  readonly noon: { readonly state: NoonListState; readonly retry: () => void };
  readonly onRetryPlan: () => void;
}) {
  const settings = useSettings();
  const { events, skip } = useCheckins(planDate);
  const start = settings.state.kind === 'ok' ? settings.state.value.slotStart : null;
  const slot: Slot = slotAt(taipeiMinuteOfDay(now), start ?? DEFAULT_SLOT_START);

  const frozen = useMemo<NoonList | null>(() => {
    if (plan.kind === 'ready') {
      const p = plan.plan;
      return { planDate: p.planDate, cardIds: p.cardIds, noonItems: p.noonItems, seedRemaining: p.seedRemaining, noonFallbackReason: p.noonFallbackReason };
    }
    return noon.state.kind === 'frozen' ? noon.state.list : null;
  }, [plan, noon.state]);
  const stats = useNoonStats(frozen);
  const { diagnosisTo, retellTo, retryStep } = useEveningTargets(planDate);

  const noonState = noon.state;
  const noonCard: NoonListCardState | null =
    noonState.kind === 'waiting' || noonState.kind === 'retrying' || noonState.kind === 'failed'
      ? noonState
      : noonState.kind === 'error'
        ? { kind: 'failed', failure: noonFailure() }
        : { kind: 'waiting' };
  // 第一次檢查還沒回來（`checking`）算計算中，同一張卡、同一列（`home.md` §2.3）。
  const noonRow: NoonRowState =
    frozen !== null ? 'ready' : noonState.kind === 'failed' || noonState.kind === 'error' ? 'missing' : 'preparing';

  const prep =
    plan.kind === 'ready'
      ? null
      : plan.kind === 'checking'
        ? ({ kind: 'loading' } as const)
        : plan.kind === 'failed' || plan.kind === 'retrying'
        ? ({ kind: 'failed', failure: plan.failure, retrying: plan.kind === 'retrying' } as const)
        : ({ kind: 'pending' } as const);

  return (
    <main className={styles['main']}>
      <p className={styles['date']}>{dateLabel(now)}</p>
      <h1 className={styles['title']}>{GREETINGS[slot]}</h1>
      <div className={styles['focus']}>
        <FocusCard
          slot={slot}
          start={start}
          events={events}
          capNtd={settings.state.kind === 'ok' ? settings.state.value.settings.monthly_paid_cap_ntd : null}
          prep={prep}
          plan={plan.kind === 'ready' ? plan.plan : null}
          frozen={frozen}
          noonCard={noonCard}
          stats={stats}
          onRetryPlan={onRetryPlan}
          onRetryNoon={noon.retry}
          diagnosisTo={diagnosisTo}
          retellTo={retellTo}
        />
      </div>
      <div className={styles['stats']}>
        <StatsRail planDate={planDate} />
      </div>
      <div className={styles['slots']}>
        <SlotPanels
          start={start}
          settingsError={settings.state.kind === 'error' ? settings.state.error : null}
          onRetrySettings={settings.retry}
          events={events}
          noonRow={noonRow}
          planReady={plan.kind === 'ready'}
          noonCount={frozen === null ? null : frozen.cardIds.length}
          onSkip={skip}
          diagnosisTo={diagnosisTo}
          retellTo={retellTo}
          eveningRetryStep={retryStep}
        />
      </div>
    </main>
  );
}

export function HomePage() {
  const now = useNow();
  const plan = usePlan();
  const planDate = useMemo(() => {
    const r = toTaipeiPlanDate(now);
    return r.ok ? r.value : null;
  }, [now]);
  return (
    <div className={styles['page']}>
      <header className={styles['top']}>
        <span className={styles['brand']}>English Coach</span>
        <AccountMenu />
      </header>
      <NoonScope enabled={plan.state.kind !== 'ready' && plan.state.kind !== 'checking'} planDate={planDate}>
        {(noon) => <View now={now} planDate={planDate} plan={plan.state} noon={noon} onRetryPlan={plan.retry} />}
      </NoonScope>
    </div>
  );
}
