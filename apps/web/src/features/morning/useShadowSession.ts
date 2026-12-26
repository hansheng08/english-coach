import { useEffect, useRef, useSyncExternalStore } from 'react';
import { stripBreaks } from '@english-coach/contracts';
import type { NewsChunk } from '@english-coach/contracts';
import type { ApiClient } from '../../api';
import { cachedTtsResolver } from '../../api/tts-cache';
import { browserShadowDeps, createShadowSession } from './shadow-session';
import type { ShadowDeps, ShadowSession, ShadowView } from './shadow-session';

/**
 * 閱讀頁的跟唸（一個頁面一個）：離開頁面時先停播並釋放麥克風。`deps` 只給測試換掉瀏覽器物件。
 * `onAllDone` 在每個語塊都計滿時呼叫一次。
 */
export function useShadowSession(opts: {
  readonly client: ApiClient;
  readonly chunks: readonly NewsChunk[];
  readonly sentences: readonly string[];
  readonly deps: ShadowDeps | undefined;
  readonly onAllDone: () => void;
}): { readonly session: ShadowSession; readonly view: ShadowView } {
  const onAllDone = useRef(opts.onAllDone);
  onAllDone.current = opts.onAllDone;
  const ref = useRef<ShadowSession | null>(null);
  ref.current ??= createShadowSession({
    deps: opts.deps ?? browserShadowDeps(),
    chunks: opts.chunks.map((c) => ({ sentence: stripBreaks(opts.sentences[c.sentence_index] ?? '') })),
    resolve: cachedTtsResolver(opts.client),
    onAllDone: () => {
      onAllDone.current();
    },
  });
  const session = ref.current;
  const view = useSyncExternalStore(session.subscribe, session.getView);
  useEffect(
    () => () => {
      session.stop();
    },
    [session],
  );
  return { session, view };
}
