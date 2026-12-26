import { err, ok, toApiErrorBody } from '@english-coach/contracts';
import type { PlayerDeps } from '../audio/player';
import type { ApiClient } from './client';
import { ttsResolver } from './tts-resolve';

// 語音 Blob 快取（T-071，AC-T71-1～4）：只放記憶體。key 是 `/tts` 回應的 `path`（內容雜湊，已含語音與文字）。
// `audio/` 不連網，所以快取放在這裡，包住 `ttsResolver` 給播放器。

type Entry = { readonly url: string; readonly durationMs: number | null };

export const TTS_CACHE_MAX = 40;
export const PRELOAD_CONCURRENCY = 2;

/** Map 的插入順序就是最近使用順序（最舊在最前）。 */
const entries = new Map<string, Entry>();
/** 句子文字 → `path`；播放同一句時不必再呼叫 `/tts`。 */
const textToPath = new Map<string, string>();
const controllers = new Set<AbortController>();
/** 清空時加一：下載途中遇到清空就不存。 */
let generation = 0;

function revoke(url: string): void {
  if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

/** 清空：對每個 Blob 網址 `revokeObjectURL`，並取消尚未完成的預載。 */
export function clearTtsCache(): void {
  generation += 1;
  for (const c of controllers) c.abort();
  controllers.clear();
  for (const e of entries.values()) revoke(e.url);
  entries.clear();
  textToPath.clear();
}

function touch(path: string): Entry | undefined {
  const hit = entries.get(path);
  if (hit === undefined) return undefined;
  entries.delete(path);
  entries.set(path, hit);
  return hit;
}

function evictOverflow(): void {
  while (entries.size > TTS_CACHE_MAX) {
    const oldest = entries.keys().next();
    if (oldest.done === true) return;
    const key = oldest.value;
    const e = entries.get(key);
    if (e !== undefined) revoke(e.url);
    entries.delete(key);
    for (const [text, p] of textToPath) if (p === key) textToPath.delete(text);
  }
}

/** 沒有 `fetch` 或 `URL.createObjectURL` 就不快取（同步判斷，播放路徑不多等任何一輪）。 */
const canDownload = (): boolean => typeof fetch === 'function' && typeof URL.createObjectURL === 'function';

async function download(url: string, signal: AbortSignal | undefined): Promise<Blob | null> {
  try {
    const res = await fetch(url, signal === undefined ? undefined : { signal });
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
}

/** 下載並存入；任何一步失敗回 `null`（不快取，呼叫端退回 signed URL）。 */
async function fetchAndStore(path: string, text: string | null, signedUrl: string, durationMs: number | null, signal?: AbortSignal): Promise<Entry | null> {
  const gen = generation;
  const blob = await download(signedUrl, signal);
  if (blob === null || gen !== generation) return null;
  let url: string;
  try {
    url = URL.createObjectURL(blob);
  } catch {
    return null;
  }
  // 同一 path 已有快取（預載與播放競爭）：沿用既有網址，它可能正被 <audio> 播放；只釋放這次多建的網址。
  const existing = touch(path);
  if (existing !== undefined) {
    revoke(url);
    if (text !== null) textToPath.set(text, path);
    return existing;
  }
  const stored: Entry = { url, durationMs };
  entries.set(path, stored);
  if (text !== null) textToPath.set(text, path);
  evictOverflow();
  return stored;
}

/** 有快取的 `resolve`：第一次照舊取 signed URL 並下載；之後直接回 Blob 網址。 */
export function cachedTtsResolver(client: ApiClient): PlayerDeps['resolve'] {
  const base = ttsResolver(client);
  return async (source) => {
    switch (source.kind) {
      case 'text': {
        const known = textToPath.get(source.text);
        const hit = known === undefined ? undefined : touch(known);
        if (hit !== undefined) return ok({ url: hit.url, durationMs: hit.durationMs });
        const r = await client.tts(source.text);
        if (!r.ok) return err(toApiErrorBody(r.error).error);
        const stored = canDownload() ? await fetchAndStore(r.value.path, source.text, r.value.audioUrl, r.value.durationMs) : null;
        return ok(stored ?? { url: r.value.audioUrl, durationMs: r.value.durationMs });
      }
      case 'path': {
        const hit = touch(source.path);
        if (hit !== undefined) return ok({ url: hit.url, durationMs: hit.durationMs });
        const resolved = await base(source);
        if (!resolved.ok) return resolved;
        const stored = canDownload() ? await fetchAndStore(source.path, null, resolved.value.url, resolved.value.durationMs) : null;
        return stored === null ? resolved : ok(stored);
      }
      default: {
        const unreachable: never = source;
        return unreachable;
      }
    }
  };
}

/**
 * 背景預載這些句子（與按播放時相同的 `text` 來源）：最多同時 `PRELOAD_CONCURRENCY` 個；已在快取的不重抓；失敗靜默。
 * 回傳取消函式；快取被清空時也會取消。不經過播放器。
 */
export function preloadTts(client: ApiClient, texts: readonly string[]): () => void {
  const ctl = new AbortController();
  controllers.add(ctl);
  const queue = [...new Set(texts)];
  let next = 0;
  const isAborted = (): boolean => ctl.signal.aborted;
  const worker = async (): Promise<void> => {
    while (!isAborted()) {
      const text = queue[next];
      next += 1;
      if (text === undefined) return;
      const known = textToPath.get(text);
      if (known !== undefined && entries.has(known)) continue;
      try {
        const r = await client.tts(text);
        if (isAborted() || !r.ok) continue;
        if (canDownload()) await fetchAndStore(r.value.path, text, r.value.audioUrl, r.value.durationMs, ctl.signal);
      } catch {
        // 預載失敗一律靜默。
      }
    }
  };
  void Promise.all(Array.from({ length: PRELOAD_CONCURRENCY }, () => worker())).then(() => {
    controllers.delete(ctl);
  });
  return () => {
    ctl.abort();
    controllers.delete(ctl);
  };
}
