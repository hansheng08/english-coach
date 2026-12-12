import type { Card, ProviderId } from '@english-coach/contracts';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';
import { Link } from 'react-router';
import { useApi } from '../../api';
import { AccountMenu } from '../../ui/AccountMenu';
import { ErrorCard } from '../../ui/ErrorCard';
import { ProviderMeta } from '../../ui/ProviderMeta';
import styles from './AddCard.module.css';
import { AlreadyIcon, SavedIcon, SpeakerIcon } from './BannerIcons';
import { streamErrorText } from './errors';
import { startGeneration, toStreamError } from './generation';
import type { Draft, GenState, Generation } from './generation';
import { canSpeak, speak } from './speech';

const PREFETCH_DELAY_MS = 600;
const RECENT_LIMIT = 5;
const EXAMPLES: readonly string[] = ['ramp up', 'push back on a deadline', '我想說「先別下結論」'];

type Banner = { readonly kind: 'saved' | 'duplicate'; readonly chunk: string };

/** 例句裡的 chunk 加底線（找不到就整句照顯示）。 */
function ExampleLine({ text, chunk }: { readonly text: string; readonly chunk: string }) {
  const at = text.toLowerCase().indexOf(chunk.toLowerCase());
  if (at === -1) return <p lang="en" className={styles['exampleEn']}>{text}</p>;
  return (
    <p lang="en" className={styles['exampleEn']}>
      {text.slice(0, at)}
      <span className={styles['hl']}>{text.slice(at, at + chunk.length)}</span>
      {text.slice(at + chunk.length)}
    </p>
  );
}

function Skeleton() {
  return <span className={styles['skeleton']} aria-hidden="true" />;
}

const MISSING = '8 秒內沒有產生。';

function Block({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className={styles['block']}>
      <p className={styles['label']}>{label}</p>
      {children}
    </div>
  );
}

function Result({ draft, state, provider }: { readonly draft: Draft; readonly state: GenState; readonly provider: ProviderId | null }) {
  const streaming = state.kind === 'streaming';
  const partial = state.kind === 'partial';
  const speakable = canSpeak();
  return (
    <section className={styles['card']} aria-label="產生的字卡">
      <div className={styles['chunkRow']}>
        <div className={styles['chunkText']}>
          <p lang="en" className={styles['chunk']}>
            {draft.chunk}
          </p>
          <p className={styles['meaning']}>{draft.meaningZh}</p>
        </div>
        {speakable ? (
          <button
            type="button"
            className={styles['speak']}
            aria-label={`播放 ${draft.chunk} 的發音`}
            onClick={() => {
              speak(draft.chunk);
            }}
          >
            <SpeakerIcon />
          </button>
        ) : null}
      </div>
      <Block label="例句">
        {draft.exampleEn !== undefined ? (
          <>
            <ExampleLine text={draft.exampleEn} chunk={draft.chunk} />
            {draft.exampleZh === undefined ? null : <p className={styles['exampleZh']}>{draft.exampleZh}</p>}
          </>
        ) : partial ? (
          <p className={styles['missing']}>{MISSING}</p>
        ) : (
          <Skeleton />
        )}
      </Block>
      <Block label="同義替換">
        {draft.synonyms !== undefined ? (
          <ul className={styles['chips']}>
            {draft.synonyms.map((s) => (
              <li key={s} lang="en" className={styles['syn']}>
                {s}
              </li>
            ))}
          </ul>
        ) : partial ? (
          <p className={styles['missing']}>{MISSING}</p>
        ) : (
          <Skeleton />
        )}
      </Block>
      {streaming ? (
        <p className={styles['progress']} role="status">
          <span className={styles['dot']} aria-hidden="true" />
          正在補例句和同義替換（8 秒內）
        </p>
      ) : null}
      {partial ? <p className={styles['partialNote']}>可以先加入，例句和同義替換會在加入後自動補上；也可以重新產生。</p> : null}
      {state.kind === 'ready' ? (
        <p className={styles['collectedNote']}>
          加入後是 Collected・
          {provider === null ? null : <ProviderMeta provider={provider} model={state.llmModel} />}
        </p>
      ) : null}
    </section>
  );
}

export function AddCardPage() {
  const { client } = useApi();
  const inputId = useId();
  const hintId = useId();
  const reasonId = useId();
  const recentId = useId();
  const [input, setInput] = useState('');
  const [gen, setGen] = useState<GenState | null>(null);
  const [prefetchOn, setPrefetchOn] = useState(false);
  const [provider, setProvider] = useState<ProviderId | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [recent, setRecent] = useState<readonly Card[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const activeRef = useRef<Generation | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const prefetchRef = useRef<Generation | null>(null);
  const lastPrefetched = useRef('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void client.getSettings().then((r) => {
      if (cancelled) return;
      // 讀不到設定就不預取：不在使用者還沒按下按鈕時偷偷呼叫模型。
      setPrefetchOn(r.ok && r.value.settings.cards.prefetch);
      setProvider(r.ok ? r.value.settings.llm.provider : null);
    });
    void client.listRecentManualCards(RECENT_LIMIT).then((r) => {
      if (!cancelled && r.ok) setRecent(r.value);
    });
    return () => {
      cancelled = true;
    };
  }, [client]);

  useEffect(
    () => () => {
      unsubRef.current?.();
      activeRef.current?.abort();
      prefetchRef.current?.abort();
    },
    [],
  );

  const dropPrefetch = useCallback(() => {
    prefetchRef.current?.abort();
    prefetchRef.current = null;
    lastPrefetched.current = '';
  }, []);

  const stopActive = useCallback(() => {
    unsubRef.current?.();
    unsubRef.current = null;
    activeRef.current?.abort();
    activeRef.current = null;
    setGen(null);
  }, []);

  // 預取（ADR-005）：輸入停 600 ms 先送；同一個輸入只送一次；輸入改變就中止上一個。
  useEffect(() => {
    const text = input.trim();
    const pre = prefetchRef.current;
    if (pre !== null && pre.input !== text) dropPrefetch();
    if (!prefetchOn || text === '' || lastPrefetched.current === text || activeRef.current !== null) return undefined;
    const id = setTimeout(() => {
      if (activeRef.current !== null) return;
      lastPrefetched.current = text;
      prefetchRef.current = startGeneration(client, text);
    }, PREFETCH_DELAY_MS);
    return () => {
      clearTimeout(id);
    };
  }, [client, dropPrefetch, input, prefetchOn]);

  const adopt = useCallback(
    (g: Generation) => {
      unsubRef.current?.();
      activeRef.current?.abort();
      activeRef.current = g;
      unsubRef.current = g.subscribe(setGen);
      setGen(g.state());
      setBanner(null);
      setSaveError(null);
    },
    [],
  );

  const generate = useCallback(
    (reuse: boolean) => {
      const text = input.trim();
      if (text === '') return;
      const pre = prefetchRef.current;
      if (reuse && pre !== null && pre.input === text) {
        prefetchRef.current = null;
        adopt(pre);
        return;
      }
      dropPrefetch();
      lastPrefetched.current = text;
      adopt(startGeneration(client, text));
    },
    [adopt, client, dropPrefetch, input],
  );

  const onSubmit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (gen !== null && (gen.kind === 'waiting' || gen.kind === 'streaming')) return;
    generate(true);
  };

  const onInput = (value: string) => {
    setInput(value);
    // 輸入改了，目前的結果不再對應這個輸入。
    if (activeRef.current !== null) stopActive();
    setSaveError(null);
  };

  const save = async () => {
    if (gen === null || (gen.kind !== 'ready' && gen.kind !== 'partial') || saving) return;
    const d = gen.draft;
    setSaving(true);
    const r = await client.createCard({
      chunk: d.chunk,
      meaningZh: d.meaningZh,
      ...(d.exampleEn === undefined ? {} : { exampleEn: d.exampleEn }),
      ...(d.synonyms === undefined ? {} : { synonyms: [...d.synonyms] }),
      sourceType: 'manual',
    });
    setSaving(false);
    if (!r.ok) {
      setSaveError(streamErrorText(toStreamError(r.error), new Date()));
      return;
    }
    if (r.value.alreadyCollected) {
      // 已收藏：不補齊、不加列、不算失敗（ARCH §4.22.10）。
      setBanner({ kind: 'duplicate', chunk: d.chunk });
    } else {
      void client.enrichCard(r.value.card.id); // 不等它（§4.17）。
      setBanner({ kind: 'saved', chunk: d.chunk });
      setRecent((list) => [r.value.card, ...list].slice(0, RECENT_LIMIT));
    }
    stopActive();
    dropPrefetch();
    setInput('');
    inputRef.current?.focus();
  };

  const busy = gen !== null && (gen.kind === 'waiting' || gen.kind === 'streaming');
  const draft = gen !== null && gen.kind !== 'waiting' && gen.kind !== 'failed' ? gen.draft : null;

  return (
    <div className={styles['page']}>
      <header className={styles['top']}>
        <Link to="/" className={styles['back']}>
          <span aria-hidden="true">← </span>
          回今天
        </Link>
        <AccountMenu />
      </header>
      <h1 className={styles['title']}>新增字卡</h1>
      <div className={styles['cols']}>
        <main className={styles['main']}>
          {banner === null ? null : (
            <p role="status" className={banner.kind === 'saved' ? styles['saved'] : styles['already']}>
              {banner.kind === 'saved' ? <SavedIcon /> : <AlreadyIcon />}
              <span>
                <b lang="en">{banner.chunk}</b>
                {banner.kind === 'saved' ? ' 已加入字卡（Collected）。可以接著新增下一個。' : ' 已經在你的字卡裡了，這次沒有再新增一張。'}
              </span>
            </p>
          )}
          <form className={styles['inputArea']} onSubmit={onSubmit}>
            <label htmlFor={inputId} className={styles['inputLabel']}>
              想收進字卡的說法
            </label>
            <p id={hintId} className={styles['hint']}>
              單字、英文短句，或中文想表達的意思
            </p>
            <input
              ref={inputRef}
              id={inputId}
              className={styles['input']}
              type="text"
              maxLength={200}
              autoComplete="off"
              placeholder="把問題追到根本原因"
              aria-describedby={hintId}
              value={input}
              onChange={(e) => {
                onInput(e.target.value);
              }}
            />
            <ul className={styles['examples']} aria-label="範例">
              {EXAMPLES.map((example) => (
                <li key={example}>
                  <button
                    type="button"
                    className={styles['example']}
                    onClick={() => {
                      onInput(example);
                      inputRef.current?.focus();
                    }}
                  >
                    {example}
                  </button>
                </li>
              ))}
            </ul>
            <button type="submit" className={styles['primary']} disabled={input.trim() === '' || busy}>
              {busy ? '產生中…' : '產生字卡'}
            </button>
          </form>

          {gen !== null && gen.kind === 'waiting' ? (
            <p className={styles['progress']} role="status">
              <span className={styles['dot']} aria-hidden="true" />
              正在找出核心語塊…
            </p>
          ) : null}
          {draft !== null && gen !== null ? <Result draft={draft} state={gen} provider={provider} /> : null}
          {gen !== null && gen.kind === 'failed' ? (
            <ErrorCard
              title="沒有產生字卡"
              reason={streamErrorText(gen.error, new Date())}
              primary={{ label: '到設定改用其他供應商', to: '/settings#providers' }}
              secondary={{ label: '回今天', to: '/' }}
              note="你輸入的文字還在，可以改用其他供應商後再按「產生字卡」。"
            />
          ) : null}

          {gen !== null && (gen.kind === 'streaming' || gen.kind === 'ready' || gen.kind === 'partial') ? (
            <div className={styles['actions']}>
              {gen.kind === 'streaming' ? (
                <>
                  <button type="button" className={styles['primary']} disabled aria-describedby={reasonId}>
                    補齊後才能加入
                  </button>
                  <p id={reasonId} className={styles['hint']}>
                    例句和同義替換補齊後才能加入，最多等 8 秒。
                  </p>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles['primary']}
                    disabled={saving}
                    onClick={() => {
                      void save();
                    }}
                  >
                    {gen.kind === 'ready' ? '加入字卡' : '先加入字卡'}
                  </button>
                  <button
                    type="button"
                    className={styles['secondary']}
                    disabled={saving}
                    onClick={() => {
                      generate(false);
                    }}
                  >
                    重新產生
                  </button>
                </>
              )}
            </div>
          ) : null}
          {saveError === null ? null : (
            <p role="alert" className={styles['saveError']}>
              沒有加入字卡：{saveError}
            </p>
          )}
        </main>

        <aside className={styles['rail']}>
          <section className={styles['railBlock']}>
            <p className={styles['railNote']}>新增字卡隨時可用，不算中午的步驟，也不影響打勾與連續。</p>
          </section>
          <section className={styles['railBlock']} aria-labelledby={recentId}>
            <div className={styles['recentHead']}>
              <h2 id={recentId} className={styles['railTitle']}>
                最近新增
              </h2>
              <p className={styles['recentNote']}>最多 5 筆・都是 Collected</p>
            </div>
            {recent.length === 0 ? (
              <p className={styles['railNote']}>還沒有手動新增的字卡。</p>
            ) : (
              <ul className={styles['recent']}>
                {recent.map((card) => (
                  <li key={card.id} className={styles['recentRow']}>
                    <span lang="en" className={styles['recentChunk']}>
                      {card.chunk}
                    </span>
                    {card.meaningZh === null ? null : <span className={styles['recentMeaning']}>{card.meaningZh}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
