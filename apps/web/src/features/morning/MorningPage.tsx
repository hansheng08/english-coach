import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { stripBreaks } from '@english-coach/contracts';
import type { NewsCategory, SettingsResponse } from '@english-coach/contracts';
import { slotAt, taipeiMinuteOfDay } from '@english-coach/domain';
import { useApi } from '../../api';
import { preloadTts } from '../../api/tts-cache';
import { AccountMenu } from '../../ui/AccountMenu';
import { PlanLoading } from '../../ui/LoadState';
import { fallbackReasonMessage } from '../../ui/error-messages';
import { slotEyebrow } from '../../ui/noon-list';
import { ChunkSheet } from './ChunkSheet';
import { LookupPanel } from './LookupPanel';
import styles from './Morning.module.css';
import { PrepCard } from './PrepCard';
import { PrepMetaLine } from './PrepMetaLine';
import { initialPlanState, startPlanFlow } from './planFlow';
import type { PlanFlow, PlanFlowState, ReadyPlan } from './planFlow';
import { Pips, SayBar, ShadowActionsContext } from './SayBar';
import { ShadowGuide } from './ShadowGuide';
import { WIDE_MIN_PX } from './selection';
import { SHADOW_TARGET, currentChunk } from './shadow-session';
import type { ShadowDeps } from './shadow-session';
import { monthDay, piecesOf } from './text';
import { useSelectionTarget } from './useSelectionTarget';
import { useShadowSession } from './useShadowSession';

/** 類別名稱（`ARCHITECTURE` §11.2）。 */
const CATEGORY_NAMES: Readonly<Record<NewsCategory, string>> = { ai: 'AI', software: '軟體工程', semiconductor: '半導體產業' };

/** 中英文交界補一個空格（「AI 和軟體工程」）。 */
const spaceCjkLatin = (s: string): string => s.replace(/([一-鿿])([A-Za-z])/gu, '$1 $2').replace(/([A-Za-z])([一-鿿])/gu, '$1 $2');

/** 「今天輪到 {planned}，{skipped 用「和」連接}{兩類以上加「都」}沒有新文章，改用 {actual}」。 */
function skipExplanation(plan: ReadyPlan): string {
  const skipped = plan.categorySkipped.map((c) => CATEGORY_NAMES[c]).join('和');
  const all = plan.categorySkipped.length >= 2 ? '都' : '';
  return spaceCjkLatin(`今天輪到${CATEGORY_NAMES[plan.plannedCategory]}，${skipped}${all}沒有新文章，改用${CATEGORY_NAMES[plan.actualCategory]}`);
}

/** 送出就算，失敗不擋閱讀、不顯示錯誤、不重試。 */
function fireAndForget(p: Promise<unknown> | undefined): void {
  if (p !== undefined) void p.then(() => undefined, () => undefined);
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

/** 改用舊文章時：說明框的標題要用 `published_at` 的台北日期；讀不到就只寫「今天沒有新文章」。 */
function FallbackNote({ plan }: { readonly plan: ReadyPlan }) {
  const { client } = useApi();
  const [title, setTitle] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void client.getArticlePublishedAt(plan.article.id).then((r) => {
      if (cancelled) return;
      const md = r.ok ? monthDay(r.value) : null;
      setTitle(md === null ? '今天沒有新文章' : `今天沒有新文章，這是 ${md} 的文章`);
    });
    return () => {
      cancelled = true;
    };
  }, [client, plan.article.id]);
  if (title === null) return null;
  return (
    <div className={styles['softNote']} role="note">
      <p className={styles['softTitle']}>{title}</p>
      <p className={styles['softBody']}>
        {plan.fallbackReason === null
          ? 'AI、軟體工程、半導體產業三類今天都沒有新文章，改用最近一篇還沒讀過的文章。'
          : fallbackReasonMessage(plan.fallbackReason)}
      </p>
    </div>
  );
}

/** 電腦（≥ 900px）才有 rail 的跟唸卡；手機是底部列。同一時間只畫其中一個。 */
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

function Reader({ plan, shadow, autoListen }: { readonly plan: ReadyPlan; readonly shadow: ShadowDeps | undefined; readonly autoListen: boolean }) {
  const { client } = useApi();
  const [open, setOpen] = useState<number | null>(null);
  const sent = useRef<string | null>(null);

  // 畫出文章後：早上第一步 `opened` 與 `read_at` 各送一次（同一次掛載不重送）；失敗都不擋閱讀。
  useEffect(() => {
    if (sent.current === plan.article.id) return;
    sent.current = plan.article.id;
    fireAndForget(client.checkin({ planDate: plan.planDate, slot: 'morning', step: 'slot', status: 'opened' }));
    fireAndForget(client.markArticleRead(plan.article.id));
  }, [client, plan]);

  const { article } = plan;
  const { chunks } = article;
  const opened = open === null ? undefined : chunks[open];
  const wide = useIsWide();

  // 跟唸（`morning.md` 增補 §4、§6）：5 個語塊都計滿（含手動 +1）才送一次早上第 1 步 `reading` completed；失敗不顯示。
  const { planDate } = plan;
  const onAllDone = useCallback(() => {
    fireAndForget(client.checkin({ planDate, slot: 'morning', step: 'reading', status: 'completed' }));
  }, [client, planDate]);
  // 計畫 `ready` 後背景預載 5 個語塊句子的語音（與按播放時同一個來源：`stripBreaks` 後的句子文字）；離開頁面或快取清空時取消，失敗靜默。
  useEffect(() => {
    const texts = chunks.flatMap((c) => {
      const sentence = article.sentences[c.sentence_index];
      return sentence === undefined ? [] : [stripBreaks(sentence)];
    });
    return preloadTts(client, texts);
  }, [client, chunks, article.sentences]);
  const { session, view } = useShadowSession({ client, chunks, sentences: article.sentences, deps: shadow, onAllDone, autoListen });
  const current = currentChunk(view.counts, view.active);
  const doneCount = view.counts.filter((c) => c >= SHADOW_TARGET).length;

  // 關閉 sheet、換語塊都先停播並釋放麥克風。
  const close = useCallback(() => {
    session.stop();
    setOpen(null);
  }, [session]);
  const openChunk = useCallback(
    (i: number) => {
      session.stop();
      setOpen(i);
    },
    [session],
  );

  // 正在播或聽的整句：文章裡加 `.speaking`，不在畫面上時捲到中間（減少動態時直接跳）。
  const speaking = view.active !== null && (view.phase === 'playing' || view.phase === 'listening') ? chunks[view.active]?.sentence_index : undefined;

  // 已收錄（新建或重複）的語塊：實線底線、清單加「已收錄」。反白的任意詞句不在文中留標記。
  const [collected, setCollected] = useState<ReadonlySet<string>>(() => new Set());
  const markCollected = useCallback((chunk: string) => {
    setCollected((prev) => new Set(prev).add(chunk.toLowerCase()));
  }, []);
  const isCollected = (chunk: string): boolean => collected.has(chunk.toLowerCase());

  // 反白後的查詢（觸控＝底部查詢列、滑鼠＝小卡）。語塊 sheet 開著時不處理。
  const layoutRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const holdRef = useRef(false);
  const { target, dismiss } = useSelectionTarget({
    enabled: open === null,
    textRef,
    layoutRef,
    sentences: article.sentences,
    chunks,
    holdRef,
  });
  const closePanel = useCallback(() => {
    dismiss(true);
  }, [dismiss]);
  const hasTarget = target !== null;
  useEffect(() => {
    if (!hasTarget) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') dismiss(true);
    };
    // 收錄卡不自動消失：點收錄卡以外的地方才收。
    const onDown = (e: Event): void => {
      if (!holdRef.current || !(e.target instanceof Node) || panelRef.current?.contains(e.target) === true) return;
      // 按「手動 +1」不收收錄卡（AC-T28-16）。
      const el = e.target instanceof Element ? e.target : e.target.parentElement;
      if (el?.closest('[data-say="plus"]') != null) return;
      dismiss(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [hasTarget, dismiss]);

  useEffect(() => {
    if (speaking === undefined) return;
    const el = textRef.current?.querySelector(`[data-sentence="${String(speaking)}"]`);
    if (!(el instanceof HTMLElement) || typeof el.scrollIntoView !== 'function') return;
    const r = el.getBoundingClientRect();
    if (r.top >= 0 && r.bottom <= window.innerHeight) return;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }, [speaking]);

  // 收錄卡（收錄成功後的那張）：按播放時自動收起；觸控時它浮在跟唸列上方，查詢列（還沒收錄）出現時跟唸列暫時收起。
  const [settledId, setSettledId] = useState<number | null>(null);
  const settled = target !== null && settledId === target.id;
  const lookupBarUp = target !== null && target.touch && opened === undefined;
  const hideSayBar = lookupBarUp && !settled;
  const onPanelCollected = useCallback(
    (chunk: string) => {
      markCollected(chunk);
      if (target !== null) setSettledId(target.id);
    },
    [markCollected, target],
  );
  const play = (i: number): void => {
    if (settled) dismiss(true);
    session.play(i);
  };
  const sayTall = view.phase === 'failed' || (view.phase === 'idle' && view.mic !== 'unknown' && view.mic !== 'ok');
  // 跟唸列變高時（麥克風說明、失敗原因句），把它的實際高度寫成 `--say-h`，收錄卡抬到它上方（D-1）。
  const barUp = !wide && opened === undefined && !hideSayBar;
  useEffect(() => {
    const layout = layoutRef.current;
    const bar = layout?.querySelector('[data-phase]');
    if (layout == null || !(bar instanceof HTMLElement) || !sayTall || !barUp || typeof ResizeObserver === 'undefined') return undefined;
    const sync = (): void => {
      layout.style.setProperty('--say-h', `${String(bar.getBoundingClientRect().height)}px`);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(bar);
    return () => {
      ro.disconnect();
      layout.style.removeProperty('--say-h');
    };
  }, [sayTall, barUp]);
  const sayHandlers = { onPlay: play, onStop: session.stop, onPlus: session.addManual };
  // 「開始跟唸」「唸完了」經 context 給底部列、電腦 rail 與語塊 sheet 裡的跟唸列（sheet 的屬性不變）。
  const shadowActions = useMemo(() => ({ onStart: session.startShadow, onFinish: session.finishShadow }), [session]);

  return (
    <ShadowActionsContext value={shadowActions}>
    <div ref={layoutRef} className={styles['layout']} data-lifted={lookupBarUp && settled ? 'true' : undefined} data-say-tall={sayTall ? 'true' : undefined}>
      <article className={styles['article']}>
        <div className={styles['chips']}>
          <span className={styles['chip']}>{CATEGORY_NAMES[plan.actualCategory]}</span>
        </div>
        {plan.isFallbackArticle || plan.fallbackReason !== null ? (
          <FallbackNote plan={plan} />
        ) : plan.categorySkipped.length > 0 ? (
          <p className={styles['skip']}>{skipExplanation(plan)}</p>
        ) : null}
        <ShadowGuide />
        <a className={styles['source']} href={article.originalUrl} target="_blank" rel="noopener noreferrer">
          {`原文：${article.sourceName}`}
        </a>
        <p ref={textRef} className={styles['text']} lang="en">
          {article.sentences.map((sentence, i) => (
            <span key={i} data-sentence={i} className={speaking === i ? styles['speaking'] : undefined} data-speaking={speaking === i ? 'true' : undefined}>
              {i === 0 ? '' : ' '}
              {piecesOf(sentence, i, chunks).map((piece, k) =>
                piece.chunkIndex === null ? (
                  <span key={k}>{piece.text}</span>
                ) : (
                  <button
                    key={k}
                    type="button"
                    className={isCollected(chunks[piece.chunkIndex]?.chunk ?? '') ? `${styles['chunk'] ?? ''} ${styles['got'] ?? ''}` : styles['chunk']}
                    onClick={() => {
                      if (piece.chunkIndex !== null) openChunk(piece.chunkIndex);
                    }}
                  >
                    {piece.text}
                  </button>
                ),
              )}
            </span>
          ))}
        </p>
        <PrepMetaLine meta={plan.meta} />
      </article>
      <div className={styles['rail']}>
        {wide && opened === undefined ? <SayBar variant="panel" view={view} chunks={chunks} {...sayHandlers} /> : null}
        <aside aria-label="語塊" className={styles['railList']}>
          <p className={styles['progress']}>{`跟唸進度 ${String(doneCount)}／${String(chunks.length)} 句`}</p>
          <ul className={styles['chunkList']}>
          {chunks.map((c, i) => (
            <li key={i} className={styles['chunkItem']} data-current={i === current ? 'true' : undefined}>
              <button
                type="button"
                className={styles['chunkRow']}
                onClick={() => {
                  openChunk(i);
                }}
              >
                <span className={styles['chunkText']}>{c.chunk}</span>
                <span className={styles['chunkMeaning']}>{c.meaning_zh}</span>
                {isCollected(c.chunk) ? <span className={styles['chunkGot']}>已收錄</span> : null}
              </button>
              <span className={styles['rowPips']}>
                <Pips count={view.counts[i] ?? 0} />
              </span>
            </li>
          ))}
          </ul>
        </aside>
      </div>
      {target === null || opened !== undefined ? null : (
        <LookupPanel key={target.id} target={target} holdRef={holdRef} panelRef={panelRef} onCollected={onPanelCollected} onClose={closePanel} />
      )}
      {!wide && opened === undefined && !hideSayBar ? <SayBar variant="bar" view={view} chunks={chunks} {...sayHandlers} /> : null}
      {opened === undefined || open === null ? null : (
        <ChunkSheet
          key={open}
          chunk={opened}
          index={open}
          chunks={chunks}
          sentences={article.sentences}
          say={{ view, ...sayHandlers }}
          onClose={close}
          onCollected={markCollected}
        />
      )}
    </div>
    </ShadowActionsContext>
  );
}

/** `shadow` 只給測試換掉瀏覽器物件（播放器、麥克風、計時器、更新提示）；正式環境不傳。 */
export function MorningPage({ shadow }: { readonly shadow?: ShadowDeps } = {}) {
  const { client } = useApi();
  const plan = usePlan();
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [noonFrozen, setNoonFrozen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void client.getSettings().then((r) => {
      if (!cancelled) setSettings(r.ok ? r.value : null);
    });
    return () => {
      cancelled = true;
    };
  }, [client]);

  // 計畫沒備好時，只檢查一次中午名單是否已凍結（不重算）：決定要不要寫「中午的字卡複習不需要今天的素材」。
  const notReady = plan.state.kind === 'pending' || plan.state.kind === 'failed' || plan.state.kind === 'retrying';
  useEffect(() => {
    if (!notReady) return undefined;
    let cancelled = false;
    void client.noonToday(false).then((r) => {
      if (!cancelled) setNoonFrozen(r.ok && r.value.status === 'ready');
    });
    return () => {
      cancelled = true;
    };
  }, [client, notReady]);

  const now = useMemo(() => new Date(), []);
  const eyebrow =
    settings === null ? null : slotEyebrow(slotAt(taipeiMinuteOfDay(now), settings.slotStart), settings.slotStart);
  const state = plan.state;
  return (
    <div className={styles['page']}>
      <header className={styles['top']}>
        <Link to="/" className={styles['back']} aria-label="返回今天">
          <span aria-hidden="true">← </span>
          今天
        </Link>
        <span className={styles['step']}>早上｜第 1 步，共 2 步</span>
        <AccountMenu />
      </header>
      <main className={styles['main']}>
        {state.kind === 'ready' ? (
          <Reader plan={state.plan} shadow={shadow} autoListen={settings?.settings.ui.shadow_auto_listen ?? false} />
        ) : state.kind === 'checking' ? (
          <PlanLoading />
        ) : (
          <PrepCard
            eyebrow={eyebrow}
            state={
              state.kind === 'failed' || state.kind === 'retrying'
                ? { kind: 'failed', failure: state.failure, retrying: state.kind === 'retrying' }
                : { kind: 'pending' }
            }
            noonFrozen={noonFrozen}
            capNtd={settings?.settings.monthly_paid_cap_ntd ?? null}
            onRetry={plan.retry}
          />
        )}
      </main>
    </div>
  );
}
