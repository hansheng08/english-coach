import styles from './Morning.module.css';

/** 早上第 1 步的操作說明（AC-T72-7）：原生 `details`／`summary`，預設展開，鍵盤可操作。 */
export function ShadowGuide() {
  return (
    <details className={styles['guide']} open>
      <summary className={styles['guideSummary']}>怎麼練習</summary>
      <ol className={styles['guideSteps']}>
        <li>按「播放」聽發音。</li>
        <li>按「開始跟唸」唸 2 遍，唸完可按「唸完了」。</li>
        <li>點虛線詞或反白文字查意思、收進字卡。</li>
      </ol>
    </details>
  );
}
