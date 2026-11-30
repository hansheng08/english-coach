import { recallPrompt } from '@english-coach/domain';
import { useState } from 'react';
import styles from './Noon.module.css';
import { ActionBar, Highlight, QuestionFrame, RatingBar } from './parts';
import type { RateProps } from './parts';
import type { NoonCardView } from './session';

type PromptKind = 'plain' | 'cloze' | 'meaning';

/** 題幹標籤與問句（`noon.md` §1a）；題幹文字一律是 `recallPrompt` 給的，前端不自己組。 */
const PROMPTS: Record<PromptKind, { readonly label: string; readonly ask: string }> = {
  plain: { label: '簡單說法', ask: '專業說法怎麼說？先在心裡想好，再看答案。' },
  cloze: { label: '克漏字句', ask: '空格裡的專業說法是什麼？先在心裡想好，再看答案。' },
  meaning: { label: '中文意思', ask: '英文的專業說法怎麼說？先在心裡想好，再看答案。' },
};

/** 模式 A 自行回想：先「看答案」才有評分鈕；看了不能收回。 */
export function RecallQuestion({ view, rate }: { readonly view: NoonCardView; readonly rate: RateProps }) {
  const { card, item } = view;
  const [revealed, setRevealed] = useState(false);
  const prompt = recallPrompt({ state: card.schedule.state, exampleEn: card.exampleEn, meaningZh: card.meaningZh }, item);
  if (prompt === null) return null;
  const { label, ask } = PROMPTS[prompt.kind];
  const english = prompt.kind !== 'meaning';

  return (
    <>
      <QuestionFrame chip="模式 A・自行回想" state={card.schedule.state}>
        <p className={styles['label']}>{label}</p>
        <p className={prompt.kind === 'cloze' ? styles['cloze'] : styles['stem']} {...(english ? { lang: 'en' } : {})}>
          {prompt.text}
        </p>
        <p className={styles['ask']}>{ask}</p>
        <div className={revealed ? styles['answer'] : styles['answerEmpty']} role="status">
          {revealed ? (
            <>
              <p className={styles['label']}>答案</p>
              <p className={styles['answerChunk']} lang="en">
                {card.chunk}
              </p>
              {prompt.kind === 'meaning' || card.meaningZh === null ? null : <p>{card.meaningZh}</p>}
              {card.exampleEn === null ? null : (
                <p className={styles['example']} lang="en">
                  <Highlight text={card.exampleEn} chunk={card.chunk} />
                </p>
              )}
            </>
          ) : (
            '按「看答案」後顯示在這裡'
          )}
        </div>
      </QuestionFrame>
      {revealed ? (
        <RatingBar card={card} rate={rate} />
      ) : (
        <ActionBar>
          <button
            type="button"
            className={styles['primary']}
            onClick={() => {
              setRevealed(true);
            }}
          >
            看答案
          </button>
          <p className={styles['rateHint']}>看完答案再評分</p>
        </ActionBar>
      )}
    </>
  );
}
