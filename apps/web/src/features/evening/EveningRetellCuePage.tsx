import { useMemo } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { useApi } from '../../api';
import type { EveningRetellSource } from '../../api/client';
import { ErrorCard } from '../../ui/ErrorCard';
import { MicIcon, StopIcon } from '../../ui/icons';
import { MicHelp } from '../../ui/MicHelp';
import { browserEveningDeps } from './EveningRecorder';
import type { EveningBrowserDeps } from './EveningRecorder';
import { clock, keptLine, MIC_HELP_NOTE, MIC_NOT_FOUND, MIC_UNAVAILABLE, RECOMMENDED_LENGTH } from './EveningMessages';
import { useRetellCue } from './EveningRetellCue';
import type { CueSession } from './EveningRetellCue';
import { parseAnswerId, useQuestionText, useRetellSource } from './EveningRetellData';
import { RetellFrame } from './EveningRetellFrame';
import { CHUNKING_LINE, CUE_CHUNKS_HEADING, CUE_TIPS, CUE_TITLE_FALLBACK, RETRY_LABEL } from './EveningRetellMessages';
import styles from './EveningRetell.module.css';

function CueChunks({ source }: { readonly source: EveningRetellSource }) {
  // 依索引遞增、不重複；超出範圍的索引略過。
  const indexes = [...new Set(source.selectedUpgradeIndexes)].sort((a, b) => a - b);
  const chunks = indexes.flatMap((i) => source.upgradeChunks[i] ?? []);
  if (chunks.length === 0) return null;
  return (
    <>
      <h2 className={styles['h']}>{CUE_CHUNKS_HEADING}</h2>
      <ol lang="en" className={styles['chunks']} aria-label="升級語塊">
        {chunks.map((c) => (
          <li key={c.chunk}>{c.chunk}</li>
        ))}
      </ol>
    </>
  );
}

function Recording({ session, maxMs }: { readonly session: CueSession; readonly maxMs: number }) {
  const capturedMs = session.recState.kind === 'recording' || session.recState.kind === 'limit' ? session.recState.capturedMs : 0;
  return (
    <>
      <section className={styles['panel']} aria-label="錄音中">
        <p className={styles['rec']}>
          <span className={styles['recDot']} aria-hidden="true" />
          錄音中
        </p>
        <p className={styles['timer']} role="timer" aria-label="錄音時間">
          {clock(capturedMs)}
        </p>
        <p className={styles['status']}>{`建議 2～3 分鐘，${clock(maxMs)} 會自動停止`}</p>
      </section>
      <div className={styles['bar']} data-fixed="true">
        <button type="button" className={styles['btn2']} onClick={session.restart}>
          重新開始
        </button>
        <button type="button" className={styles['btn']} onClick={session.stop}>
          <StopIcon />
          停止後送出
        </button>
      </div>
    </>
  );
}

const MAX_MS = 180_000;

function Runner({ source, deps }: { readonly source: EveningRetellSource; readonly deps: EveningBrowserDeps }) {
  const { client } = useApi();
  const navigate = useNavigate();
  const question = useQuestionText(client, source.questionId);
  const session = useRetellCue({
    client,
    deps,
    questionId: source.questionId,
    onDone: (noScriptAnswerId) => {
      void navigate(`/evening/result/${noScriptAnswerId}`);
    },
  });
  const { phase, recState, mic } = session;
  const recording = recState.kind === 'recording' || recState.kind === 'limit';
  const starting = recState.kind === 'starting';
  const showStart = phase.kind === 'ready' && !recording;
  return (
    <div className={styles['cols']} data-bar={recording ? 'true' : 'false'}>
      <div className={styles['mainCol']}>
        <section className={styles['hero']} aria-labelledby="cue-question">
          <p className={styles['eyebrow']}>無稿提示重答</p>
          <h1 id="cue-question" className={styles['title']}>
            {question ?? CUE_TITLE_FALLBACK}
          </h1>
          <CueChunks source={source} />
          {showStart ? (
            <>
              <button type="button" className={styles['btn']} onClick={session.start} disabled={starting} aria-busy={starting ? 'true' : undefined}>
                <MicIcon />
                開始錄音
              </button>
              <p className={styles['note']}>{RECOMMENDED_LENGTH}</p>
              {mic === 'denied' ? <MicHelp note={MIC_HELP_NOTE} className={styles['micTrigger'] ?? ''} /> : null}
              {mic === 'not_found' ? (
                <p className={styles['note']} role="alert">
                  {MIC_NOT_FOUND}
                </p>
              ) : null}
              {mic === 'unavailable' ? (
                <p className={styles['note']} role="alert">
                  {MIC_UNAVAILABLE}
                </p>
              ) : null}
            </>
          ) : null}
        </section>
        {recording ? <Recording session={session} maxMs={MAX_MS} /> : null}
        {phase.kind === 'sending' ? (
          <section className={styles['card']} aria-busy="true">
            <h2 className={styles['h']}>送出中</h2>
            <p role="status" className={styles['status']}>
              逐字稿（30 秒內）
            </p>
          </section>
        ) : null}
        {phase.kind === 'chunking' ? (
          <section className={styles['card']} aria-busy="true">
            <h2 className={styles['h']}>算語塊命中</h2>
            <p role="status" className={styles['status']}>
              {CHUNKING_LINE}
            </p>
          </section>
        ) : null}
        {phase.kind === 'submit_error' ? (
          <>
            <ErrorCard
              title={phase.view.title}
              reason={phase.view.reason}
              primary={phase.view.primary}
              {...(phase.view.secondary === undefined ? {} : { secondary: phase.view.secondary })}
            />
            {phase.durationMs === null ? null : <p className={styles['kept']}>{keptLine(phase.durationMs)}</p>}
            <button type="button" className={styles['btn2']} onClick={session.restart}>
              再錄一次
            </button>
          </>
        ) : null}
        {phase.kind === 'chunks_error' ? (
          <ErrorCard title={phase.view.title} reason={phase.view.reason} primary={{ label: RETRY_LABEL, onClick: session.retryChunks }} secondary={{ label: '回今天', to: '/' }} />
        ) : null}
      </div>
      <aside className={styles['rail']} aria-label="提示">
        <section className={styles['card']} aria-labelledby="cue-tips">
          <h2 id="cue-tips" className={styles['h']}>
            回答前提示
          </h2>
          <ul className={styles['tips']}>
            {CUE_TIPS.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}

/** `deps` 只給測試換掉瀏覽器物件（麥克風、MediaRecorder、IndexedDB、計時器）；正式環境不傳。 */
export function EveningRetellCuePage({ deps }: { readonly deps?: EveningBrowserDeps } = {}) {
  const { answerId: raw } = useParams();
  const { client } = useApi();
  const answerId = parseAnswerId(raw);
  const { state, reload } = useRetellSource(client, answerId);
  const browserDeps = useMemo(() => deps ?? browserEveningDeps(), [deps]);
  if (answerId === null) return <Navigate to="/evening" replace />;
  return (
    <RetellFrame state={state} onRetry={reload}>
      {state.kind === 'ready' ? <Runner source={state.source} deps={browserDeps} /> : null}
    </RetellFrame>
  );
}
