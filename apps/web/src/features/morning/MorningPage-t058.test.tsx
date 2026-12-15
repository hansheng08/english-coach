// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ArticleIdSchema, NtdSchema, PlanDateSchema, SettingsSchema, SlotStartSchema, err, ok } from '@english-coach/contracts';
import type { PlanFailure, PlanMeta } from '@english-coach/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { MODEL_LABELS, PROVIDER_LABELS, VOICE_LABELS } from '../../ui/provider-labels';
import { MorningPage } from './MorningPage';
import type { ReadyPlan } from './planFlow';

afterEach(() => {
  cleanup();
});

/** 本檔位於 apps/web/src/features/morning/，往上五層是 repo 根；路徑以字串相接，不用 node:path 與 process。 */
const THIS_FILE = fileURLToPath(new URL(import.meta.url));
const REPO_ROOT = `${THIS_FILE.slice(0, THIS_FILE.lastIndexOf('/') + 1)}../../../../../`;
const readRepo = (rel: string): string => readFileSync(`${REPO_ROOT}${rel}`, 'utf8');
const MORNING = 'apps/web/src/features/morning';

const META_FULL: PlanMeta = { llmProvider: 'gemini', llmModel: 'gemini-3.5-flash-lite', ttsProvider: 'azure-speech', ttsVoice: 'azure:en-US-AvaNeural' };
const META_NULL: PlanMeta = { llmProvider: null, llmModel: null, ttsProvider: null, ttsVoice: null };

function makePlan(over: Partial<ReadyPlan> = {}): ReadyPlan {
  return {
    status: 'ready',
    planDate: PlanDateSchema.parse('2026-11-29'),
    plannedCategory: 'ai',
    actualCategory: 'ai',
    categorySkipped: [],
    isFallbackArticle: false,
    article: {
      id: ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'),
      title: 'Mock article',
      sourceName: 'Mock Source',
      originalUrl: 'https://example.com/original',
      rewrittenText: 'The chip line opened.',
      sentences: ['The chip line / opened.'],
      chunks: [{ chunk: 'chip line', meaning_zh: '晶片產線', sentence_index: 0 }],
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
  };
}

function reason(error: Partial<PlanFailure['error']> & Pick<PlanFailure['error'], 'kind'>, timeoutSec: number | null = null): PlanFailure {
  return { step: 'news', error: { message: 'x', retryable: false, ...error }, timeout_sec: timeoutSec, failed_at: '2026-11-29T04:30:00+08:00' };
}

function renderMorning(plan: ReadyPlan, getSettings?: ApiClient['getSettings']) {
  const client: Partial<ApiClient> = {
    planToday: () => Promise.resolve(ok(plan)),
    getSettings:
      getSettings ??
      (() => Promise.resolve(ok({ settings: SettingsSchema.parse({}), slotStart: SlotStartSchema.parse({}), paidUsageThisMonthNtd: NtdSchema.parse(0) }))),
    noonToday: () => Promise.resolve(err({ kind: 'internal', message: 'x' })),
    getArticlePublishedAt: () => Promise.resolve(ok('2026-11-24T04:00:00+00:00')),
    checkin: () => Promise.resolve(ok(null)),
    markArticleRead: () => Promise.resolve(ok(null)),
  };
  return render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={['/morning']}>
        <MorningPage />
      </MemoryRouter>
    </ApiProvider>,
  );
}

async function ready(): Promise<void> {
  await screen.findByText('早上｜第 1 步，共 2 步');
  await screen.findByRole('link', { name: '原文：Mock Source' });
}

describe('prep meta line', () => {
  it('(AC-T58-2) (TC-1) meta null shows no line', async () => {
    renderMorning(makePlan({ meta: null }));
    await ready();
    expect(screen.queryByTestId('prep-meta')).toBeNull();
    expect(screen.queryByText(/本次備料/u)).toBeNull();
  });

  it('(AC-T58-2) (TC-1) four null names show no line', async () => {
    renderMorning(makePlan({ meta: META_NULL }));
    await ready();
    expect(screen.queryByTestId('prep-meta')).toBeNull();
  });

  it('(AC-T58-2) (TC-1) LLM only: shows the two LLM names and no voice', async () => {
    renderMorning(makePlan({ meta: { ...META_NULL, llmProvider: 'gemini', llmModel: 'gemini-3.5-flash-lite' } }));
    await ready();
    expect((await screen.findByTestId('prep-meta')).textContent).toBe('本次備料：Gemini・Gemini 3.5 Flash-Lite');
  });

  it('(AC-T58-2) (TC-1) one field per group shows only that field', async () => {
    renderMorning(makePlan({ meta: { ...META_NULL, llmProvider: 'gemini-paid', ttsVoice: 'azure:en-US-AvaNeural' } }));
    await ready();
    expect((await screen.findByTestId('prep-meta')).textContent).toBe('本次備料：Gemini（付費）；朗讀 Ava（女聲）');
  });

  it('(AC-T58-2) (TC-1) TTS only: shows the voice group', async () => {
    renderMorning(makePlan({ meta: { ...META_NULL, ttsProvider: 'azure-speech', ttsVoice: 'azure:en-US-AvaNeural' } }));
    await ready();
    expect((await screen.findByTestId('prep-meta')).textContent).toBe('本次備料：朗讀 Azure 語音・Ava（女聲）');
  });

  it('(AC-T58-2) (TC-2) null meta is not filled from current settings', async () => {
    const getSettings = vi.fn<ApiClient['getSettings']>(() =>
      Promise.resolve(
        ok({
          settings: SettingsSchema.parse({}), // 預設值本身就是 gemini／gemini-3.5-flash-lite／azure 朗讀
          slotStart: SlotStartSchema.parse({}),
          paidUsageThisMonthNtd: NtdSchema.parse(0),
        }),
      ),
    );
    renderMorning(makePlan({ meta: null }), getSettings);
    await ready();
    await vi.waitFor(() => {
      expect(getSettings).toHaveBeenCalled();
    });
    expect(screen.queryByTestId('prep-meta')).toBeNull();
    expect(screen.queryByText(/Gemini/u)).toBeNull();
  });

  it('(AC-T58-4) (TC-4) names come from the label tables, not raw ids', async () => {
    renderMorning(makePlan({ meta: META_FULL }));
    await ready();
    const text = (await screen.findByTestId('prep-meta')).textContent;
    expect(text).toBe(
      `本次備料：${PROVIDER_LABELS.gemini}・${MODEL_LABELS['gemini-3.5-flash-lite']}；朗讀 ${PROVIDER_LABELS['azure-speech']}・${VOICE_LABELS['azure:en-US-AvaNeural']}`,
    );
    expect(text).not.toContain('gemini-3.5');
    expect(text).not.toContain('azure:');
  });

  it('(AC-T58-1) (TC-7) the line sits after the article text inside the article, not in the rail', async () => {
    renderMorning(makePlan({ meta: META_FULL }));
    await ready();
    const line = await screen.findByTestId('prep-meta');
    const article = line.closest('article');
    expect(article).not.toBeNull();
    const last = article?.lastElementChild;
    expect(last).toBe(line);
    expect(line.getAttribute('role')).toBeNull();
    expect(line.getAttribute('aria-live')).toBeNull();
  });
});

describe('fallback reason line', () => {
  it('(AC-T58-3) (TC-3) a provider reason replaces the second paragraph of the note', async () => {
    renderMorning(makePlan({ isFallbackArticle: true, fallbackReason: reason({ kind: 'quota_exhausted', provider: 'gemini', capability: 'llm' }) }));
    expect(await screen.findByText('原因：Gemini 的免費額度用完了（語言模型）。')).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('今天沒有新文章，這是 11/24 的文章');
    expect(screen.queryByText(/三類今天都沒有新文章/u)).toBeNull();
  });

  it('(AC-T58-3) (TC-3) null reason on a fallback article keeps only the existing note', async () => {
    renderMorning(makePlan({ isFallbackArticle: true, fallbackReason: null }));
    expect(await screen.findByText('AI、軟體工程、半導體產業三類今天都沒有新文章，改用最近一篇還沒讀過的文章。')).toBeTruthy();
    expect(screen.queryByText(/原因：/u)).toBeNull();
  });

  it('(AC-T58-2) (TC-3) a normal article with null reason shows no note and no reason', async () => {
    renderMorning(makePlan());
    await ready();
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.queryByText(/原因：/u)).toBeNull();
  });

  it('(AC-T58-3) (TC-3) a reason on a non-fallback article is still shown (not hidden)', async () => {
    renderMorning(makePlan({ isFallbackArticle: false, fallbackReason: reason({ kind: 'unavailable', provider: 'gemini' }) }));
    expect(await screen.findByText('原因：Gemini 暫時無法使用。')).toBeTruthy();
  });

  it('(AC-T58-1) (TC-3) the name line and the note do not affect each other', async () => {
    renderMorning(makePlan({ isFallbackArticle: true, meta: null, fallbackReason: reason({ kind: 'rate_limited', provider: 'gemini' }) }));
    expect(await screen.findByText('原因：Gemini 暫時太忙。')).toBeTruthy();
    expect(screen.queryByTestId('prep-meta')).toBeNull();
  });
});

describe('layout across widths', () => {
  it.each([360, 412, 768, 1280, 1440])('(AC-T58-5) (TC-5) the line is rendered at %i px wide', async (width) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
    renderMorning(makePlan({ meta: META_FULL, isFallbackArticle: true, fallbackReason: reason({ kind: 'timeout', provider: 'gemini' }, 8) }));
    const line = await screen.findByTestId('prep-meta');
    expect(line.textContent).toContain('本次備料：');
    expect(await screen.findByText('原因：Gemini 超過 8 秒沒有回應。')).toBeTruthy();
    const css = readRepo(`${MORNING}/Morning.module.css`);
    const rule = /\.prepMeta\s*\{([^}]*)\}/u.exec(css)?.[1] ?? '';
    expect(rule).toContain('overflow-wrap: anywhere');
    expect(rule).not.toMatch(/display:\s*none/u);
    expect(rule).not.toMatch(/\bwhite-space:\s*nowrap/u);
  });
});

describe('design constraints', () => {
  it('(AC-T58-6) (TC-6) new code has no prototype import, direct fetch, supabase-js or colour literals', () => {
    const files = [readRepo(`${MORNING}/PrepMetaLine.tsx`), readRepo(`${MORNING}/MorningPage.tsx`), readRepo('apps/web/src/ui/error-messages.ts')];
    for (const src of files) {
      expect(src).not.toMatch(/design\/prototype/u);
      expect(src).not.toMatch(/\bfetch\s*\(/u);
      expect(src).not.toMatch(/@supabase\//u);
    }
    const css = readRepo(`${MORNING}/Morning.module.css`);
    const rule = /\.prepMeta\s*\{([^}]*)\}/u.exec(css)?.[1] ?? '';
    expect(rule).toContain('var(--font-size-caption)');
    expect(rule).toContain('var(--color-ink-2)');
    expect(rule).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(|animation|transition/iu);
  });

  it('(AC-T58-1) (TC-7) every user-visible sentence is found in the screens specs', () => {
    const specs = readRepo('docs/design/screens/morning.md') + readRepo('docs/design/screens/prep.md');
    for (const s of ['本次備料：', '朗讀 ', '原因：', '的免費額度用完了（', '暫時太忙', '暫時無法使用', '沒有回應', '還沒設定金鑰', '的金鑰無效或沒有權限', '不支援目前的伺服器地區', '語言模型回傳的內容格式不對', '發生未預期的錯誤']) {
      expect(specs).toContain(s);
    }
  });
});
