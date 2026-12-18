import { Link, Navigate, useParams } from 'react-router';
import { SLOTS } from '@english-coach/contracts';
import type { CheckinRecord, Slot } from '@english-coach/contracts';
import { useApi } from '../../api';
import { AccountMenu } from '../../ui/AccountMenu';
import { ErrorCard } from '../../ui/ErrorCard';
import { CheckIcon, CloseIcon, StepSkippedIcon } from '../../ui/icons';
import { providerMetaText } from '../../ui/ProviderMeta';
import { eveningErrorView } from './EveningMessages';
import { M2_MILESTONES, dayLook, skippedSteps, slotLook, useChunkResult, useResultSide } from './EveningResultData';
import type { ChunkResultView, ResultSide } from './EveningResultData';
import {
  ALL_DONE_TITLE,
  ALL_OPENED_TITLE,
  HIT_LABEL,
  HOME_LABEL,
  LOAD_FAILED_TITLE,
  MASTERED_UNAVAILABLE,
  MILESTONES,
  MISSED_LINE,
  NOT_FINISHED_LINE,
  NO_TARGETS_LINE,
  RESULT_LOADING,
  RESULT_TITLE_FALLBACK,
  RESULT_TITLE_PENDING,
  SKIPPED_LABEL,
  SKIPPED_STREAK_TAIL,
  SLOT_NAMES,
  STEP_LABELS,
  allDoneLine,
  promotedLine,
} from './EveningResultMessages';
import { parseAnswerId } from './EveningRetellData';
import styles from './EveningResult.module.css';

const M2_MAX = 60;
const M2_WEEKS: Readonly<Record<15 | 60, string>> = { 15: '第 4 週', 60: '第 12 週' };

function Slots({ events }: { readonly events: readonly CheckinRecord[] }) {
  return (
    <ul className={styles['slots']} aria-label="三段完成情形">
      {SLOTS.map((slot) => {
        const look = slotLook(slot, events);
        const text = look === 'done' ? '完成' : look === 'skipped' ? SKIPPED_LABEL : '未進入';
        return (
          <li key={slot} className={styles['slot']} data-look={look}>
            <span className={styles['slotBar']} aria-hidden="true">
              {look === 'done' ? <CheckIcon /> : look === 'skipped' ? <StepSkippedIcon /> : null}
            </span>
            <span className={styles['slotName']}>{SLOT_NAMES[slot]}</span>
            {look === 'none' ? <span className={styles['srOnly']}>{text}</span> : <span className={styles['slotText']}>{text}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function skipSentence(events: readonly CheckinRecord[]): string {
  const parts = SLOTS.flatMap((slot: Slot) => skippedSteps(slot, events).map((step) => `${SLOT_NAMES[slot]}跳過了「${STEP_LABELS[step] ?? step}」`));
  return parts.length === 0 ? NOT_FINISHED_LINE : `${parts.join('；')}${SKIPPED_STREAK_TAIL}`;
}

function Hero({ side }: { readonly side: ResultSide }) {
  const { events, streak, settled, noonCount } = side;
  const look = events === null ? 'other' : dayLook(events);
  const title = !settled ? RESULT_TITLE_PENDING : look === 'done' ? ALL_DONE_TITLE : look === 'opened' ? ALL_OPENED_TITLE : RESULT_TITLE_FALLBACK;
  return (
    <section className={styles['hero']} aria-labelledby="result-title" aria-busy={settled ? undefined : 'true'}>
      <p className={styles['eyebrow']}>晚上｜完成</p>
      <h1 id="result-title" className={styles['title']}>
        {title}
      </h1>
      {streak === null ? null : (
        <p className={styles['streak']}>
          <span className={styles['streakLabel']}>連續</span>
          <span className={styles['streakNum']}>{streak}</span>
          <span className={styles['streakLabel']}>天</span>
        </p>
      )}
      {events === null ? null : <Slots events={events} />}
      {events === null || look === 'other' ? null : (
        <p className={styles['note']}>{look === 'done' ? allDoneLine(noonCount) : skipSentence(events)}</p>
      )}
    </section>
  );
}

function Chunks({ view }: { readonly view: ChunkResultView }) {
  return (
    <section className={`${styles['card'] ?? ''} ${styles['chunksCard'] ?? ''}`} aria-labelledby="result-chunks">
      <h2 id="result-chunks" className={styles['h']}>
        {`目標語塊 ${String(view.score)}／${String(view.targetCount)} ${HIT_LABEL}`}
      </h2>
      {view.hits.length === 0 ? (
        <p className={styles['plain']}>{NO_TARGETS_LINE}</p>
      ) : (
        <ol className={styles['hits']} aria-label="目標語塊">
          {view.hits.map((hit, i) => (
            <li key={`${String(i)}:${hit.target}`} className={styles['hit']} data-level={hit.level === 'full' ? 'full' : 'missed'}>
              <span className={styles['hitIcon']} aria-hidden="true">
                {hit.level === 'full' ? <CheckIcon /> : <CloseIcon />}
              </span>
              <span lang="en" className={styles['hitText']}>
                {hit.target}
              </span>
              <span className={styles['hitState']}>{hit.level === 'full' ? HIT_LABEL : MISSED_LINE}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Mastered({ side }: { readonly side: ResultSide }) {
  const { mastered, promoted, milestone, settled } = side;
  const gained = promoted.length;
  return (
    <section className={`${styles['card'] ?? ''} ${styles['masteredCard'] ?? ''}`} data-milestone={milestone === null ? 'false' : 'true'} aria-labelledby="result-mastered">
      <h2 id="result-mastered" className={styles['h']}>
        Mastered 語塊
      </h2>
      {mastered === null ? (
        settled ? <p className={styles['plain']}>{MASTERED_UNAVAILABLE}</p> : null
      ) : (
        <>
          <p className={styles['value']}>
            <span className={styles['num']}>{mastered}</span>
            <span className={styles['unit']}>個</span>
            {gained > 0 ? (
              <span className={styles['gain']} aria-label={`這次增加 ${String(gained)} 個`}>
                {`+${String(gained)}`}
              </span>
            ) : null}
          </p>
          <div
            className={styles['m2']}
            role="img"
            aria-label={`Mastered ${String(mastered)} 個；M2 刻度：${M2_MILESTONES.map((t) => `${String(t)} 個（${M2_WEEKS[t]}）${mastered >= t ? '已達成' : '還沒到'}`).join('、')}`}
          >
            <span className={styles['m2Fill']} style={{ width: `${String(Math.round((Math.min(mastered, M2_MAX) / M2_MAX) * 100))}%` }} />
            {M2_MILESTONES.map((t) => (
              <span
                key={t}
                className={styles['tick']}
                data-hit={mastered >= t ? 'true' : 'false'}
                data-fresh={milestone === t ? 'true' : 'false'}
                data-tick={t}
                style={{ left: `${String(Math.round((t / M2_MAX) * 100))}%` }}
              />
            ))}
          </div>
          <p className={styles['scale']} aria-hidden="true">
            <span>0</span>
            {M2_MILESTONES.map((t) => (
              <span key={t}>
                {t}
                <span className={styles['week']}>{` ${M2_WEEKS[t]}`}</span>
              </span>
            ))}
          </p>
        </>
      )}
      {promoted.length === 0 ? null : (
        <ul className={styles['promoted']}>
          {promoted.map((chunk) => (
            <li key={chunk}>{promotedLine(chunk)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Milestone({ tick }: { readonly tick: 15 | 60 }) {
  const text = MILESTONES[tick];
  return (
    <section className={styles['milestone']} role="status" aria-labelledby="result-milestone">
      <svg className={styles['ruler']} width="48" height="32" viewBox="0 0 48 32" aria-hidden="true" focusable="false">
        <line x1="2" y1="26" x2="46" y2="26" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <line className={styles['rulerTick']} x1="30" y1="6" x2="30" y2="26" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      </svg>
      <p className={styles['milestoneLabel']}>{text.label}</p>
      <h2 id="result-milestone" className={styles['milestoneTitle']}>
        {text.title}
      </h2>
      <p className={styles['milestoneBody']}>{text.body}</p>
    </section>
  );
}

function Result({ view }: { readonly view: ChunkResultView }) {
  const { client } = useApi();
  const side = useResultSide(client, view);
  const stt =
    view.sttProvider === null ? null : providerMetaText(view.sttProvider, side.sttSettingsProvider === view.sttProvider ? side.sttModel : null);
  return (
    <div className={styles['cols']}>
      <div className={styles['mainCol']}>
        <Hero side={side} />
        <Chunks view={view} />
        {stt === null ? null : <p className={styles['meta']}>{`語音轉文字：${stt}`}</p>}
        <Link to="/" className={styles['home']}>
          {HOME_LABEL}
        </Link>
      </div>
      <div className={styles['rail']}>
        {side.milestone === null ? null : <Milestone tick={side.milestone} />}
        <Mastered side={side} />
      </div>
    </div>
  );
}

export function EveningResultPage() {
  const { answerId: raw } = useParams();
  const { client } = useApi();
  const answerId = parseAnswerId(raw);
  const { state, reload } = useChunkResult(client, answerId);
  if (answerId === null || state.kind === 'missing') return <Navigate to="/evening" replace />;
  if (state.kind === 'error' && state.error.kind === 'unauthenticated') return <Navigate to="/login" replace />;
  return (
    <div className={styles['page']}>
      <header className={styles['top']}>
        <Link to="/" className={styles['back']} aria-label="返回今天">
          <span aria-hidden="true">← </span>
          今天
        </Link>
        <span className={styles['step']}>晚上｜結果</span>
        <AccountMenu />
      </header>
      <main>
        {state.kind === 'loading' ? (
          <section className={styles['loading']} aria-busy="true">
            <h1 className={styles['title']}>讀取中</h1>
            <p role="status">{RESULT_LOADING}</p>
          </section>
        ) : state.kind === 'error' ? (
          <ErrorCard
            title={LOAD_FAILED_TITLE}
            reason={eveningErrorView(state.error, null, 'diagnose').reason}
            primary={{ label: '重試', onClick: reload }}
            secondary={{ label: HOME_LABEL, to: '/' }}
          />
        ) : (
          <Result view={state.view} />
        )}
      </main>
    </div>
  );
}
