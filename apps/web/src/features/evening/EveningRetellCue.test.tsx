// @vitest-environment jsdom
import { AnswerIdSchema, ArticleIdSchema, err, ok, PlanDateSchema, QuestionIdSchema } from '@english-coach/contracts';
import type { AppError, ChunkHits, DailyPlan, EveningAnswerRequest, EveningAnswerResponse, Result } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient, EveningRetellSource } from '../../api/client';
import { makeTestApiRuntime } from '../../api/test/fakes';
import type { PendingRecording, PendingRecordingStore } from '../../storage/pending-recordings';
import { keptLine } from './EveningMessages';
import type { EveningBrowserDeps } from './EveningRecorder';
import { EveningRetellCuePage } from './EveningRetellCuePage';

afterEach(() => {
  cleanup();
});

const FIRST_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');
const NO_SCRIPT_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e02');
const QUESTION_ID = QuestionIdSchema.parse('00000000-0000-4000-a000-000000000001');
const UPLOAD_ID = '00000000-0000-4000-8000-0000000000bb';

const CHUNKS = [
  { chunk: 'spend my evenings', meaning_zh: '把晚上時間花在', example_en: 'I spend my evenings reading.', senior_index: 0 },
  { chunk: 'keeps my speaking sharp', meaning_zh: '讓口說維持敏銳', example_en: 'Daily practice keeps my speaking sharp.', senior_index: 1 },
  { chunk: 'practice every day', meaning_zh: '每天練習', example_en: 'I practice every day.', senior_index: 2 },
] as const;

const makeSource = (selected: readonly number[]): EveningRetellSource => ({
  questionId: QUESTION_ID,
  senior: ['I usually spend my evenings practicing English.'],
  upgradeChunks: CHUNKS,
  selectedUpgradeIndexes: selected,
});

const plan: DailyPlan = {
  status: 'ready',
  planDate: PlanDateSchema.parse('2026-11-29'),
  plannedCategory: 'ai',
  actualCategory: 'semiconductor',
  categorySkipped: [],
  isFallbackArticle: false,
  article: {
    id: ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'),
    title: 'Mock article',
    sourceName: 'Mock Source',
    originalUrl: 'https://example.com/mock',
    rewrittenText: 'The yield rate rose.',
    sentences: ['The yield rate / rose.'],
    chunks: [{ chunk: 'yield rate', meaning_zh: '良率', sentence_index: 0 }],
  },
  shadowItems: [],
  noonItems: [],
  cardIds: [],
  tonightQuestion: { id: QUESTION_ID, text: 'Tell me about a hard fault.', category: 'behavioral', citedExperience: null },
  seedRemaining: null,
  meta: null,
  fallbackReason: null,
  noonFallbackReason: null,
};

function memoryStore() {
  const rows = new Map<string, PendingRecording>();
  const store: PendingRecordingStore = {
    put: (r) => {
      rows.set(r.id, r);
      return Promise.resolve(ok(null));
    },
    get: (id) => Promise.resolve(ok(rows.get(id) ?? null)),
    list: () => Promise.resolve(ok([...rows.values()])),
    remove: (id) => {
      rows.delete(id);
      return Promise.resolve(ok(null));
    },
  };
  return { store, rows };
}

/** 假的瀏覽器物件：麥克風、MediaRecorder、IndexedDB、計時器。 */
function makeBrowser(micError?: Error) {
  const { store, rows } = memoryStore();
  type FakeRecorder = ReturnType<EveningBrowserDeps['recorder']['createMediaRecorder']>;
  let recorder: FakeRecorder | null = null;
  const getUserMedia = vi.fn(() =>
    micError === undefined ? Promise.resolve({ getTracks: () => [{ stop: vi.fn() }] }) : Promise.reject(micError),
  );
  const deps: EveningBrowserDeps = {
    recorder: {
      getUserMedia,
      createMediaRecorder: () => {
        const rec: FakeRecorder = {
          start: () => undefined,
          stop: () => {
            rec.onstop?.({});
          },
          ondataavailable: null,
          onstop: null,
          onerror: null,
        };
        recorder = rec;
        return rec;
      },
      isTypeSupported: () => true,
      now: () => 0,
      schedule: () => () => undefined,
      holdUpdate: () => () => undefined,
    },
    openStore: () => Promise.resolve(ok(store)),
    newUploadId: () => UPLOAD_ID,
    nowIso: () => '2026-11-29T13:30:00.000Z',
  };
  return {
    deps,
    rows,
    emit: () => recorder?.ondataavailable?.({ data: { size: 3, arrayBuffer: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer) } }),
  };
}

const hits = (answerId = NO_SCRIPT_ID): ChunkHits => ({ answerId, kind: 'no_script', hits: [], score: 0, targetCount: 0, fullHitCount: 0 });

type Setup = {
  readonly source?: EveningRetellSource;
  readonly submit?: ApiClient['submitEveningAnswer'];
  readonly chunks?: ApiClient['chunksEveningAnswer'];
  readonly mic?: Error;
};

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
};

async function renderCue(s: Setup = {}) {
  const browser = makeBrowser(s.mic);
  const submit = vi.fn<(req: EveningAnswerRequest) => Promise<Result<EveningAnswerResponse, AppError>>>(
    s.submit ?? (() => Promise.resolve(ok({ answerId: NO_SCRIPT_ID, transcript: 'I spend my evenings reading.' }))),
  );
  const chunks = vi.fn<ApiClient['chunksEveningAnswer']>(s.chunks ?? ((id) => Promise.resolve(ok(hits(id)))));
  const upload = vi.fn<ApiClient['uploadEveningAudio']>(() => Promise.resolve(ok(null)));
  const source = s.source ?? makeSource([0, 2]);
  const runtime = makeTestApiRuntime({
    client: {
      readEveningRetellSource: () => Promise.resolve(ok(source)),
      planToday: () => Promise.resolve(ok(plan)),
      uploadEveningAudio: upload,
      submitEveningAnswer: submit,
      chunksEveningAnswer: chunks,
      checkin: () => Promise.resolve(ok(null)),
    },
  });
  const view = render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter initialEntries={[`/evening/cue/${FIRST_ID}`]}>
        <Routes>
          <Route path="/evening/cue/:answerId" element={<EveningRetellCuePage deps={browser.deps} />} />
          <Route path="/evening/result/:answerId" element={<p>RESULT PAGE</p>} />
          <Route path="/evening" element={<p>EVENING PAGE</p>} />
          <Route path="/" element={<p>HOME</p>} />
        </Routes>
      </MemoryRouter>
    </ApiProvider>,
  );
  await flush();
  return { ...view, browser, submit, chunks, upload };
}

/** 按「開始錄音」、錄一點聲音、按「停止後送出」，等送出流程跑完。 */
async function recordAndStop(browser: ReturnType<typeof makeBrowser>): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: '開始錄音' }));
  await screen.findByRole('button', { name: '停止後送出' });
  browser.emit();
  fireEvent.click(screen.getByRole('button', { name: '停止後送出' }));
  await flush();
  await flush();
}

describe('EveningRetellCuePage cue chunks', () => {
  it('(AC-T42-3) (TC-3) shows the question and only the selected chunks 0 and 2, numbered, in ascending index order', async () => {
    await renderCue({ source: makeSource([2, 0]) });
    expect(await screen.findByRole('heading', { level: 1, name: 'Tell me about a hard fault.' })).toBeTruthy();
    const list = screen.getByRole('list', { name: '升級語塊' });
    expect(list.tagName).toBe('OL');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['spend my evenings', 'practice every day']);
    expect(screen.queryByText('keeps my speaking sharp')).toBeNull();
    expect(screen.getByRole('button', { name: '開始錄音' })).toBeTruthy();
  });

  it('(AC-T42-3) (TC-3) with no chunk selected, or upgrade never pressed, no chunk is shown', async () => {
    await renderCue({ source: makeSource([]) });
    await screen.findByRole('heading', { level: 1, name: 'Tell me about a hard fault.' });
    expect(screen.queryByRole('list', { name: '升級語塊' })).toBeNull();
    for (const c of CHUNKS) expect(screen.queryByText(c.chunk)).toBeNull();
    expect(screen.getByRole('button', { name: '開始錄音' })).toBeTruthy();
  });

  it('(AC-T42-3) (TC-3) stopping uploads and submits kind no_script, then calls /chunks with the new answer and goes to the result route', async () => {
    const r = await renderCue();
    await recordAndStop(r.browser);
    expect(r.upload).toHaveBeenCalledTimes(1);
    expect(r.submit).toHaveBeenCalledTimes(1);
    expect(r.submit.mock.calls[0]?.[0]).toEqual({ uploadId: UPLOAD_ID, questionId: QUESTION_ID, kind: 'no_script' });
    expect(r.chunks).toHaveBeenCalledTimes(1);
    expect(r.chunks).toHaveBeenCalledWith(NO_SCRIPT_ID);
    expect(await screen.findByText('RESULT PAGE')).toBeTruthy();
    expect(r.browser.rows.size).toBe(0); // 送出成功後刪掉暫存錄音
  });

  it('(AC-T42-3) (TC-3) the question falls back to 今晚的題目 when the plan does not carry it', async () => {
    const r = await renderCue();
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    r.unmount();
    const runtime = makeTestApiRuntime({
      client: { readEveningRetellSource: () => Promise.resolve(ok(makeSource([]))), planToday: () => Promise.resolve(ok<DailyPlan>({ status: 'pending', planDate: PlanDateSchema.parse('2026-11-29') })) },
    });
    render(
      <ApiProvider runtime={runtime}>
        <MemoryRouter initialEntries={[`/evening/cue/${FIRST_ID}`]}>
          <Routes>
            <Route path="/evening/cue/:answerId" element={<EveningRetellCuePage deps={makeBrowser().deps} />} />
          </Routes>
        </MemoryRouter>
      </ApiProvider>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: '今晚的題目' })).toBeTruthy();
  });
});

describe('EveningRetellCuePage failures', () => {
  it('(AC-T42-6) (TC-6) a failed submit shows the reason, keeps the recording on this device, never calls /chunks and never goes to the result', async () => {
    const r = await renderCue({ submit: () => Promise.resolve(err({ kind: 'quota_exhausted', provider: 'groq', capability: 'stt', message: 'x', retryAfterSec: null })) });
    await recordAndStop(r.browser);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('這次還沒轉成逐字稿')).toBeTruthy();
    expect(screen.getByText(keptLine(0))).toBeTruthy();
    expect(r.browser.rows.size).toBe(1);
    expect(r.chunks).not.toHaveBeenCalled();
    expect(screen.queryByText('RESULT PAGE')).toBeNull();
    expect(screen.getByRole('button', { name: '再錄一次' })).toBeTruthy();
  });

  it('(AC-T42-6) (TC-6) a failed upload keeps the recording and does not submit', async () => {
    const r = await renderCue();
    r.upload.mockImplementation(() => Promise.resolve(err({ kind: 'storage_failed', op: 'upload', message: 'x' })));
    await recordAndStop(r.browser);
    expect(await screen.findByText('錄音還沒上傳')).toBeTruthy();
    expect(r.submit).not.toHaveBeenCalled();
    expect(r.browser.rows.size).toBe(1);
    expect(screen.queryByText('RESULT PAGE')).toBeNull();
  });

  it('(AC-T42-6) (TC-6) when /chunks returns 500 the reason shows with 重試, the page stays, and retrying calls only /chunks again', async () => {
    const chunks = vi.fn<ApiClient['chunksEveningAnswer']>();
    chunks.mockResolvedValueOnce(err({ kind: 'db_failed', message: 'x' }));
    chunks.mockResolvedValueOnce(ok(hits()));
    const r = await renderCue({ chunks });
    await recordAndStop(r.browser);
    expect(await screen.findByText('這次還沒算出語塊命中')).toBeTruthy();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByText('RESULT PAGE')).toBeNull();
    expect(r.submit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await flush();
    expect(chunks).toHaveBeenCalledTimes(2);
    expect(chunks).toHaveBeenLastCalledWith(NO_SCRIPT_ID);
    expect(r.submit).toHaveBeenCalledTimes(1); // 不重送錄音
    expect(await screen.findByText('RESULT PAGE')).toBeTruthy();
  });

  it('(AC-T42-6) (TC-6) a denied microphone says so and offers the help entry; nothing is submitted', async () => {
    const denied = new Error('NotAllowedError');
    denied.name = 'NotAllowedError';
    const r = await renderCue({ mic: denied });
    fireEvent.click(await screen.findByRole('button', { name: '開始錄音' }));
    await flush();
    expect(await screen.findByRole('button', { name: '怎麼開麥克風' })).toBeTruthy();
    expect(r.submit).not.toHaveBeenCalled();
    expect(r.chunks).not.toHaveBeenCalled();
  });
});
