import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../../api';
import styles from './SettingsPage.module.css';

type Summary = { readonly fileName: string; readonly questionCount: number } | null | 'unknown';

function splitName(name: string): { readonly base: string; readonly ext: string } {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? { base: name, ext: '' } : { base: name.slice(0, dot), ext: name.slice(dot) };
}

/** 設定頁「履歷」列（settings.md；resume.md §3）：有履歷 → `{檔名}・{題數} 題`，沒有 → 「還沒上傳」；讀不到時只留連結。 */
export function ResumeRow() {
  const { client } = useApi();
  const [summary, setSummary] = useState<Summary>('unknown');

  useEffect(() => {
    let cancelled = false;
    void client.getResume().then((r) => {
      if (cancelled) return;
      if (!r.ok) setSummary('unknown');
      else setSummary(r.value === null ? null : { fileName: r.value.fileName, questionCount: r.value.questions.length });
    });
    return () => {
      cancelled = true;
    };
  }, [client]);

  return (
    <>
      <Link to="/resume" className={styles['linkRow']}>
        履歷與面試題
      </Link>
      {summary === 'unknown' ? null : summary === null ? (
        <p className={styles['hint']}>還沒上傳</p>
      ) : (
        <p className={[styles['hint'], styles['resumeSummary']].join(' ')}>
          <span className={styles['resumeName']} title={summary.fileName}>
            <span className={styles['resumeBase']}>{splitName(summary.fileName).base}</span>
            <span className={styles['resumeExt']}>{splitName(summary.fileName).ext}</span>
          </span>
          <span className={styles['resumeCount']}>{`・${String(summary.questionCount)} 題`}</span>
        </p>
      )}
    </>
  );
}
