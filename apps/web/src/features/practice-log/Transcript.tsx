// 單次頁的逐字稿與 Senior 版（唯讀，growth.md §3）：標記只看不點，沿用診斷畫面的三種標記樣式。
import type { ReactNode } from 'react';
import type { DiagnosisMark, SeniorSentence, UpgradeChunk } from '@english-coach/contracts';
import styles from './PracticeLog.module.css';

export const MARK_LABELS: Readonly<Record<DiagnosisMark['type'], string>> = { grammar: '文法', filler: '贅詞', plain: '太口語' };
const MARK_TYPES: readonly DiagnosisMark['type'][] = ['grammar', 'filler', 'plain'];

/** 標記不重疊：依起點排序，和前一個重疊的略過。 */
function usableMarks(marks: readonly DiagnosisMark[], wordCount: number): readonly DiagnosisMark[] {
  const sorted = [...marks].sort((a, b) => a.span.start - b.span.start);
  const kept: DiagnosisMark[] = [];
  let end = 0;
  for (const m of sorted) {
    if (m.span.start < end || m.span.end > wordCount) continue;
    kept.push(m);
    end = m.span.end;
  }
  return kept;
}

export function TranscriptText({
  words,
  marks,
  pauseAfter,
  transcript,
}: {
  readonly words: readonly string[];
  readonly marks: readonly DiagnosisMark[];
  readonly pauseAfter: readonly number[];
  readonly transcript: string | null;
}) {
  if (words.length === 0 || (marks.length === 0 && pauseAfter.length === 0)) {
    return (
      <p lang="en" className={styles['transcript']}>
        {transcript ?? words.join(' ')}
      </p>
    );
  }
  const nodes: ReactNode[] = [];
  const kept = usableMarks(marks, words.length);
  const pause = (i: number): ReactNode =>
    pauseAfter.includes(i) ? (
      <span key={`p${String(i)}`} className={styles['pz']} data-pause="true" role="img" aria-label="停頓超過 2 秒">
        {' '}
        ‖
      </span>
    ) : null;
  let i = 0;
  while (i < words.length) {
    const mark = kept.find((m) => m.span.start === i);
    if (mark === undefined) {
      nodes.push(<span key={`w${String(i)}`}> {words[i]}</span>, pause(i));
      i += 1;
      continue;
    }
    const text = words.slice(mark.span.start, mark.span.end).join(' ');
    nodes.push(
      <span key={`m${String(i)}`}>
        {' '}
        <span
          className={styles['mk']}
          data-type={mark.type}
          title={`${MARK_LABELS[mark.type]}${mark.suggestion === null ? '' : `：${mark.suggestion}`}`}
          data-mark="true"
        >
          {text}
        </span>
      </span>,
      pause(mark.span.end - 1),
    );
    i = mark.span.end;
  }
  return (
    <p lang="en" className={styles['transcript']}>
      {nodes}
    </p>
  );
}

export function Legend() {
  return (
    <ul className={styles['legend']} aria-label="圖例">
      {MARK_TYPES.map((type) => (
        <li key={type} className={styles['legendItem']}>
          <span className={styles['mk']} data-type={type} aria-hidden="true">
            abc
          </span>
          {MARK_LABELS[type]}
        </li>
      ))}
      <li className={styles['legendItem']}>
        <span className={styles['pz']} aria-hidden="true">
          ‖
        </span>
        停頓超過 2 秒
      </li>
    </ul>
  );
}

/** 一句 Senior 版：這一句的升級語塊加粗底線（`.up`）。 */
function SeniorLine({ sentence, chunks }: { readonly sentence: string; readonly chunks: readonly UpgradeChunk[] }) {
  const lower = sentence.toLowerCase();
  const ranges = chunks
    .map((c) => ({ start: lower.indexOf(c.chunk.toLowerCase()), length: c.chunk.length }))
    .filter((r) => r.start >= 0)
    .sort((a, b) => a.start - b.start);
  const nodes: ReactNode[] = [];
  let at = 0;
  for (const r of ranges) {
    if (r.start < at) continue;
    nodes.push(sentence.slice(at, r.start), <u key={r.start} className={styles['up']}>{sentence.slice(r.start, r.start + r.length)}</u>);
    at = r.start + r.length;
  }
  nodes.push(sentence.slice(at));
  return <p lang="en" className={styles['senior']}>{nodes}</p>;
}

export function SeniorText({ senior, upgradeChunks }: { readonly senior: readonly SeniorSentence[]; readonly upgradeChunks: readonly UpgradeChunk[] }) {
  return (
    <div className={styles['seniorBox']}>
      {senior.map((s, i) => (
        <SeniorLine key={i} sentence={s.text} chunks={upgradeChunks.filter((c) => c.senior_index === i)} />
      ))}
    </div>
  );
}
