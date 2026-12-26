// @vitest-environment jsdom
import { ArticleIdSchema, PlanDateSchema, StoragePathSchema, UserIdSchema, err, ok } from '@english-coach/contracts';
import type { DailyPlan, TtsResponse } from '@english-coach/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../test/setup';
import { clearPlanCache, peekPlan, refreshCachedPlan, rememberPlan } from './plan-cache';
import type { CachedPlan } from './plan-cache';
import { makeTestApiClient } from './test/fakes';
import { TTS_CACHE_MAX, cachedTtsResolver, clearTtsCache, preloadTts } from './tts-cache';

const UID = '11111111-1111-4111-8111-111111111111';
const pathOf = (n: number) => StoragePathSchema.parse(`${UID}/tts/${String(n)}.wav`);
const ttsResponse = (n: number): TtsResponse => ({
  audioUrl: `https://signed.example/${String(n)}`,
  path: pathOf(n),
  durationMs: 1000 + n,
  cached: false,
  meta: { ttsProvider: 'azure-speech', voice: 'azure:en-US-AvaNeural' },
});

const plan = (date: string, over: Partial<CachedPlan> = {}): CachedPlan => ({
  status: 'ready',
  planDate: PlanDateSchema.parse(date),
  plannedCategory: 'ai',
  actualCategory: 'ai',
  categorySkipped: [],
  isFallbackArticle: false,
  article: {
    id: ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'),
    title: 't',
    sourceName: 's',
    originalUrl: 'https://e.example',
    rewrittenText: 'x',
    sentences: [],
    chunks: [],
  },
  shadowItems: [],
  noonItems: [],
  cardIds: [],
  tonightQuestion: null,
  seedRemaining: null,
  meta: null,
  fallbackReason: null,
  noonFallbackReason: null,
  ...over,
});

let created: string[] = [];
let revoked: string[] = [];
let fetchMock: ReturnType<typeof vi.fn<() => Promise<unknown>>>;

beforeEach(() => {
  created = [];
  revoked = [];
  fetchMock = vi.fn<() => Promise<unknown>>(() => Promise.resolve({ ok: true, blob: () => Promise.resolve(new Blob(['x'])) }));
  vi.stubGlobal('fetch', fetchMock);
  URL.createObjectURL = () => {
    const u = `blob:test/${String(created.length)}`;
    created.push(u);
    return u;
  };
  URL.revokeObjectURL = (u: string) => {
    revoked.push(u);
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('T-071 語音快取', () => {
  it('(AC-T71-1) (TC-1) 同一句第二次播放不再呼叫 tts 也不再下載（text 與 path 來源）', async () => {
    const tts = vi.fn(() => Promise.resolve(ok(ttsResponse(1))));
    const ttsSignedUrl = vi.fn(() => Promise.resolve(ok('https://signed.example/p')));
    const resolve = cachedTtsResolver(makeTestApiClient({ tts, ttsSignedUrl }));
    const first = await resolve({ kind: 'text', text: 'hello' });
    const second = await resolve({ kind: 'text', text: 'hello' });
    expect(first.ok && first.value.url).toBe('blob:test/0');
    expect(second.ok && second.value.url).toBe('blob:test/0');
    expect(tts).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // path 來源：第一次取 signed URL 並下載，第二次直接用 Blob 網址。
    await resolve({ kind: 'path', path: pathOf(2) });
    const again = await resolve({ kind: 'path', path: pathOf(2) });
    expect(again.ok && again.value.url).toBe('blob:test/1');
    expect(ttsSignedUrl).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // text 來源取得的 path 也能被 path 來源命中。
    await resolve({ kind: 'path', path: pathOf(1) });
    expect(ttsSignedUrl).toHaveBeenCalledTimes(1);
  });

  it('(AC-T71-2) (TC-2) 下載失敗或沒有 createObjectURL 時用 signed URL，不快取；錯誤不快取', async () => {
    const tts = vi.fn(() => Promise.resolve(ok(ttsResponse(1))));
    const resolve = cachedTtsResolver(makeTestApiClient({ tts }));
    fetchMock.mockImplementation(() => Promise.reject(new Error('net')));
    const failed = await resolve({ kind: 'text', text: 'a' });
    expect(failed.ok && failed.value.url).toBe('https://signed.example/1');
    await resolve({ kind: 'text', text: 'a' });
    expect(tts).toHaveBeenCalledTimes(2);
    expect(created).toHaveLength(0);

    fetchMock.mockImplementation(() => Promise.resolve({ ok: true, blob: () => Promise.resolve(new Blob(['x'])) }));
    Reflect.deleteProperty(URL, 'createObjectURL');
    const noUrl = await resolve({ kind: 'text', text: 'a' });
    expect(noUrl.ok && noUrl.value.url).toBe('https://signed.example/1');

    const bad = cachedTtsResolver(makeTestApiClient({ tts: () => Promise.resolve(err({ kind: 'internal', message: 'q' })) }));
    const r = await bad({ kind: 'text', text: 'z' });
    expect(r.ok).toBe(false);
  });

  it('(AC-T71-3) (TC-3) 清空 revoke 每個網址；第 41 筆淘汰最久未用的一筆', async () => {
    let n = 0;
    const tts = vi.fn(() => {
      n += 1;
      return Promise.resolve(ok(ttsResponse(n)));
    });
    const resolve = cachedTtsResolver(makeTestApiClient({ tts }));
    for (let i = 0; i < TTS_CACHE_MAX; i += 1) await resolve({ kind: 'text', text: `s${String(i)}` });
    await resolve({ kind: 'text', text: 's0' }); // s0 剛用過，最久未用的變成 s1
    await resolve({ kind: 'text', text: 'overflow' });
    expect(revoked).toEqual(['blob:test/1']);
    clearTtsCache();
    expect(revoked).toHaveLength(1 + TTS_CACHE_MAX);
    const after = await resolve({ kind: 'text', text: 's0' });
    expect(after.ok).toBe(true);
    expect(tts).toHaveBeenCalledTimes(TTS_CACHE_MAX + 2);
  });

  it('(AC-T71-4) (TC-11) 預載：同時最多 2 個、已在快取的不重抓、之後播放不再呼叫 tts', async () => {
    let active = 0;
    let peak = 0;
    let n = 0;
    const tts = vi.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      await Promise.resolve();
      active -= 1;
      n += 1;
      return ok(ttsResponse(n));
    });
    const client = makeTestApiClient({ tts });
    await cachedTtsResolver(client)({ kind: 'text', text: 's0' });
    tts.mockClear();
    preloadTts(client, ['s0', 's1', 's2', 's3', 's4']);
    await vi.waitFor(() => {
      expect(tts).toHaveBeenCalledTimes(4);
      expect(created.length).toBe(5);
    });
    expect(peak).toBeLessThanOrEqual(2);
    tts.mockClear();
    const played = await cachedTtsResolver(client)({ kind: 'text', text: 's3' });
    expect(played.ok && played.value.url.startsWith('blob:')).toBe(true);
    expect(tts).not.toHaveBeenCalled();
  });

  it('(AC-T71-4) (TC-13) 預載取消或失敗都靜默，之後正常播放照舊', async () => {
    const tts = vi.fn((text: string) => (text === 'bad' ? Promise.reject(new Error('x')) : Promise.resolve(ok(ttsResponse(7)))));
    const client = makeTestApiClient({ tts });
    const cancel = preloadTts(client, ['bad', 'good']);
    await vi.waitFor(() => {
      expect(tts).toHaveBeenCalledTimes(2);
    });
    cancel();
    const stop = preloadTts(client, ['a', 'b', 'c', 'd', 'e', 'f']);
    clearTtsCache();
    stop();
    const calls = tts.mock.calls.length;
    await new Promise((r) => setTimeout(r, 5));
    expect(tts.mock.calls.length).toBeLessThanOrEqual(calls + 2);
    const normal = await cachedTtsResolver(client)({ kind: 'text', text: 'later' });
    expect(normal.ok).toBe(true);
  });
});

describe('T-071 計畫快取', () => {
  const NOW = new Date('2026-12-26T02:00:00Z'); // 台北 2026-12-26 10:00
  const session = (id: string) => () => Promise.resolve(ok({ userId: UserIdSchema.parse(id), email: 'a@b.c' }));
  const flush = () => new Promise((r) => setTimeout(r, 0));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('(AC-T71-6) (TC-6) 只有 ready 寫入；跨台北日期不用；登出（清空）後不用', async () => {
    const client = makeTestApiClient({ getSession: session(UID) });
    rememberPlan(client, ok<DailyPlan>({ status: 'pending', planDate: PlanDateSchema.parse('2026-12-26') }));
    rememberPlan(client, err({ kind: 'internal', message: 'x' }));
    await flush();
    expect(peekPlan()).toBeNull();
    rememberPlan(client, ok<DailyPlan>(plan('2026-12-26')));
    await flush();
    expect(peekPlan()?.planDate).toBe('2026-12-26');
    expect(peekPlan(new Date('2026-12-26T17:00:00Z'))).toBeNull(); // 台北已是 12/27
    clearPlanCache();
    expect(peekPlan()).toBeNull();
  });

  it('(AC-T71-6) (TC-6) 換使用者：背景確認時清空並改用新結果；同一人的 pending／失敗保留快取（TC-5）', async () => {
    const shown = plan('2026-12-26');
    const other = makeTestApiClient({ getSession: session(UID) });
    rememberPlan(other, ok<DailyPlan>(shown));
    await flush();
    const pending = ok<DailyPlan>({ status: 'pending', planDate: PlanDateSchema.parse('2026-12-26') });
    expect((await refreshCachedPlan(other, shown, () => Promise.resolve(pending))).kind).toBe('keep');
    expect((await refreshCachedPlan(other, shown, () => Promise.resolve(err({ kind: 'internal', message: 'x' })))).kind).toBe('keep');
    const changed = ok<DailyPlan>(plan('2026-12-26', { isFallbackArticle: true }));
    expect((await refreshCachedPlan(other, shown, () => Promise.resolve(changed))).kind).toBe('use');
    const stranger = makeTestApiClient({ getSession: session('22222222-2222-4222-8222-222222222222') });
    const out = await refreshCachedPlan(stranger, shown, () => Promise.resolve(pending));
    expect(out.kind).toBe('use');
    expect(peekPlan()).toBeNull();
  });
});

describe('T-071-fix1 回歸', () => {
  const session = (id: string) => () => Promise.resolve(ok({ userId: UserIdSchema.parse(id), email: 'a@b.c' }));
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('(AC-T71-4) (TC-1) 預載與播放競爭同一 path，後完成者不得 revoke 既有網址', async () => {
    const resolvers: (() => void)[] = [];
    fetchMock.mockImplementation(
      () =>
        new Promise((res) => {
          resolvers.push(() => {
            res({ ok: true, blob: () => Promise.resolve(new Blob(['x'])) });
          });
        }),
    );
    const client = makeTestApiClient({ tts: () => Promise.resolve(ok(ttsResponse(5))) });
    const playing = cachedTtsResolver(client)({ kind: 'text', text: 'race' });
    preloadTts(client, ['race']);
    await vi.waitFor(() => {
      expect(resolvers).toHaveLength(2);
    });
    resolvers[0]?.();
    const first = await playing;
    const playUrl = first.ok ? first.value.url : '';
    expect(playUrl.startsWith('blob:')).toBe(true);
    resolvers[1]?.();
    await vi.waitFor(() => {
      expect(created).toHaveLength(2);
    });
    expect(revoked).not.toContain(playUrl);
    const again = await cachedTtsResolver(client)({ kind: 'text', text: 'race' });
    expect(again.ok && again.value.url).toBe(playUrl);
  });

  it('(AC-T71-6) (TC-3) getSession 失敗時清空計畫與語音快取並採用本次結果', async () => {
    const shown = plan('2026-12-26');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-26T02:00:00Z'));
    try {
      rememberPlan(makeTestApiClient({ getSession: session(UID) }), ok<DailyPlan>(shown));
      await flush();
      expect(peekPlan(new Date(), UID)).not.toBeNull();
      expect(peekPlan(new Date(), '22222222-2222-4222-8222-222222222222')).toBeNull();
      await cachedTtsResolver(makeTestApiClient({ tts: () => Promise.resolve(ok(ttsResponse(3))) }))({ kind: 'text', text: 'mine' });
      const broken = makeTestApiClient({ getSession: () => Promise.resolve(err({ kind: 'internal', message: 'x' })) });
      const pending = ok<DailyPlan>({ status: 'pending', planDate: PlanDateSchema.parse('2026-12-26') });
      const out = await refreshCachedPlan(broken, shown, () => Promise.resolve(pending));
      expect(out.kind).toBe('use');
      expect(peekPlan()).toBeNull();
      expect(revoked).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('T-071 測試隔離', () => {
  it('(AC-T71-9) (TC-10) 寫入快取後，下一個測試開始時是空的', async () => {
    const client = makeTestApiClient({ getSession: () => Promise.resolve(ok({ userId: UserIdSchema.parse(UID), email: 'a@b.c' })) });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
    rememberPlan(client, ok<DailyPlan>(plan(today)));
    await new Promise((r) => setTimeout(r, 0));
    expect(peekPlan()).not.toBeNull();
    await cachedTtsResolver(makeTestApiClient({ tts: () => Promise.resolve(ok(ttsResponse(9))) }))({ kind: 'text', text: 'iso' });
  });

  it('(AC-T71-9) (TC-10) 前一個測試殘留的計畫與語音都已清空', async () => {
    expect(peekPlan()).toBeNull();
    const tts = vi.fn(() => Promise.resolve(ok(ttsResponse(9))));
    await cachedTtsResolver(makeTestApiClient({ tts }))({ kind: 'text', text: 'iso' });
    expect(tts).toHaveBeenCalledTimes(1);
  });
});
