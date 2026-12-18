// 結果頁的讀取（T-042b）：無稿重答的命中、打卡、連續天數、Mastered、里程碑。失敗各自降級，不擋命中結果。
import { useCallback, useEffect, useRef, useState } from 'react';
import { SLOTS, SLOT_STEPS } from '@english-coach/contracts';
import type { AnswerId, AppError, CheckinRecord, ChunkHitEntry, PlanDate, ProviderId, Slot, SttModelId } from '@english-coach/contracts';
import { addDays, daysBetween, streakDays, toTaipeiPlanDate } from '@english-coach/domain';
import type { ApiClient } from '../../api/client';

/** M2 刻度（PRD §3 M2；ARCHITECTURE §4.16.4）。 */
export const M2_MILESTONES = [15, 60] as const;
export type M2Milestone = (typeof M2_MILESTONES)[number];

export type ChunkResultView = {
  /** 順序照伺服器回來的 `hits`。 */
  readonly hits: readonly ChunkHitEntry[];
  /** 每個 `full` 1 分（ADR-011）。 */
  readonly score: number;
  readonly targetCount: number;
  readonly sttProvider: ProviderId | null;
};

export type ChunkState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly view: ChunkResultView }
  /** 沒有這一列、不是本人的或不是無稿重答。 */
  | { readonly kind: 'missing' }
  | { readonly kind: 'error'; readonly error: AppError };

async function resolveChunkState(client: ApiClient, answerId: AnswerId): Promise<ChunkState> {
  const stored = await client.readEveningChunkResult(answerId);
  if (!stored.ok) return { kind: 'error', error: stored.error };
  if (stored.value === null) return { kind: 'missing' };
  const { hits, targetCount, fullHitCount, sttProvider } = stored.value;
  if (hits !== null && targetCount !== null && fullHitCount !== null) {
    return { kind: 'ready', view: { hits, score: fullHitCount, targetCount, sttProvider } };
  }
  const computed = await client.chunksEveningAnswer(answerId);
  if (!computed.ok) return { kind: 'error', error: computed.error };
  return { kind: 'ready', view: { hits: computed.value.hits, score: computed.value.score, targetCount: computed.value.targetCount, sttProvider } };
}

/** 先讀這一列已存的命中；還沒算過才呼叫 `chunksEveningAnswer`。 */
export function useChunkResult(client: ApiClient, answerId: AnswerId | null): { readonly state: ChunkState; readonly reload: () => void } {
  const [state, setState] = useState<ChunkState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (answerId === null) return undefined;
    let cancelled = false;
    const settle = (next: ChunkState): void => {
      if (!cancelled) setState(next);
    };
    setState({ kind: 'loading' });
    void resolveChunkState(client, answerId).then(settle);
    return () => {
      cancelled = true;
    };
  }, [client, answerId, attempt]);
  const reload = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);
  return { state, reload };
}

/** 這次命中的 Reviewing 卡升到 Mastered 的語塊：命中 `full`、評的時候是 Reviewing、現在是 Mastered。 */
export async function loadPromoted(client: ApiClient, today: PlanDate, hits: readonly ChunkHitEntry[]): Promise<readonly string[]> {
  const sources = await client.listEveningHintSources(today);
  if (!sources.ok) return [];
  const full = new Set(hits.filter((h) => h.level === 'full').map((h) => h.target.trim().toLowerCase()));
  return sources.value.reviewedToday
    .filter((c) => c.state === 'reviewing' && sources.value.states.get(c.cardId) === 'mastered' && full.has(c.chunk.trim().toLowerCase()))
    .map((c) => c.chunk);
}

/** 從今天往回，以 60 天為一段讀到連續中斷為止。 */
async function loadStreak(client: ApiClient, today: PlanDate): Promise<number | null> {
  let events: readonly CheckinRecord[] = [];
  let to = today;
  for (let segment = 0; segment < 20; segment += 1) {
    const from = addDays(to, -59);
    if (!from.ok) break;
    const rows = await client.listCheckinsBetween(from.value, to);
    if (!rows.ok) return null;
    events = [...events, ...rows.value];
    const covered = daysBetween(from.value, today) + 1;
    const days = streakDays(events, today);
    const todayCounts = SLOTS.every((slot) => events.some((e) => e.planDate === today && e.slot === slot && e.status === 'opened'));
    if (days < (todayCounts ? covered : covered - 1)) break;
    const next = addDays(from.value, -1);
    if (!next.ok) break;
    to = next.value;
  }
  return streakDays(events, today);
}

export type ResultSide = {
  readonly settled: boolean;
  readonly events: readonly CheckinRecord[] | null;
  readonly streak: number | null;
  readonly mastered: number | null;
  readonly promoted: readonly string[];
  /** 中午張數（`noon_prepared_at` 凍結的 `card_ids`）；讀不到是 `null`。 */
  readonly noonCount: number | null;
  readonly milestone: M2Milestone | null;
  readonly sttModel: SttModelId | null;
  readonly sttSettingsProvider: ProviderId | null;
};

const EMPTY: ResultSide = { settled: false, events: null, streak: null, mastered: null, promoted: [], noonCount: null, milestone: null, sttModel: null, sttSettingsProvider: null };

/**
 * 命中結果顯示之後才執行：先送 `evening`／`no_script`／`completed` 一次（失敗不擋），再讀其餘資料。
 * 里程碑：`n ≥ t` 且 `t` 不在 `m2_seen`；顯示最高的那個，並把所有沒出現過的刻度一次送出（失敗不擋，下次再顯示）。
 */
export function useResultSide(client: ApiClient, view: ChunkResultView | null): ResultSide {
  const [side, setSide] = useState<ResultSide>(EMPTY);
  // 打卡與里程碑送出各只做一次（開發模式的 effect 會跑兩遍）：第二遍等同一個 Promise。
  const checkinSent = useRef<Promise<unknown> | null>(null);
  const milestoneSent = useRef(false);
  useEffect(() => {
    if (view === null) return undefined;
    const today = toTaipeiPlanDate(new Date());
    if (!today.ok) return undefined;
    const date = today.value;
    let cancelled = false;
    checkinSent.current ??= client.checkin({ planDate: date, slot: 'evening', step: 'no_script', status: 'completed' }).catch(() => undefined);
    void checkinSent.current
      .then(() =>
        Promise.all([
          client.listCheckins(date),
          loadStreak(client, date),
          client.countCardsByState(),
          client.getSettings(),
          client.noonCardCounts(date, date),
          loadPromoted(client, date, view.hits),
        ]),
      )
      .then(([events, streak, counts, settings, noon, promoted]) => {
        if (cancelled) return;
        const mastered = counts.ok ? counts.value.mastered : null;
        const seen: readonly number[] = settings.ok ? settings.value.settings.ui.m2_seen : [];
        const unseen = mastered === null || !settings.ok ? [] : M2_MILESTONES.filter((t) => mastered >= t && !seen.includes(t));
        if (unseen.length > 0 && !milestoneSent.current) {
          milestoneSent.current = true;
          void client.saveSettings({ ui: { m2_seen: unseen } }).catch(() => undefined);
        }
        setSide({
          settled: true,
          events: events.ok ? events.value : null,
          streak,
          mastered,
          promoted,
          noonCount: noon.ok ? (noon.value.get(date) ?? null) : null,
          milestone: unseen.at(-1) ?? null,
          sttModel: settings.ok ? settings.value.settings.stt.model : null,
          sttSettingsProvider: settings.ok ? settings.value.settings.stt.provider : null,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [client, view]);
  return side;
}

export type SlotLook = 'done' | 'skipped' | 'none';

const stepsOf = (slot: Slot): readonly string[] => SLOT_STEPS[slot];

/** 完成＝每一步都有 `completed`；有進入（opened 或任一步有紀錄）但未全完成＝`skipped`（畫面「有跳過」）；其他＝`none`。 */
export function slotLook(slot: Slot, events: readonly CheckinRecord[]): SlotLook {
  const mine = events.filter((e) => e.slot === slot);
  if (stepsOf(slot).every((step) => mine.some((e) => e.step === step && e.status === 'completed'))) return 'done';
  return mine.length > 0 ? 'skipped' : 'none';
}

/** 該時段被跳過（有 `skipped`、沒有 `completed`）的步驟。 */
export function skippedSteps(slot: Slot, events: readonly CheckinRecord[]): readonly string[] {
  const mine = events.filter((e) => e.slot === slot);
  return stepsOf(slot).filter((step) => mine.some((e) => e.step === step && e.status === 'skipped') && !mine.some((e) => e.step === step && e.status === 'completed'));
}

export type TodayAllDone = 'done' | 'opened' | 'other';

/** 三段都完成＝`done`；三段都進入過但有一段沒全完成＝`opened`；其他＝`other`。 */
export function dayLook(events: readonly CheckinRecord[]): TodayAllDone {
  const looks = SLOTS.map((slot) => slotLook(slot, events));
  if (looks.every((l) => l === 'done')) return 'done';
  const opened = SLOTS.every((slot) => events.some((e) => e.slot === slot && e.status === 'opened'));
  return opened ? 'opened' : 'other';
}
