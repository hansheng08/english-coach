import { useMemo, useState } from 'react';
import styles from './Noon.module.css';
import { ActionBar, QuestionFrame, RatingBar } from './parts';
import type { RateProps } from './parts';
import { isOrderCorrect } from './session';
import type { NoonCardView } from './session';

type Tile = { readonly id: number; readonly text: string };

/** 模式 B（`noon.md` §1）：中文情境＋照 `shuffled_order` 打散的語塊；點語塊放進答案列，再點放回題庫。 */
export function OrderQuestion({ view, rate }: { readonly view: NoonCardView; readonly rate: RateProps }) {
  const { card, item } = view;
  const blocks = item.blocks;
  const tiles = useMemo<readonly Tile[]>(
    () => (item.shuffled_order ?? []).flatMap((blockIndex, id) => {
      const text = blocks?.[blockIndex];
      return text === undefined ? [] : [{ id, text }];
    }),
    [item.shuffled_order, blocks],
  );
  const [placed, setPlaced] = useState<readonly number[]>([]);
  const [checked, setChecked] = useState(false);
  if (blocks === null) return null;

  const textOf = (id: number) => tiles.find((tile) => tile.id === id)?.text ?? '';
  const pool = tiles.filter((tile) => !placed.includes(tile.id));
  const missing = blocks.length - placed.length;
  const correct = checked && isOrderCorrect(placed.map(textOf), blocks);

  return (
    <>
      <QuestionFrame chip="模式 B・把語塊排回句子" state={card.schedule.state}>
        <p className={styles['label']}>中文情境</p>
        <p className={styles['stem']}>{item.context_zh}</p>
        <p className={styles['ask']}>點語塊，照順序排成一句英文。</p>
        <ol className={styles['slots']} aria-label="答案列" lang="en">
          {placed.map((id) => (
            <li key={id}>
              <button
                type="button"
                className={styles['tile']}
                aria-disabled={checked}
                onClick={() => {
                  if (!checked) setPlaced(placed.filter((p) => p !== id));
                }}
              >
                {textOf(id)}
              </button>
            </li>
          ))}
        </ol>
        <ul className={styles['pool']} aria-label="題庫" lang="en">
          {pool.map((tile) => (
            <li key={tile.id}>
              <button
                type="button"
                className={styles['tile']}
                aria-disabled={checked}
                onClick={() => {
                  if (!checked) setPlaced([...placed, tile.id]);
                }}
              >
                {tile.text}
              </button>
            </li>
          ))}
        </ul>
        <div className={checked ? styles['answer'] : styles['answerEmpty']} role="status">
          {checked ? (
            <>
              <p className={correct ? styles['verdictRight'] : styles['verdictWrong']}>
                <span aria-hidden="true">{correct ? '✓ ' : '✕ '}</span>
                {correct ? '答對' : '答錯'}
              </p>
              <p className={styles['example']} lang="en">
                {blocks.join(' ')}
              </p>
            </>
          ) : null}
        </div>
      </QuestionFrame>
      {checked ? (
        <RatingBar card={card} rate={rate} />
      ) : (
        <ActionBar>
          <button
            type="button"
            className={styles['primary']}
            disabled={missing > 0}
            onClick={() => {
              setChecked(true);
            }}
          >
            {missing > 0 ? `還差 ${String(missing)} 個語塊` : '檢查答案'}
          </button>
        </ActionBar>
      )}
    </>
  );
}
