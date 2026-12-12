import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import type { CardLookupResponse, CreateCardRequest } from '@english-coach/contracts';
import { useApi } from '../../api';
import { CloseIcon, InfoIcon } from '../../ui/icons';
import { MODEL_LABELS, PROVIDER_LABELS } from '../../ui/provider-labels';
import { CollectButton, CollectNote } from './CollectUi';
import { lookupReason, useCollect } from './collect';
import styles from './Lookup.module.css';
import { CARD_WIDTH_PX, LOOKUP_TIMEOUT_MS } from './selection';
import type { SelectionTarget } from './selection';

/** 反白後中文意思的四種樣子（`morning.md` 增補 §1 的表）；`tooLong` 是超過 80 字元不查。 */
type LookupView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly response: CardLookupResponse }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'offline' }
  | { readonly kind: 'tooLong' };

const FORMAT_HINT = '只能收錄英文字母組成的詞句，數字和符號不能收進字卡。';
const TOO_LONG_HINT = '選的範圍太長，沒辦法查中文意思。請改選短一點的詞句。';

/** 送 `lookupSelection`；新的選取會讓這個元件被換掉（`key`），舊結果晚到不顯示。 */
function useLookup(target: SelectionTarget): { readonly view: LookupView; readonly retry: () => void; readonly busy: boolean } {
  const { client } = useApi();
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<LookupView>(target.tooLong ? { kind: 'tooLong' } : { kind: 'loading' });

  useEffect(() => {
    if (target.tooLong) return undefined;
    let live = true;
    setView({ kind: 'loading' });
    const fail = (view: LookupView): void => {
      if (!live) return;
      live = false;
      setView(view);
    };
    const timer = setTimeout(() => {
      fail({ kind: 'failed', reason: lookupReason({ kind: 'timeout', message: 'lookup timed out', provider: 'gemini', capability: 'llm' }, LOOKUP_TIMEOUT_MS / 1000) });
    }, LOOKUP_TIMEOUT_MS);
    void client.lookupSelection({ selection: target.text, sentence: target.sentence }).then((r) => {
      clearTimeout(timer);
      if (!live) return;
      live = false;
      if (r.ok) setView({ kind: 'ok', response: r.value });
      else if (!window.navigator.onLine) setView({ kind: 'offline' });
      else setView({ kind: 'failed', reason: lookupReason(r.error) });
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, target.tooLong, target.text, target.sentence, attempt]);

  return {
    view,
    busy: view.kind === 'loading',
    retry: () => {
      setAttempt((n) => n + 1);
    },
  };
}

function Meaning({ view }: { readonly view: LookupView }) {
  switch (view.kind) {
    case 'loading':
      return (
        <p className={styles['lkLoading']}>
          <span className={styles['skeleton']} aria-hidden="true" />
          <span className={styles['dots']} aria-hidden="true">
            <span className={styles['dot']} />
            <span className={styles['dot']} />
            <span className={styles['dot']} />
          </span>
          查中文意思…
        </p>
      );
    case 'ok':
      return (
        <>
          <p className={styles['lkMeaning']}>{view.response.meaningZh}</p>
          <p className={styles['lkMeta']}>{`${PROVIDER_LABELS[view.response.meta.provider]}・${MODEL_LABELS[view.response.meta.llmModel]}`}</p>
        </>
      );
    case 'failed':
      return (
        <p className={styles['lkHint']} role="status">
          <InfoIcon />
          <span>
            <strong className={styles['lkHintHead']}>這次沒查到中文意思。</strong>
            <span>{`原因：${view.reason}按「＋ 收錄」照樣會建卡，意思之後再試著補上。`}</span>
          </span>
        </p>
      );
    case 'offline':
      return (
        <p className={styles['lkHint']} role="status">
          <InfoIcon />
          <span>
            <strong className={styles['lkHintHead']}>這次沒查到中文意思。</strong>
            <span>原因：沒有連上網路。連上網路後才能收錄。</span>
          </span>
        </p>
      );
    case 'tooLong':
      return (
        <p className={styles['lkHint']} role="status">
          <InfoIcon />
          <span>{TOO_LONG_HINT}</span>
        </p>
      );
    default: {
      const unreachable: never = view;
      return unreachable;
    }
  }
}

/**
 * 反白後的查詢列（觸控，底部）與小卡（滑鼠，選取下方）：同一組內容（`morning.md` 增補 §1～§3）。
 * 出現時不搶焦點；`holdRef` 在收錄卡出現期間為 true，讓選取被清掉時不收起。
 */
export function LookupPanel({
  target,
  holdRef,
  panelRef,
  onCollected,
  onClose,
}: {
  readonly target: SelectionTarget;
  readonly holdRef: RefObject<boolean>;
  readonly panelRef: RefObject<HTMLDivElement | null>;
  readonly onCollected: (chunk: string) => void;
  readonly onClose: () => void;
}) {
  const { view, retry, busy } = useLookup(target);
  const collect = useCollect(onCollected);
  const settled = collect.state.kind === 'done' || collect.state.kind === 'dup';

  useEffect(() => {
    holdRef.current = settled;
    return () => {
      holdRef.current = false;
    };
  }, [holdRef, settled]);

  // 觸控：成功（含重複）後清除選取，Android 原生選單跟著收起。
  useEffect(() => {
    if (settled && target.touch) window.getSelection()?.removeAllRanges();
  }, [settled, target.touch]);

  const blocked = target.chunk === null || view.kind === 'offline';
  const place = target.touch
    ? undefined
    : { left: `${String(target.anchor.left)}px`, top: `${String(target.anchor.top)}px`, width: `${String(CARD_WIDTH_PX)}px` };
  const className = [styles['panel'], target.touch ? styles['bar'] : styles['card'], !target.touch && target.anchor.above ? styles['above'] : '']
    .filter((c) => c !== undefined && c !== '')
    .join(' ');

  const collectNow = (): void => {
    if (target.chunk === null) return;
    const req: CreateCardRequest = {
      chunk: target.chunk,
      sourceSentence: target.sentence,
      sourceType: 'news',
      ...(view.kind === 'ok' ? { meaningZh: view.response.meaningZh } : {}),
    };
    collect.run(req);
  };

  return (
    <div
      ref={panelRef}
      className={className}
      style={place}
      role="dialog"
      aria-label="反白的詞句"
      data-placement={target.touch ? 'bar' : target.anchor.above ? 'card-above' : 'card-below'}
    >
      {settled ? (
        <CollectNote state={collect.state} />
      ) : (
        <>
          <p className={styles['lkQ']} lang="en">
            {target.text}
          </p>
          <div aria-live="polite">
            <Meaning view={view} />
          </div>
          {target.chunk === null ? (
            <p className={styles['lkHint']}>
              <InfoIcon />
              <span>{FORMAT_HINT}</span>
            </p>
          ) : null}
          <CollectNote state={collect.state} />
        </>
      )}
      <div className={styles['actions']}>
        <CollectButton state={collect.state} label="＋ 收錄" blocked={blocked} onCollect={collectNow} className={styles['collectBtn'] ?? ''} />
        {view.kind === 'failed' || view.kind === 'offline' ? (
          <button
            type="button"
            className={styles['again']}
            aria-disabled={busy ? 'true' : undefined}
            onClick={() => {
              if (!busy) retry();
            }}
          >
            再查一次
          </button>
        ) : null}
        <button type="button" className={styles['closeBtn']} aria-label="關閉" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
    </div>
  );
}
