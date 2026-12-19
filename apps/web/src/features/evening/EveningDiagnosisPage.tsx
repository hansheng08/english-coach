import { useEffect, useId, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { AnswerIdSchema } from '@english-coach/contracts';
import type { AnswerId, AppError, DiagnoseResponse } from '@english-coach/contracts';
import { toTaipeiPlanDate } from '@english-coach/domain';
import { useApi } from '../../api';
import type { EveningWeekAverages } from '../../api/client';
import { AccountMenu } from '../../ui/AccountMenu';
import { CloseIcon } from '../../ui/icons';
import { alignRows } from './EveningAlign';
import type { AlignedRow, MarkType, Piece } from './EveningAlign';
import { eveningErrorViewOfBody } from './EveningMessages';
import { infoFromError, redoAnswer } from './EveningRetry';
import type { RetryInfo } from './EveningRetry';
import { EveningRetryCard, EveningRetryUsage } from './EveningRetryCard';
import { EveningUpgrade } from './EveningUpgrade';
import retellStyles from './EveningRetell.module.css';
import retryStyles from './EveningRetry.module.css';
import styles from './EveningDiagnosis.module.css';

const MARK_LABELS: Readonly<Record<MarkType, string>> = { grammar: '文法', filler: '贅詞', plain: '太口語' };
const MARK_TYPES: readonly MarkType[] = ['grammar', 'filler', 'plain'];
const VIEWS = [
  { value: 'both', label: '逐句對照' },
  { value: 'mine', label: '你的回答' },
  { value: 'senior', label: 'Senior 版' },
] as const;
type View = (typeof VIEWS)[number]['value'];

type Load =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly data: DiagnoseResponse }
  | { readonly kind: 'error'; readonly error: AppError };

const NO_AVERAGES: EveningWeekAverages = { pauseCount: null, fillerCount: null, wpm: null };

function useDiagnosis(answerId: string | undefined): {
  readonly load: Load;
  readonly averages: EveningWeekAverages;
  readonly setLoad: (next: Load) => void;
} {
  const { client } = useApi();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [averages, setAverages] = useState<EveningWeekAverages>(NO_AVERAGES);
  useEffect(() => {
    const id = AnswerIdSchema.safeParse(answerId);
    if (!id.success) return undefined;
    let cancelled = false;
    setLoad({ kind: 'loading' });
    void client.diagnoseEveningAnswer(id.data).then((r) => {
      if (!cancelled) setLoad(r.ok ? { kind: 'ready', data: r.value } : { kind: 'error', error: r.error });
    });
    const today = toTaipeiPlanDate(new Date());
    if (today.ok) {
      void client.lastWeekEveningAverages(today.value).then((r) => {
        if (!cancelled) setAverages(r.ok ? r.value : NO_AVERAGES);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [client, answerId]);
  return { load, averages, setLoad };
}

/** 上週平均：整數（贅詞、停頓）或一位小數；`null` 不顯示。 */
const averageText = (n: number | null, digits: number): string | null =>
  n === null ? null : `上週平均 ${String(Number(n.toFixed(digits)))}`;

function Stat({ label, value, average }: { readonly label: string; readonly value: string; readonly average: string | null }) {
  return (
    <div className={styles['stat']}>
      <dt className={styles['statLabel']}>{label}</dt>
      <dd className={styles['statValue']}>{value}</dd>
      {average === null ? null : <dd className={styles['statAvg']}>{average}</dd>}
    </div>
  );
}

type OpenMark = { readonly key: string; readonly piece: Piece };

function Cell({
  rowIndex,
  pieces,
  open,
  onToggle,
  registerButton,
}: {
  readonly rowIndex: number;
  readonly pieces: readonly Piece[];
  readonly open: OpenMark | null;
  readonly onToggle: (mark: OpenMark) => void;
  readonly registerButton: (key: string, el: HTMLButtonElement | null) => void;
}) {
  return (
    <p lang="en" className={styles['cell']} data-side="mine" data-empty={pieces.length === 0 ? 'true' : 'false'}>
      {pieces.map((piece, i) => {
        const key = `${String(rowIndex)}:${String(i)}`;
        const spacer = i === 0 ? '' : ' ';
        if (piece.mark === null) {
          return (
            <span key={key}>
              {spacer}
              <span className={styles['w']}>{piece.text}</span>
            </span>
          );
        }
        const { type, suggestion } = piece.mark;
        const expanded = open?.key === key;
        return (
          <span key={key}>
            {spacer}
            <button
              type="button"
              ref={(el) => {
                registerButton(key, el);
              }}
              className={styles['mk']}
              data-type={type}
              data-tip={`${MARK_LABELS[type]}${suggestion === null ? '' : `：${suggestion}`}`}
              aria-expanded={expanded}
              aria-controls={expanded ? `note-${key.replace(':', '-')}` : undefined}
              onClick={() => {
                onToggle({ key, piece });
              }}
            >
              <span className={styles['w']}>{piece.text}</span>
            </button>
          </span>
        );
      })}
    </p>
  );
}

function Compare({ rows }: { readonly rows: readonly AlignedRow[] }) {
  const [view, setView] = useState<View>('both');
  const [open, setOpen] = useState<OpenMark | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const groupName = useId();
  const noteId = open === null ? undefined : `note-${open.key.replace(':', '-')}`;

  const close = (): void => {
    const key = open?.key;
    setOpen(null);
    if (key !== undefined) buttons.current.get(key)?.focus();
  };
  useEffect(() => {
    if (open === null) return undefined;
    const key = open.key;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      setOpen(null);
      buttons.current.get(key)?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const registerButton = (key: string, el: HTMLButtonElement | null): void => {
    if (el === null) buttons.current.delete(key);
    else buttons.current.set(key, el);
  };

  return (
    <section className={styles['cmp']} data-view={view} aria-labelledby="diag-cmp">
      <h2 id="diag-cmp" className={styles['h']}>
        逐句對照
      </h2>
      <div className={styles['switch']} role="radiogroup" aria-label="檢視">
        {VIEWS.map((v) => (
          <label key={v.value} className={styles['seg']}>
            <input
              type="radio"
              name={groupName}
              value={v.value}
              checked={view === v.value}
              onChange={() => {
                setView(v.value);
              }}
            />
            <span>{v.label}</span>
          </label>
        ))}
      </div>
      <ul className={styles['legend']} aria-label="圖例">
        {MARK_TYPES.map((type) => (
          <li key={type} className={styles['legendItem']}>
            <span className={styles['sample']} data-type={type} aria-hidden="true">
              abc
            </span>
            {MARK_LABELS[type]}
          </li>
        ))}
      </ul>
      <div className={styles['heads']} aria-hidden="true">
        <span>你的回答</span>
        <span>Senior 版</span>
      </div>
      <ol className={styles['rows']}>
        {rows.map((row, rowIndex) => {
          const noteHere = open !== null && open.key.startsWith(`${String(rowIndex)}:`) ? open : null;
          return (
            <li key={rowIndex} className={styles['row']}>
              <Cell rowIndex={rowIndex} pieces={row.left} open={open} registerButton={registerButton} onToggle={(mark) => {
                if (open?.key === mark.key) close();
                else setOpen(mark);
              }} />
              <p lang="en" className={styles['cell']} data-side="senior" data-empty={row.senior === null ? 'true' : 'false'}>
                {row.senior}
              </p>
              {noteHere === null || noteHere.piece.mark === null ? null : (
                <div id={noteId} className={styles['mnote']} data-type={noteHere.piece.mark.type}>
                  <p className={styles['mnoteText']}>
                    <span lang="en">{noteHere.piece.text}</span>
                    {'　'}
                    {MARK_LABELS[noteHere.piece.mark.type]}
                    {noteHere.piece.mark.suggestion === null ? '' : `：${noteHere.piece.mark.suggestion}`}
                  </p>
                  <button type="button" className={styles['mnoteClose']} aria-label="關閉說明" onClick={close}>
                    <CloseIcon />
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Diagnosis({ data, averages }: { readonly data: DiagnoseResponse; readonly averages: EveningWeekAverages }) {
  const { stats, marks, senior } = data.diagnosis;
  const rows = alignRows(data.words, marks, senior);
  return (
    <>
      <div className={styles['layout']}>
        <div className={styles['primary']}>
          <section className={styles['hero']} aria-labelledby="diag-stats">
            <h1 id="diag-stats" className={styles['title']}>
              診斷
            </h1>
            <dl className={styles['stats']}>
              <Stat label="停頓 >2 秒" value={String(stats.pause_count)} average={averageText(averages.pauseCount, 1)} />
              <Stat label="贅詞" value={String(stats.filler_count)} average={averageText(averages.fillerCount, 1)} />
              <Stat label="每分鐘字數" value={String(Math.round(stats.wpm))} average={averageText(averages.wpm, 0)} />
            </dl>
          </section>
          <Compare rows={rows} />
        </div>
        <aside className={styles['rail']} aria-label="升級語塊">
          <EveningUpgrade answerId={data.answerId} chunks={data.diagnosis.upgrade_chunks} />
          <Link to={`/evening/retell/${data.answerId}`} className={`${retellStyles['primary'] ?? ''} ${retellStyles['afterUpgrade'] ?? ''}`}>
            開始跟讀
          </Link>
        </aside>
      </div>
      <Link to="/" className={styles['home']}>
        回今天
      </Link>
    </>
  );
}

/** 診斷失敗的錯誤卡（T-043b）：伺服器已把這一列記成 failed（step＝diagnose），「重送」走 `/retry`，成功就直接換成診斷。 */
function DiagnosisError({ error, answerId, onDone }: { readonly error: AppError; readonly answerId: AnswerId; readonly onDone: (data: DiagnoseResponse) => void }) {
  const { client } = useApi();
  const parts = { step: 'diagnose', answerId, uploadId: null } as const;
  const [info, setInfo] = useState<RetryInfo>(() => infoFromError(error, parts, Date.now()));
  const [retrying, setRetrying] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const retry = (): void => {
    if (retrying) return;
    setRetrying(true);
    void redoAnswer({ client, store: null }, { ...info, answerId }).then((r) => {
      if (!alive.current) return;
      setRetrying(false);
      if (!r.ok) {
        setInfo(infoFromError(r.error, parts, Date.now(), true));
      } else if (r.value.step === 'diagnose') {
        onDone(r.value.result);
      }
    });
  };
  const view = eveningErrorViewOfBody(info.error, null, 'diagnose');
  return (
    <div className={retryStyles['wrap']}>
      <EveningRetryCard view={view} info={info} durationMs={null} retrying={retrying} onRetry={retry} />
      <EveningRetryUsage info={info} />
    </div>
  );
}

export function EveningDiagnosisPage() {
  const { answerId } = useParams();
  const { load, averages, setLoad } = useDiagnosis(answerId);
  const parsedId = AnswerIdSchema.safeParse(answerId);
  if (!AnswerIdSchema.safeParse(answerId).success) return <Navigate to="/evening" replace />;
  return (
    <div className={styles['page']}>
      <header className={styles['top']}>
        <Link to="/" className={styles['back']} aria-label="返回今天">
          <span aria-hidden="true">← </span>
          今天
        </Link>
        <span className={styles['step']}>晚上｜第 2 步，共 3 步</span>
        <AccountMenu />
      </header>
      <main className={styles['main']}>
        {load.kind === 'loading' ? (
          <section className={styles['loading']} aria-busy="true">
            <h1 className={styles['title']}>診斷中</h1>
            <p role="status">{'診斷與 Senior 版（30 秒內）'}</p>
          </section>
        ) : load.kind === 'error' ? (
          load.error.kind === 'unauthenticated' || !parsedId.success ? (
            <Navigate to="/login" replace />
          ) : (
            <DiagnosisError
              error={load.error}
              answerId={parsedId.data}
              onDone={(data) => {
                setLoad({ kind: 'ready', data });
              }}
            />
          )
        ) : (
          <Diagnosis data={load.data} averages={averages} />
        )}
      </main>
    </div>
  );
}
