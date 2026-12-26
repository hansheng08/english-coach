import type { Settings, SettingsPatch } from '@english-coach/contracts';

/**
 * 把 patch 合併進現值（ARCHITECTURE §4.15.2 規則 2～4）：
 * `llm`／`stt`／`pronunciation`／`tts`／`cards` 逐鍵覆蓋；`srs`／`news` 整組取代；`ui.m2_seen` 取聯集。
 * 付費兩個鍵不會被碰（patch 型別裡沒有它們）。純函式；合併後要再跑一次 `SettingsSchema`（規則 6），由呼叫端做。
 */
export function mergeSettings(current: Settings, patch: SettingsPatch): Settings {
  const m2 = [...new Set([...current.ui.m2_seen, ...(patch.ui?.m2_seen ?? [])])].sort((a, b) => a - b);
  return {
    ...current,
    llm: overlay(current.llm, patch.llm),
    stt: overlay(current.stt, patch.stt),
    pronunciation: overlay(current.pronunciation, patch.pronunciation),
    tts: overlay(current.tts, patch.tts),
    cards: overlay(current.cards, patch.cards),
    srs: patch.srs ?? current.srs,
    news: patch.news ?? current.news,
    ui: { ...current.ui, m2_seen: m2, shadow_auto_listen: patch.ui?.shadow_auto_listen ?? current.ui.shadow_auto_listen },
  };
}

/** `exactOptionalPropertyTypes` 下 partial 的值可能是 undefined；展開前把它們拿掉，避免蓋掉原值。 */
function overlay<T extends object>(base: T, part: { readonly [K in keyof T]?: T[K] | undefined } | undefined): T {
  if (part === undefined) return base;
  const defined = Object.fromEntries(Object.entries(part).filter(([, v]) => v !== undefined));
  return { ...base, ...defined };
}
