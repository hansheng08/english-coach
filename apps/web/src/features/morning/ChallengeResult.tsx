import { stripBreaks } from '@english-coach/contracts';
import type { NewsChunk, ShadowItem, ShadowResult } from '@english-coach/contracts';
import { diffWords } from '@english-coach/domain';
import { CheckIcon } from '../../ui/icons';
import { PROVIDER_LABELS } from '../../ui/provider-labels';
import { useCollect } from './collect';
import { CollectButton, CollectNote } from './CollectUi';
import styles from './Challenge.module.css';
import { metricsMet, percent } from './ChallengeState';

function Metric({ label, value, criterion, met }: { readonly label: string; readonly value: string; readonly criterion: string; readonly met: boolean }) {
  return (
    <div className={styles['metric']} data-met={met ? 'true' : 'false'}>
      <dt className={styles['metricLabel']}>{label}</dt>
      <dd className={styles['metricValue']}>{value}</dd>
      <dd className={styles['metricNote']}>
        {met ? <CheckIcon /> : null}
        {criterion}
      </dd>
    </div>
  );
}

/** 「你說的」：漏字刪除線加底色，多說的字用底線標出。 */
function Said({ item, result }: { readonly item: ShadowItem; readonly result: ShadowResult }) {
  const words = diffWords(item.text, result.recognizedText);
  return (
    <p className={styles['said']} lang="en" data-said="true">
      {words.map((w, i) => (
        <span key={i}>
          {i === 0 ? '' : ' '}
          {w.kind === 'missed' ? (
            <del className={styles['missed']} data-diff="missed">
              {w.text}
            </del>
          ) : (
            <span className={w.kind === 'extra' ? styles['extra'] : undefined} data-diff={w.kind}>
              {w.text}
            </span>
          )}
        </span>
      ))}
    </p>
  );
}

/** 本句核心語塊「存成字卡」：回饋放在面板內，不浮動（TechLead 決定）。 */
function SaveCard({ item, core }: { readonly item: ShadowItem; readonly core: NewsChunk }) {
  const { state, run } = useCollect(() => undefined);
  return (
    <div className={styles['save']}>
      <div className={styles['saveRow']}>
        <p className={styles['saveChunk']} lang="en">
          {core.chunk}
        </p>
        <CollectButton
          state={state}
          label="存成字卡"
          blocked={false}
          className={styles['saveBtn'] ?? ''}
          onCollect={() => {
            run({
              chunk: core.chunk,
              sourceSentence: stripBreaks(item.text),
              sourceType: 'shadowing',
              ...(core.meaning_zh === '' ? {} : { meaningZh: core.meaning_zh }),
            });
          }}
        />
      </div>
      <CollectNote state={state} />
    </div>
  );
}

/** 結果面板（`morning.md` 跟讀闖關、AC-06）：逐字正確率、語速、發音分數、逐字比對、解鎖句、存字卡。 */
export function ChallengeResult({
  item,
  result,
  index,
  total,
  core,
}: {
  readonly item: ShadowItem;
  readonly result: ShadowResult;
  readonly index: number;
  readonly total: number;
  readonly core: NewsChunk | null;
}) {
  const met = metricsMet(result);
  const last = index + 1 >= total;
  const providers = [result.meta.sttProvider, result.meta.pronProvider]
    .filter((p) => p !== null)
    .map((p) => PROVIDER_LABELS[p])
    .join('・');
  return (
    <section className={styles['result']} aria-label="結果" data-passed={result.passed ? 'true' : 'false'}>
      <dl className={styles['metrics']}>
        <Metric label="逐字正確率" value={percent(result.accuracy)} criterion="達標 ≥ 80%" met={met.accuracy} />
        <Metric label="語速" value={percent(result.speedRatio)} criterion="達標 ≥ 70%" met={met.speed} />
        <div className={styles['metric']}>
          <dt className={styles['metricLabel']}>發音分數</dt>
          <dd className={styles['metricValue']}>{result.pronScore === null ? '無' : String(Math.round(result.pronScore))}</dd>
          <dd className={styles['metricNote']}>只供參考，不影響解鎖</dd>
        </div>
      </dl>
      {result.passed ? (
        <p className={styles['unlock']} role="status">
          <CheckIcon />
          {last ? '全部過關' : `第 ${String(index + 2)} 句解鎖了`}
        </p>
      ) : null}
      <h3 className={styles['subhead']}>你說的</h3>
      <Said item={item} result={result} />
      <h3 className={styles['subhead']}>原句</h3>
      <p className={styles['original']} lang="en" data-original="true">
        {item.text}
      </p>
      {providers === '' ? null : <p className={styles['meta']}>{providers}</p>}
      {core === null ? null : <SaveCard item={item} core={core} />}
    </section>
  );
}
