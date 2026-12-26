import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import type { AnswerId } from '@english-coach/contracts';
import { useApi } from '../../api';
import type { EveningRetellSource } from '../../api/client';
import { cachedTtsResolver } from '../../api/tts-cache';
import { AlertIcon, CheckIcon, PlayIcon } from '../../ui/icons';
import { MicHelp } from '../../ui/MicHelp';
import { parseAnswerId, useEveningCheckin, useRetellSource } from './EveningRetellData';
import { RetellFrame } from './EveningRetellFrame';
import { markChunks } from './EveningRetellMarks';
import {
  COMPLETE_LINE,
  MANUAL_LABEL,
  MARKED_LEGEND,
  MIC_HELP_NOTE,
  micLine,
  phaseLine,
  RETELL_TIPS,
  RETELL_TITLE,
  SWITCH_LABEL,
  voiceLine,
} from './EveningRetellMessages';
import { browserRetellDeps, createRetellShadow } from './EveningRetellShadow';
import type { RetellDeps, RetellShadow } from './EveningRetellShadow';
import styles from './EveningRetell.module.css';

function Sentences({ source }: { readonly source: EveningRetellSource }) {
  const picked = source.selectedUpgradeIndexes.flatMap((i) => source.upgradeChunks[i] ?? []);
  return (
    <ol lang="en" className={styles['sentences']} aria-label="Senior 版">
      {source.senior.map((text, index) => (
        <li key={index} className={styles['sentence']}>
          {markChunks(
            text,
            picked.filter((c) => c.senior_index === index).map((c) => c.chunk),
          ).map((part, i) =>
            part.marked ? (
              <strong key={i} className={styles['chunkMark']}>
                {part.text}
              </strong>
            ) : (
              <span key={i}>{part.text}</span>
            ),
          )}
        </li>
      ))}
    </ol>
  );
}

function Runner({ answerId, source, deps }: { readonly answerId: AnswerId; readonly source: EveningRetellSource; readonly deps: RetellDeps | undefined }) {
  const { client } = useApi();
  const navigate = useNavigate();
  const checkin = useEveningCheckin(client);
  const ref = useRef<RetellShadow | null>(null);
  ref.current ??= createRetellShadow({ deps: deps ?? browserRetellDeps(), sentences: source.senior, resolve: cachedTtsResolver(client) });
  const shadow = ref.current;
  const view = useSyncExternalStore(shadow.subscribe, shadow.getView);
  // 離開頁面時停播並釋放麥克風。
  useEffect(
    () => () => {
      shadow.stop();
    },
    [shadow],
  );
  // 讀到已診斷的首答，第 1、2 步就是做完了（`first_answer` `completed`）；失敗不擋流程。
  useEffect(() => {
    checkin('first_answer');
  }, [checkin]);

  const complete = view.count >= view.target;
  const line = phaseLine(view.phase, view.played);
  const mic = micLine(view.mic);
  return (
    <div className={styles['cols']} data-bar="true">
      <div className={styles['mainCol']}>
        <section className={styles['hero']} aria-labelledby="retell-title">
          <p className={styles['eyebrow']}>跟讀改寫版</p>
          <h1 id="retell-title" className={styles['title']}>
            {RETELL_TITLE}
          </h1>
          <p className={styles['count']} role="status" aria-label="跟讀次數">
            已跟讀 <span className={styles['countNum']}>{`${String(view.count)}／${String(view.target)}`}</span> 遍
          </p>
        </section>
        <section className={styles['card']} aria-label="Senior 版全文">
          <Sentences source={source} />
          {source.selectedUpgradeIndexes.length === 0 ? null : <p className={styles['legend']}>{MARKED_LEGEND}</p>}
        </section>
        {line === null ? null : (
          <p className={styles['status']} role="status">
            {line}
          </p>
        )}
        {view.voice === null ? null : (
          <p className={styles['alert']} role="alert">
            <AlertIcon />
            {voiceLine(view.voice.error, view.voice.offline)}
          </p>
        )}
        {mic === null ? null : (
          <p className={styles['status']} role="status">
            {mic}
          </p>
        )}
        {view.mic === 'denied' ? <MicHelp note={MIC_HELP_NOTE} className={styles['micTrigger'] ?? ''} /> : null}
        {complete ? (
          <p className={styles['done']} role="status">
            <CheckIcon />
            {COMPLETE_LINE}
          </p>
        ) : null}
        <div className={styles['bar']} data-fixed="true">
          <button type="button" className={styles['btn2']} onClick={shadow.play} aria-busy={view.phase === 'loading' ? 'true' : undefined}>
            <PlayIcon />
            {view.played ? '再播一次' : '播放 Senior 版'}
          </button>
          <button type="button" className={styles['btn2']} onClick={shadow.addManual} disabled={complete}>
            {MANUAL_LABEL}
          </button>
          <button
            type="button"
            className={styles['btn']}
            disabled={!complete}
            onClick={() => {
              shadow.stop();
              checkin('rewrite_shadow');
              void navigate(`/evening/cue/${answerId}`);
            }}
          >
            {SWITCH_LABEL}
          </button>
        </div>
      </div>
      <aside className={styles['rail']} aria-label="提示">
        <section className={styles['card']} aria-labelledby="retell-tips">
          <h2 id="retell-tips" className={styles['h']}>
            怎麼跟讀
          </h2>
          <ol className={styles['tips']}>
            {RETELL_TIPS.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ol>
        </section>
      </aside>
    </div>
  );
}

/** `deps` 只給測試換掉瀏覽器物件（`<audio>`、麥克風、計時器）；正式環境不傳。 */
export function EveningRetellPage({ deps }: { readonly deps?: RetellDeps } = {}) {
  const { answerId: raw } = useParams();
  const { client } = useApi();
  const answerId = parseAnswerId(raw);
  const { state, reload } = useRetellSource(client, answerId);
  if (answerId === null) return <Navigate to="/evening" replace />;
  return (
    <RetellFrame state={state} onRetry={reload}>
      {state.kind === 'ready' ? <Runner answerId={answerId} source={state.source} deps={deps} /> : null}
    </RetellFrame>
  );
}
