import { RESUME_CATEGORIES, sanitizeResumeFilename } from '@english-coach/contracts';
import type { AppError, ResumeQuestionRow, ResumeView } from '@english-coach/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Link } from 'react-router';
import { useApi } from '../../api';
import { DeleteSheet } from './DeleteSheet';
import { resumeErrorCard } from './errors';
import { defaultExtractDeps, extractResumeText } from './extract';
import type { ExtractDeps } from './extract';
import { redactPii } from './redact';
import styles from './ResumePage.module.css';
import { CATEGORY_LABELS, TEXT, formatLabelOf, formatMonthDay, formatPiiRemoved, splitFileName } from './text';

type Phase =
  | { readonly kind: 'loading' }
  | { readonly kind: 'load-failed' }
  | { readonly kind: 'idle' }
  | { readonly kind: 'processing'; readonly fileName: string; readonly step: 0 | 1 | 2 };

type Ext = 'pdf' | 'docx';

function extOf(name: string): Ext | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx')) return 'docx';
  return null;
}

/** `File.arrayBuffer()`；沒有這個方法的環境（舊 jsdom）改用 FileReader。 */
function readBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(new Uint8Array(reader.result as ArrayBuffer));
    };
    reader.onerror = () => {
      reject(new Error('read failed'));
    };
    reader.readAsArrayBuffer(file);
  });
}

function FileName({ name }: { readonly name: string }) {
  const { base, ext } = splitFileName(name);
  return (
    <span className={styles['fn']} title={name}>
      <span className={styles['fnBase']}>{base}</span>
      <span className={styles['fnExt']}>{ext}</span>
    </span>
  );
}

function QuestionList({ questions }: { readonly questions: readonly ResumeQuestionRow[] }) {
  return (
    <div className={styles['qlist']}>
      {RESUME_CATEGORIES.map((category) => {
        const items = questions.filter((q) => q.category === category);
        return (
          <section key={category} className={styles['qcat']} aria-label={CATEGORY_LABELS[category]}>
            <h3 className={styles['qcatTitle']}>
              {CATEGORY_LABELS[category]}
              <span className={styles['qcatCount']}>{`（${String(items.length)} 題）`}</span>
            </h3>
            <ol className={styles['qitems']}>
              {items.map((q) => (
                <li key={q.id} className={styles['qitem']}>
                  <p className={styles['qtext']}>{q.text}</p>
                  <p className={styles['qcited']}>{`${TEXT.cited}${q.citedExperience}`}</p>
                </li>
              ))}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

function Steps({ step }: { readonly step: 0 | 1 | 2 }) {
  return (
    <ol className={styles['steps']} aria-label="處理步驟">
      {TEXT.steps.map((label, i) => {
        const state = i < step ? 'done' : i === step ? 'active' : 'todo';
        return (
          <li key={label} className={styles['step']} data-state={state} aria-current={state === 'active' ? 'step' : undefined}>
            <span className={styles['stepMark']} aria-hidden="true">
              {state === 'done' ? '✓' : ''}
            </span>
            <span>{label}</span>
            <span className={styles['srOnly']}>{state === 'done' ? '（完成）' : state === 'active' ? '（進行中）' : ''}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** 履歷與面試題（D-005；AC-11、AC-12、NFR-04）。上傳在瀏覽器讀出文字並去個資，只有去個資後的文字送到伺服器。 */
export function ResumePage({ extractDeps }: { readonly extractDeps?: ExtractDeps }) {
  const { client } = useApi();
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [resume, setResume] = useState<ResumeView | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [errorCard, setErrorCard] = useState<AppError | null>(null);
  const [deletedNotice, setDeletedNotice] = useState(false);
  const [sheet, setSheet] = useState<{ readonly open: boolean; readonly busy: boolean; readonly failed: boolean }>({
    open: false,
    busy: false,
    failed: false,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const deleteBtnRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(() => {
    setPhase({ kind: 'loading' });
    void client.getResume().then((r) => {
      if (r.ok) {
        setResume(r.value);
        setPhase({ kind: 'idle' });
      } else {
        setPhase({ kind: 'load-failed' });
      }
    });
  }, [client]);

  useEffect(() => {
    load();
  }, [load]);

  // 處理中離開頁面會中斷這次請求：提示一次（resume.md §5）。
  const processing = phase.kind === 'processing';
  useEffect(() => {
    if (!processing) return undefined;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [processing]);

  const openPicker = () => {
    inputRef.current?.click();
  };

  const onFile = async (file: File) => {
    setFieldError(null);
    setErrorCard(null);
    setDeletedNotice(false);
    const ext = extOf(file.name);
    if (ext === null) {
      setFieldError(TEXT.onlyPdfDocx);
      return;
    }
    const shownName = sanitizeResumeFilename(file.name) ?? file.name;
    setPhase({ kind: 'processing', fileName: shownName, step: 0 });

    const bytes = await readBytes(file).catch(() => null);
    const extracted =
      bytes === null ? null : await extractResumeText({ name: file.name, type: file.type, bytes }, extractDeps ?? defaultExtractDeps);
    if (extracted === null || !extracted.ok) {
      setPhase({ kind: 'idle' });
      setFieldError(TEXT.unreadable);
      return;
    }
    setPhase({ kind: 'processing', fileName: shownName, step: 1 });
    const redacted = redactPii(extracted.value);
    setPhase({ kind: 'processing', fileName: shownName, step: 2 });

    const uploaded = await client.uploadResumeFile(file, ext);
    if (!uploaded.ok) {
      setPhase({ kind: 'idle' });
      setErrorCard(uploaded.error);
      return;
    }
    const created = await client.createResume({
      storagePath: uploaded.value,
      redactedText: redacted.text,
      originalFilename: file.name,
      piiRemoved: redacted.removed,
    });
    if (!created.ok) {
      void client.removeResumeFile(uploaded.value); // 盡力而為：失敗就算了，舊履歷照常。
      setPhase({ kind: 'idle' });
      setErrorCard(created.error);
      return;
    }
    const fresh = await client.getResume();
    if (!fresh.ok) {
      setPhase({ kind: 'load-failed' });
      return;
    }
    setResume(fresh.value);
    setPhase({ kind: 'idle' });
  };

  const onInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file !== undefined) void onFile(file);
  };

  const closeSheet = useCallback(() => {
    setSheet({ open: false, busy: false, failed: false });
    deleteBtnRef.current?.focus();
  }, []);

  const confirmDelete = () => {
    setSheet({ open: true, busy: true, failed: false });
    void client.deleteResume().then((r) => {
      if (r.ok) {
        setResume(null);
        setDeletedNotice(true);
        setSheet({ open: false, busy: false, failed: false });
      } else {
        setSheet({ open: true, busy: false, failed: true });
      }
    });
  };

  const card = errorCard === null ? null : resumeErrorCard(errorCard);

  return (
    <main className={styles['page']}>
      <header className={styles['head']}>
        <Link to="/" className={styles['back']}>
          {TEXT.back}
        </Link>
        <h1 className={styles['title']}>{TEXT.title}</h1>
      </header>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx"
        hidden
        aria-label={TEXT.fileInputLabel}
        onChange={onInputChange}
      />
      {deletedNotice ? (
        <p role="status" className={styles['statusBar']}>
          <strong>{TEXT.deletedTitle}</strong>
          {TEXT.deletedBody}
        </p>
      ) : null}
      {phase.kind === 'loading' ? <p className={styles['hint']}>{TEXT.loading}</p> : null}
      {phase.kind === 'load-failed' ? (
        <div role="alert" className={styles['errcard']}>
          <p className={styles['errReason']}>{TEXT.loadFailed}</p>
          <button type="button" className={styles['btnGhost']} onClick={load}>
            {TEXT.retry}
          </button>
        </div>
      ) : null}
      {phase.kind === 'processing' || phase.kind === 'idle' ? (
        <div className={styles['layout']}>
          <div className={styles['main']}>
            {card === null ? null : (
              <div role="alert" className={styles['errcard']}>
                <h2 className={styles['errTitle']}>{card.title}</h2>
                <p className={styles['errReason']}>{card.reason}</p>
                {resume === null ? null : <p className={styles['errReason']}>{TEXT.keepOld}</p>}
                <button type="button" className={styles['btnGhost']} onClick={openPicker}>
                  {TEXT.reupload}
                </button>
              </div>
            )}
            {phase.kind === 'processing' ? (
              <section className={styles['panel']} aria-label="處理中">
                <div className={styles['panelHead']}>
                  <FileName name={phase.fileName} />
                  <span className={styles['eta']}>{TEXT.processingEta}</span>
                </div>
                <Steps step={phase.step} />
                <p className={styles['hint']}>{TEXT.processingStay}</p>
              </section>
            ) : resume === null ? (
              <section className={styles['drop']} aria-labelledby="resume-drop-h">
                <h2 id="resume-drop-h" className={styles['dropTitle']}>
                  {TEXT.dropTitle}
                </h2>
                <p className={styles['hint']}>{TEXT.dropBody}</p>
                <button type="button" className={styles['btnInk']} onClick={openPicker}>
                  {TEXT.chooseFile}
                </button>
                {fieldError === null ? null : (
                  <p role="alert" className={styles['fieldError']}>
                    {fieldError}
                  </p>
                )}
              </section>
            ) : (
              <section aria-label={TEXT.questionsHeading}>
                <QuestionList questions={resume.questions} />
              </section>
            )}
          </div>
          <aside className={styles['rail']} aria-label={TEXT.currentResume}>
            {phase.kind === 'processing' ? (
              <p className={styles['hint']}>{TEXT.processingRail}</p>
            ) : resume === null ? (
              <p className={styles['hint']}>{TEXT.emptyRail}</p>
            ) : (
              <div className={styles['filecard']}>
                <h2 className={styles['railTitle']}>{TEXT.currentResume}</h2>
                <FileName name={resume.fileName} />
                <p className={styles['meta']}>{`${formatMonthDay(resume.uploadedAt)} 上傳・${formatLabelOf(resume.fileName)}`}</p>
                <p className={styles['meta']}>{formatPiiRemoved(resume.piiRemoved)}</p>
                {fieldError === null ? null : (
                  <p role="alert" className={styles['fieldError']}>
                    {fieldError}
                  </p>
                )}
                <button type="button" className={styles['btnGhost']} onClick={openPicker}>
                  {TEXT.replace}
                </button>
                <button
                  type="button"
                  ref={deleteBtnRef}
                  className={styles['txtDanger']}
                  onClick={() => {
                    setSheet({ open: true, busy: false, failed: false });
                  }}
                >
                  {TEXT.remove}
                </button>
                <p className={styles['hint']}>{TEXT.replaceNote}</p>
              </div>
            )}
            <p className={styles['hint']}>{TEXT.privacy}</p>
          </aside>
        </div>
      ) : null}
      {sheet.open ? <DeleteSheet busy={sheet.busy} failed={sheet.failed} onConfirm={confirmDelete} onCancel={closeSheet} /> : null}
    </main>
  );
}
