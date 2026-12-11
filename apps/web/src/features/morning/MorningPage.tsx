import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { NewsCategory, SettingsResponse } from '@english-coach/contracts';
import { slotAt, taipeiMinuteOfDay } from '@english-coach/domain';
import { useApi } from '../../api';
import { AccountMenu } from '../../ui/AccountMenu';
import { slotEyebrow } from '../../ui/noon-list';
import { ChunkSheet } from './ChunkSheet';
import { LookupPanel } from './LookupPanel';
import styles from './Morning.module.css';
import { PrepCard } from './PrepCard';
import { startPlanFlow } from './planFlow';
import type { PlanFlow, PlanFlowState, ReadyPlan } from './planFlow';
import { monthDay, piecesOf } from './text';
import { useSelectionTarget } from './useSelectionTarget';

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
  const [state, setState] = useState<PlanFlowState>({ kind: 'checking' });
  const flowRef = useRef<PlanFlow | null>(null);
  useEffect(() => {
    setState({ kind: 'checking' });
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
    <div className={styles['softNote']}>
      <p className={styles['softTitle']}>{title}</p>
      <p className={styles['softBody']}>AI、軟體工程、半導體產業三類今天都沒有新文章，改用最近一篇還沒讀過的文章。</p>
    </div>
  );
}

function Reader({ plan }: { readonly plan: ReadyPlan }) {
  const { client } = useApi();
  const [open, setOpen] = useState<number | null>(null);
  const sent = useRef<string | null>(null);

  // 畫出文章後：早上第一步 `opened` 與 `read_at` 各送一次（同一次掛載不重送）；失敗都不擋閱讀。
  useEffect(() => {
    if (sent.current === plan.article.id) return;
    sent.current = plan.article.id;
    fireAndForget(client.checkin?.({ planDate: plan.planDate, slot: 'morning', step: 'slot', status: 'opened' }));
    fireAndForget(client.markArticleRead(plan.article.id));
  }, [client, plan]);

  const close = useCallback(() => {
    setOpen(null);
  }, []);
  const { article } = plan;
  const { chunks } = article;
  const opened = open === null ? undefined : chunks[open];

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
      if (holdRef.current && e.target instanceof Node && panelRef.current?.contains(e.target) !== true) dismiss(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [hasTarget, dismiss]);

  return (
    <div ref={layoutRef} className={styles['layout']}>
      <article className={styles['article']}>
        <div className={styles['chips']}>
          <span className={styles['chip']}>{CATEGORY_NAMES[plan.actualCategory]}</span>
        </div>
        {plan.isFallbackArticle ? (
          <FallbackNote plan={plan} />
        ) : plan.categorySkipped.length > 0 ? (
          <p className={styles['skip']}>{skipExplanation(plan)}</p>
        ) : null}
        <a className={styles['source']} href={article.originalUrl} target="_blank" rel="noopener noreferrer">
          {`原文：${article.sourceName}`}
        </a>
        <p ref={textRef} className={styles['text']} lang="en">
          {article.sentences.map((sentence, i) => (
            <span key={i} data-sentence={i}>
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
                      setOpen(piece.chunkIndex);
                    }}
                  >
                    {piece.text}
                  </button>
                ),
              )}
            </span>
          ))}
        </p>
      </article>
      <aside className={styles['rail']} aria-label="語塊">
        <ul className={styles['chunkList']}>
          {chunks.map((c, i) => (
            <li key={i}>
              <button
                type="button"
                className={styles['chunkRow']}
                onClick={() => {
                  setOpen(i);
                }}
              >
                <span className={styles['chunkText']}>{c.chunk}</span>
                <span className={styles['chunkMeaning']}>{c.meaning_zh}</span>
                {isCollected(c.chunk) ? <span className={styles['chunkGot']}>已收錄</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </aside>
      {target === null || opened !== undefined ? null : (
        <LookupPanel key={target.id} target={target} holdRef={holdRef} panelRef={panelRef} onCollected={markCollected} onClose={closePanel} />
      )}
      {opened === undefined ? null : (
        <ChunkSheet key={open} chunk={opened} sentences={article.sentences} onClose={close} onCollected={markCollected} />
      )}
    </div>
  );
}

export function MorningPage() {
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
          <Reader plan={state.plan} />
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
