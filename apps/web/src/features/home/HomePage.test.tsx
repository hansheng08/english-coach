// @vitest-environment jsdom
import { AnswerIdSchema, err, ok } from '@english-coach/contracts';
import type { AppError, Result } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { EveningFirstAnswer } from '../../api/client';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { HomePage } from './HomePage';
import { completed, failedPlan, makeFailure, makePlan, noonFailed, noonPending, noonReadyFrom, opened, pendingPlan, settingsOk } from './test/builders';
import { cardsFor, makeHomeClient, renderHome } from './test/render';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** 只假造 `Date`：其他 timer 照舊，這樣 `findBy`／`waitFor` 照常能用。 */
const at = (hhmm: string): void => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`2026-11-29T${hhmm}:00+08:00`));
};

const panel = (title: string): HTMLElement => {
  const heading = screen.getByRole('heading', { name: title });
  const section = heading.closest('section');
  if (section === null) throw new Error(`no section for ${title}`);
  return section;
};

const texts = (root: HTMLElement): readonly string[] =>
  within(root)
    .getAllByText(/^(完成|下一步|未做|已跳過)$/u)
    .map((el) => el.textContent);

describe('HomePage greeting and slot panels', () => {
  it.each([
    ['00:00', '早安'],
    ['07:29', '早安'],
    ['12:29', '早安'],
    ['12:30', '午安'],
    ['20:59', '午安'],
    ['21:00', '晚安'],
    ['23:59', '晚安'],
  ] as const)('(AC-T26-1) (AC-T26-2) (TC-1) at %s the greeting is %s; date and slot title show; no email', async (time, greeting) => {
    at(time);
    await renderHome({});
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(greeting);
    expect(screen.getByText('週日 11/29')).toBeTruthy();
    await screen.findByText('早上 07:30 開始');
    expect(screen.getByText('中午 12:30 開始')).toBeTruthy();
    expect(screen.getByText('晚上 21:00 開始')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/@/u);
  });

  it('(AC-T26-1) (TC-1) the greeting stays after all three slots are done', async () => {
    at('21:30');
    const plan = makePlan(12);
    await renderHome({
      plans: [plan],
      events: [opened('morning'), completed('morning', 'reading'), completed('morning', 'shadowing'), completed('noon', 'cards'), opened('evening'), completed('evening', 'first_answer'), completed('evening', 'rewrite_shadow'), completed('evening', 'no_script')],
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('晚安');
  });

  it('(AC-T26-2) (TC-2) step states come from the check-ins', async () => {
    at('08:00');
    await renderHome({ events: [completed('morning', 'reading')] });
    await screen.findByText('早上 07:30 開始');
    expect(texts(panel('早上 07:30 開始'))).toEqual(['完成', '下一步']);
  });

  it('(AC-T26-2) (TC-2) a skipped step without completed shows 已跳過 and the next step moves on', async () => {
    at('21:30');
    const skipped = { ...opened('evening'), step: 'rewrite_shadow', status: 'skipped' as const };
    await renderHome({ events: [skipped] });
    await screen.findByText('晚上 21:00 開始');
    expect(texts(panel('晚上 21:00 開始'))).toEqual(['下一步', '已跳過', '未做']);
    expect(within(panel('晚上 21:00 開始')).getByText('還沒開始')).toBeTruthy();
  });

  it('(AC-T26-2) (TC-3) the title uses the configured start time', async () => {
    at('08:00');
    await renderHome({ settings: settingsOk({ morning: '08:00' }) });
    expect(await screen.findByText('早上 08:00 開始')).toBeTruthy();
    expect(screen.queryByText('早上 07:30 開始')).toBeNull();
  });

  it('(AC-T26-2) (TC-3) getSettings failing shows one error line and a retry; no default time appears', async () => {
    at('08:00');
    const r = await renderHome({ settings: err({ kind: 'db_failed', message: 'x' }) });
    expect(await screen.findByText('伺服器暫時存不了資料。')).toBeTruthy();
    expect(document.body.textContent).not.toContain('07:30');
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => {
      expect(r.getSettings).toHaveBeenCalledTimes(2);
    });
  });
});

describe('HomePage morning focus card', () => {
  it('(AC-T26-3) (TC-4) four morning states', async () => {
    at('08:00');
    await renderHome({});
    expect((await screen.findByRole('link', { name: '開始閱讀' })).getAttribute('href')).toBe('/morning');
    expect(screen.getByText('早上 · 07:30')).toBeTruthy();
    expect(screen.getByText('約 30 分鐘')).toBeTruthy();
    expect(screen.getByText('第 1 步：讀新聞並跟唸 5 句')).toBeTruthy();
    expect(screen.getByText('半導體產業')).toBeTruthy();
    cleanup();

    await renderHome({ events: [opened('morning')] });
    expect(await screen.findByRole('link', { name: '繼續閱讀' })).toBeTruthy();
    cleanup();

    await renderHome({ events: [opened('morning'), completed('morning', 'reading')] });
    expect(await screen.findByText('第 2 步：跟讀闖關 5 句')).toBeTruthy();
    expect(screen.getByText('共 5 句')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: '繼續跟讀' })[0]?.getAttribute('href')).toBe('/shadow');
    cleanup();

    await renderHome({ events: [opened('morning'), completed('morning', 'reading'), completed('morning', 'shadowing')] });
    expect(await screen.findByText('早上完成了')).toBeTruthy();
    expect(screen.getByText('讀新聞並跟唸 5 句、跟讀闖關 5 句。')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /閱讀/u })).toBeNull();
  });
});

describe('HomePage noon focus card', () => {
  it('(AC-T26-4) (TC-5) N = 25: composition from collected cards, progress from reviewed cards, done state', async () => {
    at('12:40');
    const plan = makePlan(25);
    await renderHome({ plans: [plan], cards: cardsFor(plan, 10) });
    expect(await screen.findByRole('heading', { name: '複習 25 張字卡' })).toBeTruthy();
    expect(await screen.findByText('到期舊卡 15、新卡 10')).toBeTruthy();
    expect(screen.getByText('0／25 張')).toBeTruthy();
    expect(screen.getByRole('link', { name: '開始複習' }).getAttribute('href')).toBe('/noon');
    cleanup();

    const ids = plan.cardIds.slice(0, 8);
    await renderHome({ plans: [plan], cards: cardsFor(plan, 10), reviewed: ids });
    expect(await screen.findByText('8／25 張')).toBeTruthy();
    expect(screen.getByRole('link', { name: '繼續複習' })).toBeTruthy();
    cleanup();

    await renderHome({ plans: [plan], events: [completed('noon', 'cards')] });
    expect(await screen.findByText('中午完成了')).toBeTruthy();
    expect(screen.getByText('25／25 張答完')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^(開始|繼續)複習$/u })).toBeNull();
  });

  it('(AC-T26-4) (TC-6) N < 25, N = 0 and the simplified sentence', async () => {
    at('12:40');
    await renderHome({ plans: [makePlan(12)] });
    expect(await screen.findByText('今天只有 12 張')).toBeTruthy();
    cleanup();

    await renderHome({ plans: [makePlan(0)] });
    expect(await screen.findByRole('heading', { name: '複習 0 張字卡' })).toBeTruthy();
    expect(screen.getByText('今天只有 0 張')).toBeTruthy();
    cleanup();

    await renderHome({ plans: [makePlan(12, { noonFallbackReason: 'llm_batch_failed' })] });
    const note = await screen.findByText('今天題目是簡化版：語言模型沒有回應。');
    const only = screen.getByText('今天只有 12 張');
    expect(note.compareDocumentPosition(only) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    cleanup();

    await renderHome({ plans: [makePlan(25, { noonFallbackReason: 'llm_batch_failed' })] });
    expect(await screen.findByText('今天題目是簡化版：語言模型沒有回應。')).toBeTruthy();
    expect(screen.queryByText(/今天只有/u)).toBeNull();
  });

  it('(AC-T26-4) (TC-6) a done noon with zero cards reads 0／0 張・今天只有 0 張', async () => {
    at('12:40');
    await renderHome({ plans: [makePlan(0)], events: [completed('noon', 'cards')] });
    expect(await screen.findByText('0／0 張・今天只有 0 張')).toBeTruthy();
  });
});

describe('HomePage evening focus card', () => {
  it('(AC-T26-5) (TC-7) cited experience row, no row, and no tonight question', async () => {
    at('21:30');
    await renderHome({});
    expect(await screen.findByText('第 1 步：錄音回答')).toBeTruthy();
    expect(screen.getByText('Tell me about a hard fault.')).toBeTruthy();
    expect(screen.getByText('題目引用你的履歷：設備控制軟體｜Wafer handler 專案')).toBeTruthy();
    cleanup();

    const withoutCite = makePlan(25);
    await renderHome({ plans: [{ ...withoutCite, tonightQuestion: withoutCite.tonightQuestion === null ? null : { ...withoutCite.tonightQuestion, citedExperience: null } }] });
    expect(await screen.findByText('Tell me about a hard fault.')).toBeTruthy();
    expect(screen.queryByText(/題目引用你的履歷/u)).toBeNull();
    cleanup();

    await renderHome({ plans: [makePlan(25, { tonightQuestion: null })] });
    expect(await screen.findByText('今晚還沒有題目')).toBeTruthy();
    expect(screen.getByRole('link', { name: '上傳履歷' }).getAttribute('href')).toBe('/settings#resume');
    expect(screen.queryByRole('button', { name: '開始錄音' })).toBeNull();
  });

  it('(AC-T26-5) (TC-8) progress, evening done, and all three slots done', async () => {
    at('21:30');
    await renderHome({ events: [opened('evening'), completed('evening', 'first_answer')] });
    expect(await screen.findByText('第 2 步：看診斷、勾選升級語塊')).toBeTruthy();
    cleanup();

    const evening = [opened('evening'), completed('evening', 'first_answer'), completed('evening', 'rewrite_shadow'), completed('evening', 'no_script')];
    await renderHome({ events: evening });
    expect(await screen.findByText('晚上完成了')).toBeTruthy();
    cleanup();

    await renderHome({
      plans: [makePlan(12)],
      events: [...evening, opened('morning'), completed('morning', 'reading'), completed('morning', 'shadowing'), completed('noon', 'cards')],
    });
    expect(await screen.findByText('今天三段都完成了')).toBeTruthy();
    expect(screen.getByText('早上 2／2 步、中午 12／12 張、晚上 3／3 步。')).toBeTruthy();
  });
});

/** 晚上入口的目的地（T-039）：和 `renderHome` 一樣，另外給 `findEveningFirstAnswer`。 */
async function renderHomeWithAnswer(setup: Parameters<typeof renderHome>[0], answer: Result<EveningFirstAnswer | null, AppError>) {
  const parts = makeHomeClient(setup);
  const runtime = makeTestApiRuntime({ client: { ...parts.client, findEveningFirstAnswer: () => Promise.resolve(answer) } });
  render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter initialEntries={['/']}>
        <HomePage />
      </MemoryRouter>
    </ApiProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return parts;
}

const ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');

describe('HomePage entries and the evening page', () => {
  it('(AC-T39-6) (TC-5) 開始錄音 is a link to /evening, nothing is described as not open, and it sends nothing', async () => {
    at('21:30');
    const r = await renderHome({});
    const links = await screen.findAllByRole('link', { name: /^開始錄音$|錄音回答今晚題目/u }); // 焦點卡與時段列
    expect(links.length).toBeGreaterThanOrEqual(2);
    for (const link of links) expect(link.getAttribute('href')).toBe('/evening');
    expect(screen.queryByText('晚上作答還沒開放。')).toBeNull();
    expect(screen.queryByText('診斷頁還沒開放。')).toBeNull();
    expect(r.checkin).not.toHaveBeenCalled();
  });

  it('(AC-T39-6) (AC-T42-4) (TC-5) (TC-4) 看診斷 goes to /evening when there is no first answer; 開始跟讀 is a link to /evening without the not-open sentence', async () => {
    at('21:30');
    await renderHome({ events: [opened('evening'), completed('evening', 'first_answer')] });
    const diagnose = await screen.findAllByRole('link', { name: /看診斷/u });
    expect(diagnose.length).toBeGreaterThanOrEqual(2);
    for (const link of diagnose) expect(link.getAttribute('href')).toBe('/evening');
    expect(screen.queryByText('診斷頁還沒開放。')).toBeNull();
    cleanup();

    await renderHome({ events: [opened('evening'), completed('evening', 'first_answer'), completed('evening', 'rewrite_shadow')] });
    const retell = await screen.findAllByRole('link', { name: /開始跟讀|跟讀改寫版/u }); // 焦點卡與時段列
    expect(retell.length).toBeGreaterThanOrEqual(2);
    for (const link of retell) expect(link.getAttribute('href')).toBe('/evening');
    expect(screen.queryByText('跟讀改寫還沒開放。')).toBeNull();
    expect(screen.queryByRole('button', { name: '開始跟讀' })).toBeNull();
  });

  it('(AC-T42-4) (TC-4) 開始跟讀 goes to the retell page only when the first answer is diagnosed; transcribed or failed stays on /evening', async () => {
    at('21:30');
    const events = [opened('evening'), completed('evening', 'first_answer')];
    await renderHomeWithAnswer({ events }, ok({ id: ANSWER_ID, status: 'diagnosed', failure: null }));
    await waitFor(() => {
      for (const link of screen.getAllByRole('link', { name: /開始跟讀|跟讀改寫版/u })) expect(link.getAttribute('href')).toBe(`/evening/retell/${ANSWER_ID}`);
    });
    cleanup();

    for (const status of ['transcribed', 'failed'] as const) {
      await renderHomeWithAnswer({ events }, ok({ id: ANSWER_ID, status, failure: status === 'failed' ? { step: 'stt' } : null }));
      await waitFor(() => {
        for (const link of screen.getAllByRole('link', { name: /開始跟讀|跟讀改寫版/u })) expect(link.getAttribute('href')).toBe('/evening');
      });
      cleanup();
    }
  });

  it('(AC-T39-6) (TC-5) with a first answer that is not failed, 看診斷 goes to its diagnosis page', async () => {
    at('21:30');
    await renderHomeWithAnswer({ events: [opened('evening'), completed('evening', 'first_answer')] }, ok({ id: ANSWER_ID, status: 'transcribed', failure: null }));
    await waitFor(() => {
      for (const link of screen.getAllByRole('link', { name: /看診斷/u })) expect(link.getAttribute('href')).toBe(`/evening/diagnosis/${ANSWER_ID}`);
    });
  });

  it('(AC-T43-10) (TC-11) a failed first answer shows 待重送 on the evening step that goes back to /evening; a diagnosed answer shows none', async () => {
    at('21:30');
    const events = [opened('evening')];
    await renderHomeWithAnswer({ events }, ok({ id: ANSWER_ID, status: 'failed', failure: { step: 'stt' } }));
    const tag = await screen.findByText('待重送');
    expect(tag.closest('a')?.getAttribute('href')).toBe('/evening');
    cleanup();
    await renderHomeWithAnswer({ events }, ok({ id: ANSWER_ID, status: 'failed', failure: { step: 'diagnose' } }));
    const second = await screen.findByText('待重送');
    expect(second.closest('a')?.textContent).toContain('看診斷');
    cleanup();
    await renderHomeWithAnswer({ events }, ok({ id: ANSWER_ID, status: 'diagnosed', failure: null }));
    await screen.findAllByRole('link', { name: /看診斷/u });
    expect(screen.queryByText('待重送')).toBeNull();
  });

  it('(AC-T39-6) (TC-5) with a failed first answer or a read error, 看診斷 goes to /evening', async () => {
    at('21:30');
    const events = [opened('evening'), completed('evening', 'first_answer')];
    await renderHomeWithAnswer({ events }, ok({ id: ANSWER_ID, status: 'failed', failure: { step: 'stt' } }));
    expect((await screen.findAllByRole('link', { name: /看診斷/u }))[0]?.getAttribute('href')).toBe('/evening');
    cleanup();
    await renderHomeWithAnswer({ events }, err({ kind: 'db_failed', message: 'x' }));
    expect((await screen.findAllByRole('link', { name: /看診斷/u }))[0]?.getAttribute('href')).toBe('/evening');
  });
});

describe('HomePage plan states', () => {
  it('(AC-T26-6) (TC-12) failed twice shows the reason and the auto retry mark; retry is busy, then the first step returns', async () => {
    at('08:00');
    const failure = makeFailure({ step: 'rewrite', error: { kind: 'timeout', provider: 'gemini', capability: 'llm', message: 'x', retryable: true }, timeout_sec: 60 });
    const plan = makePlan(25);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const r = await renderHome({
      planToday: async () => {
        calls += 1;
        if (calls <= 2) return ok({ status: 'failed' as const, planDate: plan.planDate, failure });
        await gate;
        return ok(plan);
      },
    });
    expect(await screen.findByText('今天的素材沒備好')).toBeTruthy();
    expect(r.planToday).toHaveBeenCalledTimes(2);
    expect(screen.getByText('已自動重試 1 次')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('60');
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    const busy = await screen.findByRole('button', { name: '重試中…' });
    expect(busy.hasAttribute('disabled')).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(await screen.findByText('第 1 步：讀新聞並跟唸 5 句')).toBeTruthy();
    expect(r.planToday).toHaveBeenCalledTimes(3);
  });

  it('(AC-T26-6) (TC-13) the noon sentence appears only when the noon list is frozen', async () => {
    at('08:00');
    const plan = makePlan(3);
    await renderHome({ plans: [pendingPlan], noonToday: () => Promise.resolve(ok(noonReadyFrom(plan))) });
    expect(await screen.findByText('今天的素材還在準備')).toBeTruthy();
    expect(await screen.findByText('中午的字卡複習不需要今天的素材。')).toBeTruthy();
    expect(screen.getByRole('status', { name: '' }).textContent).toContain('每 5 秒一次');
    cleanup();

    await renderHome({ plans: [failedPlan()], noonToday: () => Promise.resolve(ok(noonReadyFrom(plan))) });
    expect(await screen.findByText('中午的字卡複習不需要今天的素材，照常可以做。')).toBeTruthy();
    cleanup();

    await renderHome({ plans: [failedPlan()], noonToday: () => Promise.resolve(ok(noonFailed())) });
    expect(await screen.findByText('今天的素材沒備好')).toBeTruthy();
    await screen.findByText('中午的字卡還沒備好');
    expect(screen.queryByText(/中午的字卡複習不需要今天的素材/u)).toBeNull();
  });

  it('(AC-T26-6) (TC-24) the paid cap sentence uses the configured cap, or the generic sentence without one', async () => {
    at('08:00');
    const failure = makeFailure({ error: { kind: 'paid_not_allowed', provider: 'gemini-paid', capability: 'llm', message: 'x', retryable: false, reason: 'monthly_cap_reached' } });
    await renderHome({ plans: [failedPlan(failure)], settings: settingsOk({}, 300) });
    expect(await screen.findByText('本月付費上限 NT$300 已用完。')).toBeTruthy();
    cleanup();
    await renderHome({ plans: [failedPlan(failure)], settings: settingsOk({}, null) });
    await screen.findByText('今天的素材沒備好');
    expect(screen.getByRole('alert').textContent).toBe('本月付費上限已用完。不會自動改用其他或付費供應商。');
  });
});

describe('HomePage noon list that is not frozen', () => {
  it('(AC-T26-7) (TC-14) at noon the focus card is the noon list card; retry sends noonToday(true) once', async () => {
    at('12:40');
    const plan = makePlan(3);
    const noonToday = vi.fn((retry: boolean) => Promise.resolve(ok(retry ? noonReadyFrom(plan) : noonFailed())));
    const r = await renderHome({ plans: [failedPlan()], noonToday });
    expect(await screen.findByText('中午的字卡沒備好')).toBeTruthy();
    expect(screen.getByText('中午 · 12:30')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await screen.findByRole('heading', { name: '複習 3 張字卡' });
    expect(r.noonToday.mock.calls.filter((c) => c[0]).length).toBe(1);
    cleanup();

    await renderHome({ plans: [failedPlan()], noonToday: () => Promise.resolve(ok(noonPending)) });
    expect(await screen.findByRole('heading', { name: '中午的字卡還在準備' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
  });

  it('(AC-T26-7) (TC-15) at morning the noon row is a link to /noon with the not-ready meta', async () => {
    at('08:00');
    await renderHome({ plans: [failedPlan()], noonToday: () => Promise.resolve(ok(noonFailed())) });
    expect(await screen.findByText('中午的字卡還沒備好')).toBeTruthy();
    const row = within(panel('中午 12:30 開始')).getByRole('link');
    expect(row.getAttribute('href')).toBe('/noon');
    cleanup();

    await renderHome({ plans: [failedPlan()], noonToday: () => Promise.resolve(ok(noonPending)) });
    expect(await screen.findByText('中午的字卡還在準備')).toBeTruthy();
    expect(within(panel('中午 12:30 開始')).getByRole('link').getAttribute('href')).toBe('/noon');
  });
});

describe('HomePage waiting for the plan', () => {
  it('(AC-T26-6) (TC-11) pending polls every 5 seconds and gives up after 180 seconds', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T21:30:00+08:00'));
    const noonToday = () => Promise.resolve(ok(noonFailed()));
    const r = await renderHome({ plans: [pendingPlan], noonToday });
    const advance = async (ms: number): Promise<void> => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    await advance(0);
    expect(screen.getByText('今天的素材還在準備')).toBeTruthy();
    expect(screen.getByText('今晚 · 21:00')).toBeTruthy();
    expect(r.planToday).toHaveBeenCalledTimes(1);
    await advance(5_000);
    expect(r.planToday).toHaveBeenCalledTimes(2);
    await advance(5_000);
    expect(r.planToday).toHaveBeenCalledTimes(3);
    await advance(175_000);
    expect(screen.getByText('今天的素材沒備好')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重試' })).toBeTruthy();
  });
});

describe('HomePage rows while the plan is not ready', () => {
  const failure = makeFailure({ step: 'news', error: { kind: 'news_unavailable', message: 'x', retryable: true }, timeout_sec: null });
  const waits = (root: HTMLElement): number => root.querySelectorAll('[data-state="wait"]').length;
  const links = (root: HTMLElement): number => within(root).queryAllByRole('link').length;

  it('(AC-T26-15) (TC-25) pending with a frozen noon list: morning and evening wait, noon stays a link', async () => {
    at('08:00');
    const plan = makePlan(3);
    await renderHome({ plans: [pendingPlan], noonToday: () => Promise.resolve(ok(noonReadyFrom(plan))) });
    expect(await screen.findByText('今天的素材還在準備')).toBeTruthy();
    const morning = panel('早上 07:30 開始');
    const evening = panel('晚上 21:00 開始');
    expect(links(morning)).toBe(0);
    expect(waits(morning)).toBe(2);
    expect(links(evening)).toBe(0);
    expect(waits(evening)).toBe(3);
    expect(within(panel('中午 12:30 開始')).getByRole('link').getAttribute('href')).toBe('/noon');
    expect(within(morning).getAllByRole('button').every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
  });

  it.each(['08:00', '12:40', '21:30'])('(AC-T26-15) (TC-26) failed twice at %s: morning and evening wait', async (hhmm) => {
    at(hhmm);
    const plan = makePlan(3);
    const r = await renderHome({ plans: [failedPlan(failure), failedPlan(failure)], noonToday: () => Promise.resolve(ok(noonReadyFrom(plan))) });
    await waitFor(() => {
      expect(r.planToday).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(links(panel('早上 07:30 開始'))).toBe(0);
    expect(waits(panel('早上 07:30 開始'))).toBe(2);
    expect(links(panel('晚上 21:00 開始'))).toBe(0);
    expect(waits(panel('晚上 21:00 開始'))).toBe(3);
  });

  it('(AC-T26-15) (TC-27) the plan request has not returned: five waiting rows and no check-in', async () => {
    at('08:00');
    const r = await renderHome({ planToday: () => new Promise(() => undefined) });
    expect(waits(panel('早上 07:30 開始'))).toBe(2);
    expect(waits(panel('晚上 21:00 開始'))).toBe(3);
    expect(links(panel('早上 07:30 開始'))).toBe(0);
    expect(links(panel('晚上 21:00 開始'))).toBe(0);
    expect(r.checkin).not.toHaveBeenCalled();
  });

  it('(AC-T26-15) (TC-28) clicking a waiting row sends nothing and stays on the page', async () => {
    at('08:00');
    const plan = makePlan(3);
    const r = await renderHome({ plans: [pendingPlan], noonToday: () => Promise.resolve(ok(noonReadyFrom(plan))) });
    await screen.findByText('今天的素材還在準備');
    for (const title of ['早上 07:30 開始', '晚上 21:00 開始']) {
      for (const b of within(panel(title)).getAllByRole('button')) fireEvent.click(b);
    }
    expect(r.checkin).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: '早上 07:30 開始' })).toBeTruthy();
  });

  it('(AC-T26-16) (TC-29) (a) pending then ready after 5 seconds: the first step is a link again', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T08:00:00+08:00'));
    await renderHome({ plans: [pendingPlan, makePlan(3)], events: [opened('morning')] });
    expect(waits(panel('早上 07:30 開始'))).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    const morning = panel('早上 07:30 開始');
    expect(within(morning).getAllByRole('link')[0]?.getAttribute('href')).toBe('/morning');
    expect(waits(morning)).toBe(0);
    expect(waits(panel('晚上 21:00 開始'))).toBe(0);
    expect(links(panel('晚上 21:00 開始'))).toBe(3); // 開始錄音、看診斷、開始跟讀（T-042a 起三步都是連結）
  });

  it('(AC-T26-16) (TC-29) (b) failed twice, 重試 succeeds: the first step is a link again', async () => {
    at('08:00');
    await renderHome({ plans: [failedPlan(failure), failedPlan(failure), makePlan(3)], events: [opened('morning')] });
    await screen.findByText('今天的素材沒備好');
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => {
      expect(within(panel('早上 07:30 開始')).getAllByRole('link')[0]?.getAttribute('href')).toBe('/morning');
    });
    expect(waits(panel('早上 07:30 開始'))).toBe(0);
    expect(waits(panel('晚上 21:00 開始'))).toBe(0);
    expect(links(panel('晚上 21:00 開始'))).toBe(3);
  });

  it.each([
    ['pending', [pendingPlan]],
    ['failed', [failedPlan(failure), failedPlan(failure)]],
  ] as const)('(AC-T26-17) (TC-30) noon row stays a link with plan %s and a frozen list', async (_name, plans) => {
    at('08:00');
    const plan = makePlan(3);
    await renderHome({ plans, noonToday: () => Promise.resolve(ok(noonReadyFrom(plan))) });
    await screen.findByText(/^今天的素材/u);
    const noon = panel('中午 12:30 開始');
    expect(within(noon).getByRole('link').getAttribute('href')).toBe('/noon');
    expect(waits(noon)).toBe(0);
  });

  it.each([
    ['failed', noonFailed(), '中午的字卡還沒備好'],
    ['pending', noonPending, '中午的字卡還在準備'],
  ] as const)('(AC-T26-17) (TC-30) noon list %s while the plan waits: noon row waits with its meta', async (_name, noonList, meta) => {
    at('08:00');
    await renderHome({ plans: [pendingPlan], noonToday: () => Promise.resolve(ok(noonList)) });
    expect(await screen.findByText(meta)).toBeTruthy();
    const noon = panel('中午 12:30 開始');
    expect(within(noon).getByRole('link').getAttribute('href')).toBe('/noon');
    expect(waits(noon)).toBe(1);
  });
});
