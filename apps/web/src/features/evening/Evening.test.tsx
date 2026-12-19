// @vitest-environment jsdom
import { AnswerIdSchema, ArticleIdSchema, CardIdSchema, err, ok, PlanDateSchema, QuestionIdSchema } from '@english-coach/contracts';
import type { AppError, CardState, CheckinEvent, DailyPlan, EveningAnswerResponse, ResumeView, Result } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient, EveningHintSources } from '../../api/client';
import { makeTestApiRuntime } from '../../api/test/fakes';
import type { PendingRecording, PendingRecordingStore } from '../../storage/pending-recordings';
import { eveningErrorView, eveningFailureReason, keptLine } from './EveningMessages';
import { EveningPage } from './EveningPage';
import type { EveningBrowserDeps } from './EveningRecorder';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const TODAY = PlanDateSchema.parse('2026-11-29');
const QUESTION_ID = QuestionIdSchema.parse('00000000-0000-4000-a000-000000000001');
const ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');
const UPLOAD_ID = '00000000-0000-4000-8000-0000000000aa';

type ReadyPlan = Extract<DailyPlan, { readonly status: 'ready' }>;

function makePlan(over: Partial<ReadyPlan> = {}): ReadyPlan {
  return {
    status: 'ready',
    planDate: TODAY,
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
    tonightQuestion: { id: QUESTION_ID, text: 'Tell me about a hard fault.', category: 'behavioral', citedExperience: '設備控制軟體｜Wafer handler 專案' },
    seedRemaining: null,
    meta: null,
    fallbackReason: null,
    noonFallbackReason: null,
    ...over,
  };
}

const RESUME: ResumeView = { fileName: 'resume.pdf', piiRemoved: { phone: 0, email: 0, address: 0 }, uploadedAt: '2026-11-01T00:00:00+08:00', questions: [] };

const cardId = (n: number) => CardIdSchema.parse(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);

/** 今天評過的 n 張卡（Reviewing 優先，其次階數大的），給 `listEveningHintSources`。 */
function hintSources(count: number, state: CardState = 'reviewing'): EveningHintSources {
  const reviewedToday = Array.from({ length: count }, (_, i) => ({
    cardId: cardId(i + 1),
    chunk: `chunk number ${String(i + 1)}`,
    state,
    intervalStep: 1 as const,
    reviewedAtMs: i,
  }));
  return { reviewedToday, reviewingFallback: [], states: new Map(reviewedToday.map((c) => [c.cardId, c.state])) };
}

type Timer = { due: number; run: () => void; active: boolean };

function fakeClock() {
  let time = 0;
  const timers: Timer[] = [];
  return {
    now: () => time,
    schedule: (ms: number, run: () => void) => {
      const t: Timer = { due: time + ms, run, active: true };
      timers.push(t);
      return () => {
        t.active = false;
      };
    },
    advance(ms: number) {
      const target = time + ms;
      for (;;) {
        const next = timers.filter((t) => t.active && t.due <= target).sort((a, b) => a.due - b.due)[0];
        if (next === undefined) break;
        next.active = false;
        time = Math.max(time, next.due);
        next.run();
      }
      time = target;
    },
  };
}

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

function domError(name: string): Error {
  const e = new Error(name);
  e.name = name;
  return e;
}

/** 假的瀏覽器物件：麥克風、MediaRecorder、IndexedDB、計時器。 */
function makeBrowser(micError?: Error) {
  const clock = fakeClock();
  const trackStops = [vi.fn(), vi.fn()];
  const { store, rows } = memoryStore();
  type FakeRecorder = ReturnType<EveningBrowserDeps['recorder']['createMediaRecorder']>;
  let recorder: FakeRecorder | null = null;
  const getUserMedia = vi.fn(() =>
    micError === undefined ? Promise.resolve({ getTracks: () => trackStops.map((stop) => ({ stop })) }) : Promise.reject(micError),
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
      now: clock.now,
      schedule: clock.schedule,
      holdUpdate: () => () => undefined,
    },
    openStore: () => Promise.resolve(ok(store)),
    newUploadId: () => UPLOAD_ID,
    nowIso: () => '2026-11-29T13:30:00.000Z',
  };
  return {
    deps,
    clock,
    rows,
    getUserMedia,
    tracksStopped: () => trackStops.every((s) => s.mock.calls.length >= 1),
    /** 錄到一段聲音（有資料才不會被當成空錄音）。 */
    emit: () => recorder?.ondataavailable?.({ data: { size: 3, arrayBuffer: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer) } }),
  };
}

type Setup = {
  readonly plan?: DailyPlan;
  readonly resume?: ResumeView | null;
  readonly hints?: EveningHintSources;
  readonly upload?: ApiClient['uploadEveningAudio'];
  readonly submit?: ApiClient['submitEveningAnswer'];
  readonly checkin?: ApiClient['checkin'];
  readonly firstAnswer?: ApiClient['findEveningFirstAnswer'];
  readonly retry?: ApiClient['retryAnswer'];
  /** 打開頁面前就留在 IndexedDB 的錄音（上次沒送出去的）。 */
  readonly seed?: PendingRecording;
  readonly mic?: Error;
};

async function renderEvening(s: Setup = {}) {
  const browser = makeBrowser(s.mic);
  if (s.seed !== undefined) browser.rows.set(s.seed.id, s.seed);
  const retryAnswer = vi.fn<ApiClient['retryAnswer']>(s.retry ?? (() => Promise.resolve(err({ kind: 'internal', message: 'not stubbed: retryAnswer' }))));
  const checkin = vi.fn<(e: CheckinEvent) => Promise<Result<null, AppError>>>(s.checkin ?? (() => Promise.resolve(ok(null))));
  const upload = vi.fn<ApiClient['uploadEveningAudio']>(s.upload ?? (() => Promise.resolve(ok(null))));
  const submit = vi.fn<ApiClient['submitEveningAnswer']>(
    s.submit ?? (() => Promise.resolve(ok<EveningAnswerResponse>({ answerId: ANSWER_ID, transcript: 'I fixed the fault.' }))),
  );
  const planToday = vi.fn(() => Promise.resolve(ok<DailyPlan>(s.plan ?? makePlan())));
  const runtime = makeTestApiRuntime({
    client: {
      planToday,
      checkin,
      getResume: () => Promise.resolve(ok(s.resume === undefined ? RESUME : s.resume)),
      listEveningHintSources: () => Promise.resolve(ok(s.hints ?? hintSources(3))),
      findEveningFirstAnswer: s.firstAnswer ?? (() => Promise.resolve(ok(null))),
      uploadEveningAudio: upload,
      submitEveningAnswer: submit,
      retryAnswer,
    },
  });
  const view = render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter initialEntries={['/evening']}>
        <Routes>
          <Route path="/evening" element={<EveningPage deps={browser.deps} />} />
          <Route path="/" element={<p>HOME</p>} />
        </Routes>
      </MemoryRouter>
    </ApiProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return { ...view, browser, checkin, upload, submit, planToday, retryAnswer };
}

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
};

/** 按「開始錄音」並等錄音開始；錄一點聲音。 */
async function startRecording(browser: ReturnType<typeof makeBrowser>): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: '開始錄音' }));
  await screen.findByRole('button', { name: '停止後送出' });
  browser.emit();
}

describe('EveningPage question screen', () => {
  it('(AC-T39-1) (TC-1) shows the question, the cited experience, the recommended length and 3 hint chunks with their states', async () => {
    await renderEvening({ hints: hintSources(4) });
    expect(await screen.findByRole('heading', { level: 1, name: 'Tell me about a hard fault.' })).toBeTruthy();
    expect(screen.getByText('引用你的履歷：設備控制軟體｜Wafer handler 專案')).toBeTruthy();
    expect(screen.getByText('建議 2～3 分鐘，3 分鐘會自動停止')).toBeTruthy();
    expect(screen.getByRole('button', { name: '開始錄音' })).toBeTruthy();
    const hints = within(await screen.findByRole('region', { name: '今天複習過的語塊' })).getAllByRole('listitem');
    expect(hints).toHaveLength(3);
    for (const item of hints) expect(item.textContent).toMatch(/Reviewing$/u);
    expect(screen.getByText('回答前提示')).toBeTruthy();
    expect(screen.getByText('STAR')).toBeTruthy();
    expect(screen.getByText('停頓比 um 好')).toBeTruthy();
    expect(screen.getByText('錄音不分享')).toBeTruthy();
  });

  it.each([
    [4, 3],
    [1, 1],
  ] as const)('(AC-T39-1) (TC-1) with %i hint sources the rail shows %i chunks (never more than 3)', async (sources, shown) => {
    await renderEvening({ hints: hintSources(sources, 'learning') });
    const list = within(await screen.findByRole('region', { name: '今天複習過的語塊' }));
    expect(list.getAllByRole('listitem')).toHaveLength(shown);
    expect(list.getAllByText('Learning')).toHaveLength(shown);
  });

  it('(AC-T39-1) (TC-1) with no hint source the rail has no chunk list but still has the tips', async () => {
    await renderEvening({ hints: hintSources(0) });
    await screen.findByRole('heading', { level: 1 });
    await flush();
    expect(screen.queryByRole('region', { name: '今天複習過的語塊' })).toBeNull();
    expect(screen.getByText('回答前提示')).toBeTruthy();
  });

  it('(AC-T39-1) (TC-1) without a resume the citation row becomes 內建題庫的題目 with a ≥48px-class link to /resume', async () => {
    await renderEvening({ resume: null });
    expect(await screen.findByText(/內建題庫的題目/u)).toBeTruthy();
    expect(screen.queryByText(/引用你的履歷/u)).toBeNull();
    expect(screen.getByRole('link', { name: '上傳履歷，改練你自己的題目' }).getAttribute('href')).toBe('/resume');
  });

  it('(AC-T39-1) (TC-1) a bank question (no cited experience) with a resume shows no citation row at all', async () => {
    const plan = makePlan({ tonightQuestion: { id: QUESTION_ID, text: 'What do you do?', category: 'intro', citedExperience: null } });
    await renderEvening({ plan });
    await screen.findByRole('heading', { level: 1, name: 'What do you do?' });
    await flush();
    expect(screen.queryByText(/引用你的履歷/u)).toBeNull();
    expect(screen.queryByText(/內建題庫的題目/u)).toBeNull();
  });

  it('(AC-T39-1) (TC-1) no tonight question goes back to /', async () => {
    await renderEvening({ plan: makePlan({ tonightQuestion: null }) });
    expect(await screen.findByText('HOME')).toBeTruthy();
  });

  it('(AC-T39-1) (TC-1) a pending plan shows the preparing card; a failed plan shows the reason and 重試', async () => {
    const pending = await renderEvening({ plan: { status: 'pending', planDate: TODAY } });
    expect(await screen.findByText('今天的素材還在準備')).toBeTruthy();
    expect(pending.checkin).not.toHaveBeenCalled();
    cleanup();
    await renderEvening({
      plan: {
        status: 'failed',
        planDate: TODAY,
        failure: { step: 'news', error: { kind: 'plan_not_ready', message: 'x', retryable: true }, timeout_sec: null, failed_at: '2026-11-29T04:30:00+08:00' },
      },
    });
    expect(await screen.findByText('今天的素材沒備好')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重試' })).toBeTruthy();
  });

  it('(AC-T39-2) (TC-1) sends the evening opened check-in exactly once, and not again on re-render', async () => {
    const r = await renderEvening();
    await screen.findByRole('heading', { level: 1 });
    expect(r.checkin).toHaveBeenCalledTimes(1);
    expect(r.checkin).toHaveBeenCalledWith({ planDate: TODAY, slot: 'evening', step: 'slot', status: 'opened' });
    r.rerender(
      <ApiProvider runtime={makeTestApiRuntime()}>
        <MemoryRouter initialEntries={['/evening']}>
          <p>other</p>
        </MemoryRouter>
      </ApiProvider>,
    );
    expect(r.checkin).toHaveBeenCalledTimes(1);
  });

  it('(AC-T39-2) (TC-1) a failed check-in does not block answering', async () => {
    await renderEvening({ checkin: () => Promise.resolve(err({ kind: 'db_failed', message: 'x' })) });
    expect(await screen.findByRole('button', { name: '開始錄音' })).toBeTruthy();
    await flush();
    expect(screen.getByRole('button', { name: '開始錄音' }).hasAttribute('disabled')).toBe(false);
  });
});

describe('EveningPage recording and the microphone', () => {
  it('(AC-T39-3) (TC-2) opening the page does not ask for the microphone; the first 開始錄音 does, once', async () => {
    const r = await renderEvening();
    await screen.findByRole('button', { name: '開始錄音' });
    await flush();
    expect(r.browser.getUserMedia).not.toHaveBeenCalled();
    await startRecording(r.browser);
    expect(r.browser.getUserMedia).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('timer').textContent).toBe('0:00');
    expect(screen.getByRole('button', { name: '重新開始' })).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: '錄音進度（到 3:00）' })).toBeTruthy();
    expect(screen.getByText('2:00')).toBeTruthy();
    expect(screen.getByText('3:00')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '開始錄音' })).toBeNull();
  });

  it('(AC-T39-3) (TC-2) the timer follows the recorder', async () => {
    const r = await renderEvening();
    await startRecording(r.browser);
    await act(async () => {
      r.browser.clock.advance(102_000);
      await Promise.resolve();
    });
    expect(screen.getByRole('timer').textContent).toBe('1:42');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('102');
  });

  it('(AC-T39-3) (TC-2) at 3 minutes the recording stops by itself, releases the microphone and is sent once', async () => {
    const r = await renderEvening();
    await startRecording(r.browser);
    await act(async () => {
      r.browser.clock.advance(180_000);
      await Promise.resolve();
    });
    expect(await screen.findByRole('link', { name: '看診斷' })).toBeTruthy();
    expect(r.submit).toHaveBeenCalledTimes(1);
    expect(r.upload).toHaveBeenCalledTimes(1);
    expect(r.browser.tracksStopped()).toBe(true);
  });

  it('(AC-T39-3) (TC-2) 重新開始 stops and releases the microphone, sends nothing, and goes back to 開始錄音', async () => {
    const r = await renderEvening();
    await startRecording(r.browser);
    fireEvent.click(screen.getByRole('button', { name: '重新開始' }));
    expect(await screen.findByRole('button', { name: '開始錄音' })).toBeTruthy();
    expect(r.browser.tracksStopped()).toBe(true);
    await flush();
    expect(r.upload).not.toHaveBeenCalled();
    expect(r.submit).not.toHaveBeenCalled();
    expect(r.browser.rows.size).toBe(0);
  });

  it('(AC-T39-3) (TC-2) leaving the page while recording releases the microphone and sends nothing', async () => {
    const r = await renderEvening();
    await startRecording(r.browser);
    r.unmount();
    await flush();
    expect(r.browser.tracksStopped()).toBe(true);
    expect(r.upload).not.toHaveBeenCalled();
    expect(r.submit).not.toHaveBeenCalled();
  });

  it('(AC-T39-3) (TC-2) permission denied: stays on the question, shows the entry, and only the press opens MicHelp with the evening sentence', async () => {
    const r = await renderEvening({ mic: domError('NotAllowedError') });
    fireEvent.click(await screen.findByRole('button', { name: '開始錄音' }));
    const entry = await screen.findByRole('button', { name: '怎麼開麥克風' });
    expect(screen.getByRole('heading', { level: 1, name: 'Tell me about a hard fault.' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: '開始錄音' })).toBeTruthy();
    fireEvent.click(entry);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('晚上的回答要錄音，一定要開麥克風。')).toBeTruthy();
    expect(r.submit).not.toHaveBeenCalled();
  });

  it('(AC-T39-3) (TC-2) no microphone → 找不到麥克風。 and no help link', async () => {
    await renderEvening({ mic: domError('NotFoundError') });
    fireEvent.click(await screen.findByRole('button', { name: '開始錄音' }));
    expect(await screen.findByText('找不到麥克風。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '怎麼開麥克風' })).toBeNull();
    expect(screen.getByRole('button', { name: '開始錄音' })).toBeTruthy();
  });

  it('(AC-T39-3) (TC-2) any other failure → 這次用不到麥克風。 and no help link', async () => {
    await renderEvening({ mic: domError('NotReadableError') });
    fireEvent.click(await screen.findByRole('button', { name: '開始錄音' }));
    expect(await screen.findByText('這次用不到麥克風。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '怎麼開麥克風' })).toBeNull();
  });
});

describe('EveningPage submit outcomes', () => {
  async function stopAndSend(r: Awaited<ReturnType<typeof renderEvening>>): Promise<void> {
    await startRecording(r.browser);
    await act(async () => {
      r.browser.clock.advance(5_000);
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: '停止後送出' }));
  }

  it('(AC-T39-4) (TC-3) transcribed: shows the transcript and 看診斷 to the diagnosis page; the saved recording is removed', async () => {
    const r = await renderEvening();
    await stopAndSend(r);
    const link = await screen.findByRole('link', { name: '看診斷' });
    expect(link.getAttribute('href')).toBe(`/evening/diagnosis/${ANSWER_ID}`);
    expect(screen.getByText('I fixed the fault.')).toBeTruthy();
    expect(r.upload).toHaveBeenCalledWith(UPLOAD_ID, expect.anything());
    expect(r.submit).toHaveBeenCalledWith({ uploadId: UPLOAD_ID, questionId: QUESTION_ID, kind: 'first' });
    expect(r.browser.rows.size).toBe(0);
  });

  it('(AC-T39-4) (TC-3) while sending the progress shows and the button cannot be pressed again', async () => {
    let release: (v: Result<EveningAnswerResponse, AppError>) => void = () => undefined;
    const r = await renderEvening({
      submit: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    await stopAndSend(r);
    const busy = await screen.findByRole('button', { name: '送出中…' });
    expect(busy.hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: '停止後送出' })).toBeNull();
    expect(screen.getByText('逐字稿（30 秒內）', { selector: 'p' })).toBeTruthy();
    fireEvent.click(busy);
    expect(r.submit).toHaveBeenCalledTimes(1);
    await act(async () => {
      release(ok({ answerId: ANSWER_ID, transcript: 'done' }));
      await Promise.resolve();
    });
    expect(await screen.findByRole('link', { name: '看診斷' })).toBeTruthy();
  });

  it('(AC-T39-4) (TC-3) upload failure: error card with the reason, the recording is kept, 稍後重送 goes to /, nothing is sent again', async () => {
    const r = await renderEvening({ upload: () => Promise.resolve(err({ kind: 'storage_failed', op: 'upload', message: 'x' })) });
    await stopAndSend(r);
    expect(await screen.findByText('錄音還沒上傳')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('錄音或檔案上傳失敗，已保留在手機上。');
    expect(screen.getByText('錄音已保存在這台裝置（0:05）')).toBeTruthy();
    expect(screen.getByRole('link', { name: '稍後重送' }).getAttribute('href')).toBe('/');
    expect(r.submit).not.toHaveBeenCalled();
    expect(r.browser.rows.size).toBe(1);
    await flush();
    expect(r.upload).toHaveBeenCalledTimes(1);
  });

  it('(AC-T39-4) (TC-3) failed (quota): the Groq reason, recording kept, a settings link, no automatic resend', async () => {
    const r = await renderEvening({
      submit: () => Promise.resolve(err({ kind: 'quota_exhausted', provider: 'groq', capability: 'stt', message: 'x', retryAfterSec: null })),
    });
    await stopAndSend(r);
    expect(await screen.findByText('這次還沒轉成逐字稿')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Groq的免費額度用完了（語音轉文字），明天再試。不會自動改用其他或付費供應商。');
    expect(screen.getByRole('link', { name: '到設定改用其他供應商' }).getAttribute('href')).toBe('/settings#providers');
    expect(r.browser.rows.size).toBe(1);
    await flush();
    expect(r.submit).toHaveBeenCalledTimes(1);
  });

  it('(AC-T39-4) (TC-3) needs_retry (409 with an answer id): shows the reason stored on the server row, keeps the recording', async () => {
    // 伺服器的 failed 列在送出之後才有（打開頁面時還沒有，所以不會一開始就是錯誤卡）。
    let sent = false;
    const r = await renderEvening({
      submit: () => {
        sent = true;
        return Promise.resolve(err({ kind: 'conflict', entity: 'answer', message: 'x', answerId: ANSWER_ID }));
      },
      firstAnswer: () =>
        Promise.resolve(
          ok(
            sent
              ? {
                  id: ANSWER_ID,
                  status: 'failed' as const,
                  failure: { step: 'stt', error: { kind: 'timeout', provider: 'groq', capability: 'stt', message: 'x', retryable: true } },
                }
              : null,
          ),
        ),
    });
    await stopAndSend(r);
    expect(await screen.findByText('這次還沒轉成逐字稿')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Groq');
    // timeout：主按鈕是「重送」（T-043b），不再是連回今天的「稍後重送」。
    expect(screen.getByRole('button', { name: '重送' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '稍後重送' })).toBeNull();
    expect(r.browser.rows.size).toBe(1);
    await flush();
    expect(r.submit).toHaveBeenCalledTimes(1);
    expect(r.upload).toHaveBeenCalledTimes(1);
  });

  it('(AC-T39-4) (TC-3) rejected (audio field): shows a reason, keeps the recording and does not send again', async () => {
    const r = await renderEvening({
      submit: () => Promise.resolve(err({ kind: 'validation', message: 'x', issues: [{ path: 'audio', message: 'too short' }] })),
    });
    await stopAndSend(r);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('這段錄音沒辦法用，這次沒有送出。');
    expect(r.browser.rows.size).toBe(1);
    await flush();
    expect(r.submit).toHaveBeenCalledTimes(1);
  });
});

describe('EveningPage: coming back to a failed answer (T-043b)', () => {
  const KEPT: PendingRecording = {
    id: UPLOAD_ID,
    kind: 'evening',
    mime: 'audio/webm',
    durationMs: 65_000,
    createdAt: '2026-11-29T13:30:00.000Z',
    audio: new Uint8Array([1, 2, 3]).buffer,
    meta: { questionId: QUESTION_ID, kind: 'first' },
  };
  const failedRow = (failure: Record<string, unknown>): ApiClient['findEveningFirstAnswer'] => () =>
    Promise.resolve(ok({ id: ANSWER_ID, status: 'failed' as const, failure }));
  const quota = { kind: 'quota_exhausted', provider: 'groq', capability: 'stt', message: 'x', retryable: true };

  it('(AC-T43-10) (TC-11) a failed first answer opens straight onto the error card with 重送 and the kept line (no 開始錄音)', async () => {
    const r = await renderEvening({ firstAnswer: failedRow({ step: 'stt', error: quota, failed_at: '2026-11-29T13:00:00.000Z', attempt: 1 }), seed: KEPT });
    expect(await screen.findByText('這次還沒轉成逐字稿')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重送' })).toBeTruthy();
    expect(screen.getByText('錄音已保存在這台裝置（1:05）')).toBeTruthy();
    expect(screen.getByRole('complementary', { name: '提示' }).textContent).toContain('這次使用');
    expect(screen.queryByRole('button', { name: '開始錄音' })).toBeNull();
    expect(r.retryAnswer).not.toHaveBeenCalled();
  });

  it('(AC-T43-9) (TC-10) 重送 calls /retry once; on success the transcript shows and the kept recording is removed', async () => {
    const r = await renderEvening({
      firstAnswer: failedRow({ step: 'stt', error: quota, failed_at: '2026-11-29T13:00:00.000Z', attempt: 1 }),
      seed: KEPT,
      retry: () => Promise.resolve(ok({ step: 'stt' as const, result: { answerId: ANSWER_ID, transcript: 'I fixed the fault.' } })),
    });
    fireEvent.click(await screen.findByRole('button', { name: '重送' }));
    expect(await screen.findByText('I fixed the fault.')).toBeTruthy();
    expect(screen.getByRole('link', { name: '看診斷' }).getAttribute('href')).toBe(`/evening/diagnosis/${ANSWER_ID}`);
    expect(r.retryAnswer).toHaveBeenCalledTimes(1);
    expect(r.retryAnswer).toHaveBeenCalledWith(ANSWER_ID);
    expect(r.browser.rows.size).toBe(0);
  });

  it('(AC-T43-9) (TC-10) a failed 重送 keeps the recording and shows the new reason; nothing is sent to another provider', async () => {
    const r = await renderEvening({
      firstAnswer: failedRow({ step: 'stt', error: quota, failed_at: '2026-11-29T13:00:00.000Z', attempt: 1 }),
      seed: KEPT,
      retry: () => Promise.resolve(err({ kind: 'unavailable', provider: 'groq', capability: 'stt', message: 'x' })),
    });
    fireEvent.click(await screen.findByRole('button', { name: '重送' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Groq暫時無法使用');
    expect(r.browser.rows.size).toBe(1);
    expect(screen.getByText('錄音已保存在這台裝置（1:05）')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重送' })).toBeTruthy();
    expect(r.retryAnswer).toHaveBeenCalledTimes(1);
  });

  it('(AC-T43-9) (TC-10) upload step: the kept recording is uploaded again to the same id before /retry', async () => {
    const order: string[] = [];
    const r = await renderEvening({
      firstAnswer: failedRow({
        step: 'upload',
        error: { kind: 'storage_failed', message: 'x', retryable: true },
        failed_at: '2026-11-29T13:00:00.000Z',
        attempt: 1,
      }),
      seed: KEPT,
      upload: (id) => {
        order.push(`upload:${id}`);
        return Promise.resolve(ok(null));
      },
      retry: () => {
        order.push('retry');
        return Promise.resolve(ok({ step: 'stt' as const, result: { answerId: ANSWER_ID, transcript: 'done' } }));
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: '重送' }));
    await screen.findByText('done');
    expect(order).toEqual([`upload:${UPLOAD_ID}`, 'retry']);
    expect(r.browser.rows.size).toBe(0);
  });

  it('(AC-T43-9) (TC-10) a recording that never reached the server shows the upload card; 重送 sends it again from the start', async () => {
    const r = await renderEvening({ seed: KEPT, submit: () => Promise.resolve(ok({ answerId: ANSWER_ID, transcript: 'sent again' })) });
    expect(await screen.findByText('錄音還沒上傳')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重送' }));
    expect(await screen.findByText('sent again')).toBeTruthy();
    expect(r.upload).toHaveBeenCalledWith(UPLOAD_ID, expect.anything());
    expect(r.submit).toHaveBeenCalledTimes(1);
    expect(r.retryAnswer).not.toHaveBeenCalled();
    expect(r.browser.rows.size).toBe(0);
  });

  it('(AC-T43-9) (TC-10) rate_limited from the server: the 重送 button is disabled with the remaining seconds', async () => {
    await renderEvening({
      firstAnswer: failedRow({ step: 'stt', error: quota, failed_at: '2026-11-29T13:00:00.000Z', attempt: 1 }),
      seed: KEPT,
      retry: () => Promise.resolve(err({ kind: 'rate_limited', provider: 'groq', capability: 'stt', message: 'x', retryAfterSec: 30 })),
    });
    fireEvent.click(await screen.findByRole('button', { name: '重送' }));
    const waiting = await screen.findByRole('button', { name: /重送（\d+ 秒）/u });
    expect(waiting.hasAttribute('disabled')).toBe(true);
  });

  it('(AC-T43-10) (TC-11) an answer that is already done leaves the page as it was (no card)', async () => {
    await renderEvening({ firstAnswer: () => Promise.resolve(ok({ id: ANSWER_ID, status: 'diagnosed' as const, failure: null })), seed: KEPT });
    expect(await screen.findByRole('button', { name: '開始錄音' })).toBeTruthy();
    expect(screen.queryByText('錄音還沒上傳')).toBeNull();
  });
});

describe('evening reason sentences (errors.md §2)', () => {
  const api = (kind: AppError['kind']): AppError => {
    switch (kind) {
      case 'rate_limited':
        return { kind, provider: 'groq', capability: 'stt', message: 'x', retryAfterSec: 30 };
      case 'auth':
      case 'not_configured':
      case 'region_blocked':
      case 'unavailable':
      case 'timeout':
      case 'invalid_response':
        return { kind, provider: 'groq', capability: 'stt', message: 'x' };
      case 'paid_not_allowed':
        return { kind, provider: 'gemini', capability: 'llm', message: 'x', reason: 'no_consent' };
      case 'storage_failed':
        return { kind, op: 'upload', message: 'x' };
      default:
        return { kind: 'internal', message: 'x' };
    }
  };

  it('(AC-T39-4) (TC-3) maps each family of errors to the errors.md title, reason and buttons', () => {
    const rate = eveningErrorView(api('rate_limited'));
    expect(rate.title).toBe('這次還沒轉成逐字稿');
    expect(rate.reason).toContain('約 30 秒後可重送');
    expect(rate.primary).toEqual({ label: '稍後重送', to: '/' });
    expect(rate.secondary).toEqual({ label: '到設定改用其他供應商', to: '/settings#providers' });
    for (const kind of ['auth', 'not_configured', 'region_blocked'] as const) {
      expect(eveningErrorView(api(kind)).primary).toEqual({ label: '到設定改用其他供應商', to: '/settings#providers' });
    }
    const paid = eveningErrorView(api('paid_not_allowed'));
    expect(paid.title).toBe('診斷沒有產生');
    expect(paid.reason).toBe('付費供應商要先在設定頁同意並設定每月上限。不會自動改用其他或付費供應商。');
    expect(paid.primary.to).toBe('/settings#paid');
    expect(paid.secondary).toEqual({ label: '回今天', to: '/' });
    const storage = eveningErrorView(api('storage_failed'));
    expect([storage.title, storage.reason]).toEqual(['錄音還沒上傳', '錄音或檔案上傳失敗，已保留在手機上。']);
    const other = eveningErrorView(api('internal'));
    expect([other.title, other.reason]).toEqual(['沒有存到', '發生未預期的錯誤。']);
    expect(eveningErrorView({ kind: 'db_failed', message: 'x' }).reason).toBe('伺服器暫時存不了資料。');
  });

  it('(AC-T39-5) (TC-4) the diagnose step swaps the title to 這次還沒產生診斷', () => {
    expect(eveningErrorView(api('timeout'), null, 'diagnose').title).toBe('這次還沒產生診斷');
    expect(eveningErrorView(api('timeout'), null, 'stt').title).toBe('這次還沒轉成逐字稿');
  });

  it('(AC-T39-4) (TC-3) a stored failure gives its reason, anything unreadable gives the unexpected-error sentence, and the kept line shows m:ss', () => {
    expect(eveningFailureReason({ step: 'stt', error: { kind: 'unavailable', provider: 'groq', capability: 'stt', message: 'x', retryable: true } })).toContain('Groq');
    expect(eveningFailureReason({ step: 'stt', error: 'nope' })).toBe('發生未預期的錯誤。');
    expect(eveningFailureReason(null)).toBe('發生未預期的錯誤。');
    expect(keptLine(62_400)).toBe('錄音已保存在這台裝置（1:02）');
  });
});
