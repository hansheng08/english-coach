import type { PlanMeta } from '@english-coach/contracts';
import { MODEL_LABELS, PROVIDER_LABELS, VOICE_LABELS } from '../../ui/provider-labels';
import styles from './Morning.module.css';

function joinNames(parts: readonly (string | null)[]): string {
  return parts.filter((p): p is string => p !== null).join('・');
}

/** 「本次備料：{文字}；{朗讀}」的內容（`morning.md`「本次備料名稱一行」）；沒有任何名稱回 `null`。不補值。 */
export function prepMetaText(meta: PlanMeta | null): string | null {
  if (meta === null) return null;
  const text = joinNames([
    meta.llmProvider === null ? null : PROVIDER_LABELS[meta.llmProvider],
    meta.llmModel === null ? null : MODEL_LABELS[meta.llmModel],
  ]);
  const voice = joinNames([
    meta.ttsProvider === null ? null : PROVIDER_LABELS[meta.ttsProvider],
    meta.ttsVoice === null ? null : VOICE_LABELS[meta.ttsVoice],
  ]);
  const groups = [text, voice === '' ? '' : `朗讀 ${voice}`].filter((g) => g !== '');
  return groups.length === 0 ? null : `本次備料：${groups.join('；')}`;
}

/** 文章卡片最下方的小字；不可點、不用 `aria-live`。 */
export function PrepMetaLine({ meta }: { readonly meta: PlanMeta | null }) {
  const text = prepMetaText(meta);
  if (text === null) return null;
  return (
    <p className={styles['prepMeta']} data-testid="prep-meta">
      {text}
    </p>
  );
}
