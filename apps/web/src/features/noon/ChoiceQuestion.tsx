import { sampleWithSeed } from '@english-coach/domain';
import { useMemo, useState } from 'react';
import styles from './Noon.module.css';
import { Highlight, QuestionFrame, RatingBar } from './parts';
import type { RateProps } from './parts';
import { randomSeed } from './session';
import type { NoonCardView } from './session';

/** 模式 A 選項題（`noon.md` §1）：簡單說法 → 選出專業說法；4 個選項＝3 個干擾＋chunk，每次顯示的順序由 `crypto.getRandomValues` 的種子決定（§4.14.4）。 */
export function ChoiceQuestion({ view, rate }: { readonly view: NoonCardView; readonly rate: RateProps }) {
  const { card, item } = view;
  const [seed] = useState(randomSeed);
  const [picked, setPicked] = useState<string | null>(null);
  const options = useMemo(() => sampleWithSeed([...(item.distractors ?? []), card.chunk], 4, seed), [item.distractors, card.chunk, seed]);
  const correct = picked === card.chunk;

  return (
    <>
      <QuestionFrame chip="模式 A・選出專業說法" state={card.schedule.state}>
        <p className={styles['label']}>簡單說法</p>
        <p className={styles['stem']} lang="en">
          {item.plain_en}
        </p>
        {item.cloze_en === null ? null : (
          <p className={styles['cloze']} lang="en">
            {item.cloze_en}
          </p>
        )}
        <p className={styles['ask']}>哪一個是比較專業的說法？</p>
        <ul className={styles['options']} aria-label="選項">
          {options.map((option) => {
            const isPicked = picked === option;
            const isAnswer = option === card.chunk;
            const mark = picked === null ? null : isAnswer ? '✓' : isPicked ? '✕' : null;
            return (
              <li key={option}>
                <button
                  type="button"
                  lang="en"
                  className={`${styles['option'] ?? ''} ${picked !== null && isAnswer ? (styles['optionRight'] ?? '') : ''} ${isPicked && !isAnswer ? (styles['optionWrong'] ?? '') : ''}`}
                  aria-disabled={picked !== null}
                  onClick={() => {
                    if (picked === null) setPicked(option);
                  }}
                >
                  <span>{option}</span>
                  {mark === null ? null : (
                    <span aria-hidden="true" className={styles['optionMark']}>
                      {mark}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        <div className={styles['answer']} role="status">
          {picked === null ? null : (
            <>
              <p className={correct ? styles['verdictRight'] : styles['verdictWrong']}>
                <span aria-hidden="true">{correct ? '✓ ' : '✕ '}</span>
                {correct ? '答對' : `答錯，答案是 ${card.chunk}`}
              </p>
              {card.exampleEn === null ? null : (
                <p className={styles['example']} lang="en">
                  <Highlight text={card.exampleEn} chunk={card.chunk} />
                </p>
              )}
            </>
          )}
        </div>
      </QuestionFrame>
      {picked === null ? null : <RatingBar card={card} rate={rate} />}
    </>
  );
}
