import { createContext, useContext } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';
import type { NewsChunk } from '@english-coach/contracts';
import { AlertIcon, CheckIcon, MicIcon, MicOffIcon, PlayIcon, SpeakerIcon, StopIcon } from '../../ui/icons';
import { MicHelp } from '../../ui/MicHelp';
import styles from './Say.module.css';
import { SHADOW_TARGET, currentChunk } from './shadow-session';
import type { SayPhase, ShadowResult, ShadowView } from './shadow-session';
import { micHasHelp, micNotice, voiceFailureMessage, voiceNeedsSettings } from './voice-failure';

/** 麥克風說明裡早上的情境一句（`errors.md` §4）。 */
const MORNING_MIC_NOTE = '不開麥克風也能完成早上：每唸完一遍，按「手動 +1」。';

/**
 * 「開始跟唸」「唸完了」的動作（T-072）。閱讀頁用 context 提供；沒有提供時（挑戰頁，播完照舊自動聽）不顯示這兩顆按鈕。
 */
export type ShadowActions = { readonly onStart: () => void; readonly onFinish: () => void };
export const ShadowActionsContext = createContext<ShadowActions | null>(null);

/** 收音結束後的文字反饋（AC-T72-6）。 */
export function feedbackText(result: ShadowResult): string {
  if (result.kind === 'missed') return '沒有收到聲音，請再試一次';
  return result.completed
    ? `✓ 這句完成（${String(SHADOW_TARGET)} / ${String(SHADOW_TARGET)}）`
    : `✓ 已收到第 ${String(result.count)} 遍（${String(result.count)} / ${String(SHADOW_TARGET)}）`;
}

/** 跟唸列的三種位置：手機底部列、電腦 rail 的卡、語塊 sheet 裡（`morning.md` 增補 §4）。 */
export type SayVariant = 'bar' | 'panel' | 'sheet';

/** 兩顆圓點（●○）：只給視覺，次數用文字。 */
export function Pips({ count }: { readonly count: number }) {
  return (
    <span className={styles['pips']} aria-hidden="true" data-count={count}>
      {Array.from({ length: SHADOW_TARGET }, (_, i) => (
        <span key={i} className={i < count ? `${styles['pip'] ?? ''} ${styles['pipOn'] ?? ''}` : styles['pip']} />
      ))}
    </span>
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

function Segments({ view }: { readonly view: ShadowView }) {
  return (
    <div className={styles['segs']} aria-hidden="true">
      {view.counts.map((c, i) => (
        <span key={i} className={c >= SHADOW_TARGET ? `${styles['seg'] ?? ''} ${styles['segOn'] ?? ''}` : styles['seg']} />
      ))}
    </div>
  );
}

/** 播放中（墨色，由左往右）與聆聽中（金色，由右往左）的 3px 細線；其他狀態只留空位，列高不跳動。 */
function Line({ phase, view }: { readonly phase: SayPhase; readonly view: ShadowView }) {
  if (phase === 'playing') {
    const style: CSSProperties = { animationDuration: `${String(view.durationMs)}ms` };
    return <span key="playing" className={`${styles['fill'] ?? ''} ${styles['fillPlay'] ?? ''}`} style={style} data-line="playing" />;
  }
  if (phase === 'listening') {
    const style: CSSProperties = { animationDuration: `${String(view.limitMs)}ms` };
    return <span key={`listening-${String(view.epoch)}`} className={`${styles['fill'] ?? ''} ${styles['fillListen'] ?? ''}`} style={style} data-line="listening" />;
  }
  return null;
}

type Status = { readonly icon: ReactNode; readonly text: ReactNode };

function statusOf(phase: SayPhase, name: string, order: number, view: ShadowView): Status {
  switch (phase) {
    case 'idle':
      return { icon: null, text: `第 ${String(order)} 句・${name}` };
    case 'loading':
      return { icon: <Dots />, text: '語音載入中…' };
    case 'playing':
      return { icon: <SpeakerIcon />, text: `播放中・第 ${String(order)} 句・${name}` };
    case 'ready':
      return { icon: <MicIcon />, text: `輪到你了，按「開始跟唸」・第 ${String(order)} 句・${name}` };
    case 'listening':
      return {
        icon: (
          <span className={styles['listen']}>
            <MicIcon />
            <span
              className={styles['level']}
              role="meter"
              aria-label="音量"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(view.level * 100)}
              data-level={view.level.toFixed(2)}
            >
              <span className={styles['levelFill']} style={{ transform: `scaleX(${view.level.toFixed(3)})` }} />
            </span>
          </span>
        ),
        text: (
          <>
            正在聽，跟著唸一遍
            <span className={styles['name']}>{name}</span>
          </>
        ),
      };
    case 'missed':
      return { icon: null, text: '沒有聽到聲音。再播一次，或唸完按「手動 +1」。' };
    case 'completed':
      return {
        icon: (
          <span className={styles['good']}>
            <CheckIcon />
          </span>
        ),
        text: `${name} 跟唸完成 ${String(SHADOW_TARGET)}／${String(SHADOW_TARGET)}`,
      };
    case 'failed': {
      const voice = view.voice;
      return {
        icon: (
          <span className={styles['bad']}>
            <AlertIcon />
          </span>
        ),
        text: (
          <>
            這句的語音沒有載入。
            {voice === null ? null : <span className={styles['reason']}>{voiceFailureMessage(voice.error, voice.offline)}</span>}
            {voice !== null && voiceNeedsSettings(voice.error) ? (
              <Link to="/settings#providers" className={styles['link']}>
                到設定
              </Link>
            ) : null}
            <span className={styles['name']}>{`第 ${String(order)} 句・${name}`}</span>
          </>
        ),
      };
    }
    default: {
      const unreachable: never = phase;
      return unreachable;
    }
  }
}

/** 麥克風要不到時，待播狀態換成這一行（斜線圖示＋一句話＋說明入口＋小字句名）。 */
function micStatus(view: ShadowView, name: string, order: number): Status | null {
  const notice = micNotice(view.mic);
  if (notice === null) return null;
  return {
    icon: <MicOffIcon />,
    text: (
      <>
        {notice}
        {micHasHelp(view.mic) ? <MicHelp note={MORNING_MIC_NOTE} className={styles['link'] ?? ''} /> : null}
        <span className={styles['name']}>{`第 ${String(order)} 句・${name}`}</span>
      </>
    ),
  };
}

/**
 * 跟唸列 `.saybar`：五段進度（只有手機底部列）→ 狀態列 → 細線 → 動作列（主按鈕＋「手動 +1」）。
 * 狀態只換文字、細線與按鈕內容，列高不變。
 */
export function SayBar({
  variant,
  view,
  chunks,
  index,
  onPlay,
  onStop,
  onPlus,
}: {
  readonly variant: SayVariant;
  readonly view: ShadowView;
  readonly chunks: readonly NewsChunk[];
  /** `sheet`：這個 sheet 的語塊。 */
  readonly index?: number;
  readonly onPlay: (index: number) => void;
  readonly onStop: () => void;
  readonly onPlus: (index: number) => void;
}) {
  const isSheet = variant === 'sheet';
  const idx = isSheet ? (index ?? 0) : view.phase !== 'idle' && view.active !== null ? view.active : currentChunk(view.counts, view.active);
  // 「這句計滿」期間狀態列仍顯示剛計滿那句；按鈕改作用在下一個沒計滿的語塊（沒有就維持原句）。
  const act = !isSheet && view.phase === 'completed' ? (currentChunk(view.counts, view.active) ?? idx) : idx;
  const actFull = act !== null && (view.counts[act] ?? 0) >= SHADOW_TARGET;
  const actName = act === null ? '' : (chunks[act]?.chunk ?? '');
  const actN = act === null ? SHADOW_TARGET : (view.counts[act] ?? 0);
  const finished = !isSheet && idx === null;
  const phase: SayPhase = isSheet && view.active !== idx ? 'idle' : view.phase;
  const name = idx === null ? '' : (chunks[idx]?.chunk ?? '');
  const n = idx === null ? SHADOW_TARGET : (view.counts[idx] ?? 0);
  const full = n >= SHADOW_TARGET;

  const status: Status = finished
    ? {
        icon: (
          <span className={styles['good']}>
            <CheckIcon />
          </span>
        ),
        text: `${String(chunks.length)} 句都跟唸 ${String(SHADOW_TARGET)} 遍了，早上第 1 步完成。`,
      }
    : ((phase === 'idle' ? micStatus(view, name, (idx ?? 0) + 1) : null) ?? statusOf(phase, name, (idx ?? 0) + 1, view));

  const actions = useContext(ShadowActionsContext);
  const busy = phase === 'loading' || phase === 'playing' || phase === 'listening';
  const playLabel = phase === 'failed' ? '再試一次' : isSheet ? '播放整句' : phase === 'missed' || phase === 'ready' ? '再播一次' : '播放下一句';
  const stopButton = (
    <button
      type="button"
      className={phase === 'listening' && actions !== null ? `${styles['primary'] ?? ''} ${styles['secondary'] ?? ''} ${styles['compact'] ?? ''}` : styles['primary']}
      aria-label={phase === 'listening' ? '停止聆聽' : '停止播放'}
      onClick={onStop}
    >
      <StopIcon />
      <span>停止</span>
    </button>
  );
  const primary = finished ? (
    <Link to="/" className={styles['primary']}>
      回今天
    </Link>
  ) : phase === 'listening' && actions !== null ? (
    <>
      <button type="button" className={styles['primary']} data-say="finish" onClick={actions.onFinish}>
        <CheckIcon />
        <span>唸完了</span>
      </button>
      {stopButton}
    </>
  ) : busy ? (
    stopButton
  ) : phase === 'ready' && actions !== null && act !== null ? (
    <>
      <button type="button" className={styles['primary']} data-say="start" onClick={actions.onStart}>
        <MicIcon />
        <span>開始跟唸</span>
      </button>
      <button
        type="button"
        className={`${styles['primary'] ?? ''} ${styles['secondary'] ?? ''} ${styles['compact'] ?? ''}`}
        onClick={() => {
          onPlay(act);
        }}
      >
        <PlayIcon />
        <span>再播一次</span>
      </button>
    </>
  ) : (
    <button
      type="button"
      className={isSheet ? `${styles['primary'] ?? ''} ${styles['secondary'] ?? ''}` : styles['primary']}
      onClick={() => {
        if (act !== null) onPlay(act);
      }}
    >
      {phase === 'failed' ? <span aria-hidden="true">↻</span> : <PlayIcon />}
      <span>{playLabel}</span>
    </button>
  );

  const plus =
    finished || act === null ? null : (
      <>
        <button
          type="button"
          className={styles['plus']}
          data-say="plus"
          aria-label={`手動 +1：${actName}，目前跟唸 ${String(actN)}／${String(SHADOW_TARGET)}`}
          aria-disabled={actFull ? 'true' : undefined}
          onClick={() => {
            if (!actFull) onPlus(act);
          }}
        >
          手動 <b>+1</b>
        </button>
      </>
    );

  return (
    <div className={`${styles['say'] ?? ''} ${styles[variant] ?? ''}`} data-phase={finished ? 'all-done' : phase}>
      {variant === 'bar' ? <Segments view={view} /> : null}
      <div className={styles['status']} data-say="status" {...(isSheet ? { 'aria-live': 'polite' as const } : { role: 'status' })}>
        {status.icon}
        <span className={styles['statusText']}>{status.text}</span>
        {finished ? null : (
          <span className={styles['count']}>
            <Pips count={n} />
            <span>{`${String(n)}／${String(SHADOW_TARGET)}`}</span>
          </span>
        )}
      </div>
      <div className={styles['line']}>
        <Line phase={phase} view={view} />
      </div>
      {view.result !== null && (!isSheet || view.active === idx) ? (
        <p className={styles['feedback']} role="status" data-say="feedback" data-result={view.result.kind}>
          {feedbackText(view.result)}
        </p>
      ) : null}
      <div className={styles['actions']}>
        {primary}
        {plus}
      </div>
      {isSheet && full ? <p className={styles['fullNote']}>這句已經 2／2</p> : null}
    </div>
  );
}
