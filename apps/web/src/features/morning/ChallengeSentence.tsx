import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { stripBreaks } from '@english-coach/contracts';
import type { AppError, NewsChunk, PlanDate, ShadowItem } from '@english-coach/contracts';
import { maskWords } from '@english-coach/domain';
import { useApi } from '../../api';
import { cachedTtsResolver } from '../../api/tts-cache';
import type { PlaySource } from '../../audio/player';
import type { Recorder, RecorderState } from '../../audio/recorder';
import { ErrorCard } from '../../ui/ErrorCard';
import { AlertIcon, MicIcon, MicOffIcon, StopIcon } from '../../ui/icons';
import { MicHelp } from '../../ui/MicHelp';
import styles from './Challenge.module.css';
import { ChallengeResult } from './ChallengeResult';
import {
  MIC_HELP_NOTE,
  MIC_RECORD_NOTICE,
  MIN_RECORDING_MS,
  clock,
  micFailureOf,
  micRecordHasHelp,
  retryAfterSecOf,
  scoringReason,
} from './ChallengeState';
import type { AttemptView } from './ChallengeState';
import { SayBar } from './SayBar';
import { SHADOW_TARGET } from './shadow-session';
import type { ShadowDeps, ShadowSession, ShadowView, VoiceFailure } from './shadow-session';
import { voiceFailureMessage, voiceNeedsSettings } from './voice-failure';

/** 原音的播放狀態：播 2 遍之後才開始跟唸。 */
type Original =
  | { readonly kind: 'loading' | 'playing' | 'done' }
  | { readonly kind: 'failed'; readonly failure: VoiceFailure };

const ORIGINAL_REPEAT = 2;

function SentenceText({ text, masked }: { readonly text: string; readonly masked: boolean }) {
  if (!masked) {
    return (
      <p className={styles['sentence']} lang="en">
        {text}
      </p>
    );
  }
  return (
    <p className={styles['sentence']} lang="en" data-masked-sentence="true">
      {maskWords(text).map((token, i) => (
        <span key={i}>
          {i === 0 ? '' : ' '}
          {token.masked ? (
            <span className={styles['mask']} data-masked="true" aria-hidden="true">
              {'_'.repeat(token.text.length)}
            </span>
          ) : (
            token.text
          )}
        </span>
      ))}
    </p>
  );
}

/** 手機底部固定列（變高時把實際高度寫成 `--challenge-bar-h`，內容的底部留白跟著它）；電腦在焦點卡下。 */
function ControlBar({ wide, tall, children }: { readonly wide: boolean; readonly tall?: boolean; readonly children: ReactNode }) {
  return (
    <div className={wide ? styles['barWide'] : styles['bar']} data-challenge-bar="true" data-tall={tall === true ? 'true' : undefined}>
      {children}
    </div>
  );
}

export type SentenceProps = {
  readonly index: number;
  readonly total: number;
  readonly item: ShadowItem;
  readonly core: NewsChunk | null;
  readonly planDate: PlanDate;
  readonly wide: boolean;
  readonly shadowDeps: ShadowDeps;
  readonly session: ShadowSession;
  readonly view: ShadowView;
  /** 跟唸列要的語塊清單（每句一個，名稱是句首或核心語塊）。 */
  readonly sayChunks: readonly NewsChunk[];
  readonly recorder: Recorder;
  readonly recState: RecorderState;
  readonly onPassed: () => void;
  readonly onNext: () => void;
};

/** 一句的完整流程：原音 2 遍 → 跟唸 2 次 → 遮字錄音 → 結果。以 `key={index}` 掛載，換句就重來。 */
export function ChallengeSentence(p: SentenceProps) {
  const { client } = useApi();
  const { index, total, item, core, session, view, recorder, recState } = p;
  const last = index + 1 >= total;
  const rootRef = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const wavRef = useRef<Uint8Array | null>(null);
  const busy = useRef(false);
  const [original, setOriginal] = useState<Original>({ kind: 'loading' });
  const [attempt, setAttempt] = useState<AttemptView>({ kind: 'ready' });
  const [tries, setTries] = useState(0);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // 原音：進到這一句自動播 2 遍（有 `tts_path` 走 signed URL，否則走 /tts）。
  const { tts_path: ttsPath, text } = item;
  const { shadowDeps, planDate, onPassed } = p;
  useEffect(() => {
    let cancelled = false;
    setOriginal({ kind: 'loading' });
    const player = shadowDeps.createPlayer(cachedTtsResolver(client));
    const off = player.subscribe((s) => {
      if (cancelled) return;
      if (s.kind === 'loading') setOriginal({ kind: 'loading' });
      else if (s.kind === 'playing') setOriginal({ kind: 'playing' });
    });
    const source: PlaySource = ttsPath === null ? { kind: 'text', text: stripBreaks(text) } : { kind: 'path', path: ttsPath };
    void player.play(source, { repeat: ORIGINAL_REPEAT }).then((r) => {
      if (cancelled) return;
      if (!r.ok) setOriginal({ kind: 'failed', failure: { error: r.error, offline: shadowDeps.isOnline?.() === false } });
      else if (r.value === 'ended') setOriginal({ kind: 'done' });
    });
    return () => {
      cancelled = true;
      off();
      player.stop();
    };
  }, [client, shadowDeps, ttsPath, text, tries]);

  const full = (view.counts[index] ?? 0) >= SHADOW_TARGET;
  useEffect(() => {
    if (full) session.stop(); // 計滿後收掉「跟唸完成」的計時與麥克風
  }, [full, session]);

  const stage: 'original' | 'say' | 'record' = original.kind === 'loading' || original.kind === 'playing' ? 'original' : full ? 'record' : 'say';

  // 底部列變高時，內容的底部留白跟著它的實際高度。
  const bar = stage !== 'original';
  useEffect(() => {
    const root = rootRef.current;
    const el = root?.querySelector('[data-challenge-bar], [data-phase]');
    if (root == null || !(el instanceof HTMLElement) || p.wide || typeof ResizeObserver === 'undefined') return undefined;
    const sync = (): void => {
      root.style.setProperty('--challenge-bar-h', `${String(el.getBoundingClientRect().height)}px`);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--challenge-bar-h');
    };
  }, [p.wide, stage, bar, attempt.kind]);

  const send = useCallback(
    async (wav: Uint8Array): Promise<void> => {
      setAttempt({ kind: 'sending' });
      const r = await client.submitShadowAttempt({ planDate, itemIndex: index, wav });
      if (!alive.current) return;
      if (r.ok) {
        setAttempt({ kind: 'result', result: r.value });
        if (r.value.passed) onPassed();
      } else {
        setAttempt({ kind: 'failed', error: r.error, settingsFailed: null });
      }
    },
    [client, index, planDate, onPassed],
  );

  const finish = useCallback(async (): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    const r = await recorder.stop();
    busy.current = false;
    if (!alive.current) return;
    if (!r.ok || r.value.durationMs < MIN_RECORDING_MS) {
      setAttempt({ kind: 'ready' }); // 太短或沒有錄到：不送出，回到可再錄
      return;
    }
    wavRef.current = r.value.wav;
    await send(r.value.wav);
  }, [recorder, send]);

  // 30 秒自動停（錄音器已停軌道，這裡只取 WAV 並送出）。
  const limited = recState.kind === 'limit';
  useEffect(() => {
    if (limited && attempt.kind === 'recording') void finish();
  }, [limited, attempt.kind, finish]);

  const begin = async (): Promise<void> => {
    if (attempt.kind === 'starting' || attempt.kind === 'recording' || attempt.kind === 'sending') return;
    wavRef.current = null;
    setAttempt({ kind: 'starting' }); // 每次按錄音都重新要一次權限
    const r = await recorder.start();
    if (!alive.current) return;
    if (!r.ok) {
      const reason = micFailureOf(r.error);
      setAttempt(reason === null ? { kind: 'ready' } : { kind: 'mic', reason });
      return;
    }
    setAttempt({ kind: 'recording' });
  };

  const redo = (): void => {
    if (attempt.kind === 'sending') return;
    recorder.cancel(); // 停止並釋放麥克風
    wavRef.current = null;
    setAttempt({ kind: 'ready' });
  };

  const resend = (): void => {
    const wav = wavRef.current;
    if (wav !== null && wait === 0) void send(wav);
  };

  // 「改用不評分」：先存設定，成功才用同一段錄音重送；存失敗就顯示原因、不重送。
  const unscored = async (error: AppError): Promise<void> => {
    const wav = wavRef.current;
    if (wav === null) return;
    setAttempt({ kind: 'sending' });
    const saved = await client.saveSettings({ pronunciation: { scoring: false } });
    if (!alive.current) return;
    if (!saved.ok) {
      setAttempt({ kind: 'failed', error, settingsFailed: scoringReason(saved.error) });
      return;
    }
    await send(wav);
  };

  // `rate_limited` 的倒數：結束前「重送」停用。
  const failedError = attempt.kind === 'failed' ? attempt.error : null;
  useEffect(() => {
    const sec = failedError === null ? null : retryAfterSecOf(failedError);
    setWait(sec ?? 0);
    if (sec === null || sec <= 0) return undefined;
    const id = window.setInterval(() => {
      setWait((w) => Math.max(0, w - 1));
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [failedError]);

  const failedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const button = Array.from(failedRef.current?.querySelectorAll('button') ?? []).find((b) => b.textContent.startsWith('重送'));
    if (button === undefined) return;
    button.disabled = wait > 0;
    button.setAttribute('aria-disabled', wait > 0 ? 'true' : 'false');
  }, [wait, attempt.kind]);

  const passed = attempt.kind === 'result' && attempt.result.passed;
  const elapsed = recState.kind === 'recording' || recState.kind === 'limit' ? recState.capturedMs : 0;
  const sayHandlers = { onPlay: session.play, onStop: session.stop, onPlus: session.addManual };

  const status =
    original.kind === 'loading' ? (
      <p className={styles['status']} role="status">
        語音載入中…
      </p>
    ) : original.kind === 'playing' ? (
      <p className={styles['status']} role="status">
        {`播放中・第 ${String(index + 1)} 句`}
      </p>
    ) : original.kind === 'failed' ? (
      <div className={styles['status']} role="status">
        <AlertIcon />
        <span>
          這句的語音沒有載入。
          <span className={styles['reason']}>{voiceFailureMessage(original.failure.error, original.failure.offline)}</span>
        </span>
        {voiceNeedsSettings(original.failure.error) ? (
          <Link to="/settings#providers" className={styles['link']}>
            到設定
          </Link>
        ) : null}
        <button
          type="button"
          className={styles['textBtn']}
          onClick={() => {
            setTries((n) => n + 1);
          }}
        >
          再試一次
        </button>
      </div>
    ) : null;

  const controls = ((): ReactNode => {
    if (stage === 'original') return null;
    if (stage === 'say') {
      return <SayBar variant={p.wide ? 'panel' : 'bar'} view={view} chunks={p.sayChunks} {...sayHandlers} />;
    }
    const redoBtn = (
      <button type="button" className={styles['secondary']} onClick={redo} aria-disabled={attempt.kind === 'sending' ? 'true' : undefined}>
        重錄
      </button>
    );
    switch (attempt.kind) {
      case 'ready':
      case 'starting':
        return (
          <ControlBar wide={p.wide}>
            <button
              type="button"
              className={styles['primary']}
              aria-busy={attempt.kind === 'starting' ? 'true' : undefined}
              onClick={() => {
                void begin();
              }}
            >
              <MicIcon />
              <span>開始錄音</span>
            </button>
          </ControlBar>
        );
      case 'mic':
        return (
          <ControlBar wide={p.wide} tall>
            <p className={styles['micNotice']} role="status">
              <MicOffIcon />
              <span>{MIC_RECORD_NOTICE}</span>
            </p>
            {micRecordHasHelp(attempt.reason) ? <MicHelp note={MIC_HELP_NOTE} className={styles['link'] ?? ''} /> : null}
            <button
              type="button"
              className={styles['primary']}
              onClick={() => {
                void begin();
              }}
            >
              <MicIcon />
              <span>開始錄音</span>
            </button>
          </ControlBar>
        );
      case 'recording':
        return (
          <ControlBar wide={p.wide} tall>
            <p className={styles['recording']} role="status">
              <span className={styles['recDot']} aria-hidden="true" />
              {`錄音中 ${clock(elapsed)}`}
            </p>
            <div className={styles['row']}>
              {redoBtn}
              <button
                type="button"
                className={styles['primary']}
                onClick={() => {
                  void finish();
                }}
              >
                <StopIcon />
                <span>停止</span>
              </button>
            </div>
          </ControlBar>
        );
      case 'sending':
        return (
          <ControlBar wide={p.wide}>
            <p className={styles['recording']} role="status" aria-busy="true">
              送出中…
            </p>
            <div className={styles['row']}>{redoBtn}</div>
          </ControlBar>
        );
      case 'failed':
        return (
          <ControlBar wide={p.wide}>
            <div className={styles['row']}>{redoBtn}</div>
          </ControlBar>
        );
      case 'result':
        return (
          <ControlBar wide={p.wide}>
            <div className={styles['row']}>
              {redoBtn}
              {passed && last ? (
                <Link to="/" className={styles['primary']}>
                  回今天
                </Link>
              ) : (
                <button type="button" className={styles['primary']} disabled={!passed} onClick={p.onNext}>
                  下一句
                </button>
              )}
            </div>
          </ControlBar>
        );
      default: {
        const unreachable: never = attempt;
        return unreachable;
      }
    }
  })();

  return (
    <div ref={rootRef} className={styles['layout']} data-stage={stage} data-wide={p.wide ? 'true' : undefined}>
      <section className={styles['focus']} aria-labelledby={`challenge-title-${String(index)}`}>
        <h2 id={`challenge-title-${String(index)}`} className={styles['title']}>
          {`第 ${String(index + 1)} 句／共 ${String(total)} 句`}
        </h2>
        {item.source === 'rewrite' ? <p className={styles['from']}>來自昨晚的改寫答案</p> : null}
        <SentenceText text={item.text} masked={stage === 'record'} />
        {stage === 'original' || original.kind === 'failed' ? status : null}
      </section>
      {attempt.kind === 'result' ? <ChallengeResult item={item} result={attempt.result} index={index} total={total} core={core} /> : null}
      {attempt.kind === 'failed' ? (
        <div ref={failedRef}>
          <ErrorCard
            title="這次還沒評分"
            reason={attempt.settingsFailed ?? scoringReason(attempt.error)}
            primary={{ label: wait > 0 ? `重送（${String(wait)} 秒）` : '重送', onClick: resend }}
            secondary={{
              label: '改用不評分',
              onClick: () => {
                void unscored(attempt.error);
              },
            }}
          />
        </div>
      ) : null}
      {controls}
    </div>
  );
}
