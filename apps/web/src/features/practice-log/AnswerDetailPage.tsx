import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { AnswerIdSchema } from '@english-coach/contracts';
import type { AppError } from '@english-coach/contracts';
import { toTaipeiPlanDate } from '@english-coach/domain';
import { useApi } from '../../api';
import type { EveningAnswerDetail } from '../../api/client';
import { ErrorCard } from '../../ui/ErrorCard';
import { CheckIcon } from '../../ui/icons';
import { providerMetaText } from '../../ui/ProviderMeta';
import { ANSWER_KIND_LABEL, dayTitle, POINTS_PER_CHUNK } from './log-format';
import { RecordingPlayer } from './RecordingPlayer';
import { Legend, SeniorText, TranscriptText } from './Transcript';
import styles from './PracticeLog.module.css';

type Load =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly detail: EveningAnswerDetail }
  | { readonly kind: 'error'; readonly error: AppError };

const LOG_PATH = '/records/log';
export const EXPIRED_TEXT = '錄音已超過 90 天，只保留文字';
export const MISSED_TEXT = '這次沒講到';

/** 「2027/2/24」：`audio_expires_at`（帶時區的時間戳記）的台北日期。 */
export function expiryDate(iso: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const r = toTaipeiPlanDate(at);
  if (!r.ok) return null;
  const [y = '', m = '', d = ''] = r.value.split('-');
  return `${y}/${String(Number(m))}/${String(Number(d))}`;
}

function Stat({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className={styles['stat']}>
      <dt className={styles['statLabel']}>{label}</dt>
      <dd className={styles['statValue']}>{value}</dd>
    </div>
  );
}

function Detail({ detail }: { readonly detail: EveningAnswerDetail }) {
  const expires = expiryDate(detail.audioExpiresAt);
  const hasDiagnosis = detail.senior.length > 0;
  return (
    <div className={styles['detailLayout']}>
      <div className={styles['detailMain']}>
        <section className={styles['card']} aria-labelledby="answer-question">
          <h2 id="answer-question" className={styles['cardTitle']}>
            題目
          </h2>
          <p lang="en" className={styles['question']}>
            {detail.question}
          </p>
        </section>
        <section className={styles['card']} aria-labelledby="answer-transcript">
          <h2 id="answer-transcript" className={styles['cardTitle']}>
            逐字稿
          </h2>
          {detail.audioPath === null ? (
            <p className={styles['expired']}>{EXPIRED_TEXT}</p>
          ) : (
            <RecordingPlayer path={detail.audioPath} {...(expires === null ? {} : { expires })} />
          )}
          <TranscriptText words={detail.words} marks={detail.marks} pauseAfter={detail.pauseAfter} transcript={detail.transcript} />
          {hasDiagnosis ? <Legend /> : null}
        </section>
        {hasDiagnosis ? (
          <section className={styles['card']} aria-labelledby="answer-senior">
            <h2 id="answer-senior" className={styles['cardTitle']}>
              Senior 版
            </h2>
            <SeniorText senior={detail.senior} upgradeChunks={detail.upgradeChunks} />
          </section>
        ) : null}
      </div>
      <aside className={styles['detailRail']} aria-label="分數">
        {detail.kind === 'first' ? (
          <section className={styles['card']} aria-labelledby="answer-scores">
            <h2 id="answer-scores" className={styles['cardTitle']}>
              分數
            </h2>
            <dl className={styles['stats']}>
              <Stat label="停頓 >2 秒" value={detail.pauseCount === null ? '—' : String(detail.pauseCount)} />
              <Stat label="贅詞" value={detail.fillerCount === null ? '—' : String(detail.fillerCount)} />
              <Stat label="每分鐘字數" value={detail.wpm === null ? '—' : String(Math.round(detail.wpm))} />
            </dl>
          </section>
        ) : null}
        {detail.hits === null ? null : (
          <section className={styles['card']} aria-labelledby="answer-hits">
            <h2 id="answer-hits" className={styles['cardTitle']}>
              講出清單
            </h2>
            <ul className={styles['hits']}>
              {detail.hits.map((h) => (
                <li key={h.target} className={styles['hit']} data-level={h.level}>
                  <span lang="en">{h.target}</span>
                  {h.level === 'full' ? (
                    <span className={styles['hitOk']}>
                      <CheckIcon />
                      <span>+1</span>
                    </span>
                  ) : (
                    <span className={styles['hitMiss']}>
                      <span aria-hidden="true">✕</span> {MISSED_TEXT}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <p className={styles['points']}>
              加分 +{String(detail.hits.filter((h) => h.level === 'full').length * POINTS_PER_CHUNK)}
            </p>
          </section>
        )}
        <section className={styles['card']} aria-labelledby="answer-meta">
          <h2 id="answer-meta" className={styles['cardTitle']}>
            這次使用的服務
          </h2>
          <ul className={styles['meta']}>
            {detail.sttProvider === null ? null : <li>語音轉文字：{providerMetaText(detail.sttProvider)}</li>}
            {detail.kind === 'first' && detail.llmModel !== null ? <li>診斷：{providerMetaText('gemini', detail.llmModel)}</li> : null}
          </ul>
        </section>
      </aside>
    </div>
  );
}

function reasonOf(error: AppError): string {
  return error.kind === 'not_found' ? '找不到這次練習。' : '發生未預期的錯誤。';
}

export function AnswerDetailPage() {
  const { answerId } = useParams();
  const { client } = useApi();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const id = AnswerIdSchema.safeParse(answerId);
    if (!id.success) return undefined;
    let cancelled = false;
    setLoad({ kind: 'loading' });
    void client.getEveningAnswer(id.data).then((r) => {
      if (!cancelled) setLoad(r.ok ? { kind: 'ready', detail: r.value } : { kind: 'error', error: r.error });
    });
    return () => {
      cancelled = true;
    };
  }, [client, answerId, attempt]);
  if (!AnswerIdSchema.safeParse(answerId).success) return <Navigate to={LOG_PATH} replace />;
  if (load.kind === 'error' && load.error.kind === 'unauthenticated') return <Navigate to="/login" replace />;
  const heading = load.kind === 'ready' ? `${dayTitle(load.detail.planDate)}晚上・${ANSWER_KIND_LABEL[load.detail.kind]}` : '一次晚上練習';
  return (
    <div className={styles['page']}>
      <main className={styles['main']} aria-busy={load.kind === 'loading'}>
        <header className={styles['top']}>
          <Link to={LOG_PATH} className={styles['back']}>
            <span aria-hidden="true">‹ </span>紀錄
          </Link>
          <h1 className={styles['detailTitle']}>{heading}</h1>
        </header>
        {load.kind === 'loading' ? (
          <p role="status" className={styles['empty']}>
            正在載入這次練習。
          </p>
        ) : load.kind === 'error' ? (
          <ErrorCard
            title="這次練習讀不到"
            reason={reasonOf(load.error)}
            primary={{
              label: '重試',
              onClick: () => {
                setAttempt((n) => n + 1);
              },
            }}
            secondary={{ label: '回練習紀錄', to: LOG_PATH }}
          />
        ) : (
          <Detail detail={load.detail} />
        )}
      </main>
    </div>
  );
}
