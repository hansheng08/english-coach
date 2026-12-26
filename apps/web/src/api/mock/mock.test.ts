import { AnswerIdSchema, ArticleIdSchema, ChunkHitsSchema, DailyPlanSchema, DiagnoseResponseSchema, NtdSchema, PlanDateSchema, QuestionIdSchema, StoragePathSchema, UserIdSchema, WeeklyMetricSchema } from '@english-coach/contracts';
import { addDays, selectNoonMode } from '@english-coach/domain';
import { describe, expect, it, vi } from 'vitest';
import appSource from '../../App.tsx?raw';
import { makeTestApiClient } from '../test/fakes';
import { DEMO_USER_ID, demoSession } from './fixtures/demo-session';
import { MOCK_EVENING_ANSWER_ID, MOCK_EVENING_NO_SCRIPT_ANSWER_ID, MOCK_EVENING_TRANSCRIPT, MOCK_SCENARIOS, createMockApi, parseScenario } from './index';

const fixtureModules = import.meta.glob('./fixtures/*.ts');
const DEMO_PLAN_DATE = PlanDateSchema.parse('2026-11-29');

describe('mock api', () => {
  it('(AC-T18-4) (TC-7) every fixture file is covered here and passes its schema', () => {
    expect(Object.keys(fixtureModules).sort()).toEqual(['./fixtures/demo-session.ts', './fixtures/noon.ts']);
    expect(UserIdSchema.safeParse(DEMO_USER_ID).success).toBe(true);
    const session = demoSession();
    expect(session.ok).toBe(true);
    expect(session.ok && UserIdSchema.safeParse(session.value.userId).success).toBe(true);
  });

  it('(AC-T18-5) (TC-9) default: sign-in succeeds and getSession returns the demo identity', async () => {
    const { client } = createMockApi('');
    const signedIn = await client.signInWithPassword('a@example.com', 'x');
    const session = await client.getSession();
    expect(signedIn.ok).toBe(true);
    expect(session.ok && session.value?.userId).toBe(DEMO_USER_ID);
  });

  it('(AC-T18-5) (TC-9) error scenario: sign-in returns unauthenticated, getSession still returns the identity', async () => {
    const { client } = createMockApi('?scenario=error');
    const signedIn = await client.signInWithPassword('a@example.com', 'x');
    expect(!signedIn.ok && signedIn.error.kind).toBe('unauthenticated');
    expect((await client.getSession()).ok).toBe(true);
  });

  it('(AC-T18-7) (TC-11) parseScenario', () => {
    expect(parseScenario('')).toEqual({ scenario: 'default', unknown: null });
    expect(parseScenario('?scenario=error')).toEqual({ scenario: 'error', unknown: null });
    expect(parseScenario('?scenario=Error')).toEqual({ scenario: 'default', unknown: 'Error' });
    expect(parseScenario('?scenario=<b>x</b>')).toEqual({ scenario: 'default', unknown: '<b>x</b>' });
    for (const name of MOCK_SCENARIOS) expect(parseScenario(`?scenario=${name}`)).toEqual({ scenario: name, unknown: null });
  });

  it('(AC-T18-8) (TC-13) the preview info carries the marker and any unknown scenario name', () => {
    expect(createMockApi('?scenario=nope').preview).toEqual({ marker: '__EC_MOCK__', unknownScenario: 'nope' });
    expect(createMockApi('').preview?.unknownScenario).toBeNull();
  });

  it('(AC-T20-15) (TC-22) settings live in memory: defaults first, a patch overrides group by group, no network', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const { client } = createMockApi('');
    const first = await client.getSettings();
    expect(first.ok && first.value.settings.llm.model).toBe('gemini-3.5-flash-lite');
    expect(first.ok && first.value.paidUsageThisMonthNtd).toBe(42);
    const saved = await client.saveSettings({ llm: { model: 'gemini-3.8-flash' }, paid: { consent: true, monthly_cap_ntd: NtdSchema.parse(300) } });
    expect(saved.ok && [saved.value.settings.llm.provider, saved.value.settings.llm.model, saved.value.settings.monthly_paid_cap_ntd]).toEqual(['gemini', 'gemini-3.8-flash', 300]);
    const bad = await client.saveSettings({ srs: { step_days: [3, 2, 14], after_last_days: 14, forgot_days: 1 } });
    expect(!bad.ok && bad.error.kind === 'validation' && bad.error.issues[0]?.path).toBe('srs.step_days.1');
    const noCap = await client.saveSettings({ paid: { consent: true } });
    expect(!noCap.ok && noCap.error.kind).toBe('validation');
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('(AC-T20-9) (TC-14) the error scenario makes a save fail', async () => {
    const r = await createMockApi('?scenario=error').client.saveSettings({ cards: { prefetch: false } });
    expect(r.ok).toBe(false);
  });
});

async function readyPlan(search: string) {
  const { client } = createMockApi(search);
  const plan = await client.planToday();
  if (!plan.ok || plan.value.status !== 'ready') throw new Error('expected a ready plan');
  const cards = await client.listCards(plan.value.cardIds);
  if (!cards.ok) throw new Error('expected cards');
  return { client, plan: plan.value, cards: cards.value };
}

describe('mock api: noon', () => {
  it('(AC-T33-12) (TC-15) default has 25 cards with all three question types; ?noon=short has 18 (14 due, 4 new); empty has 0', async () => {
    const full = await readyPlan('');
    expect(full.plan.cardIds).toHaveLength(25);
    expect(full.cards).toHaveLength(25);
    const modes = full.plan.cardIds.map((id) => {
      const card = full.cards.find((c) => c.id === id);
      const item = full.plan.noonItems.find((i) => i.card_id === id);
      return card === undefined ? 'missing' : selectNoonMode({ state: card.schedule.state, exampleEn: card.exampleEn, meaningZh: card.meaningZh }, item);
    });
    expect(new Set(modes)).toEqual(new Set(['B', 'A_choice', 'A_recall']));
    expect(full.plan.seedRemaining).toBe(512);

    const short = await readyPlan('?noon=short');
    expect(short.cards).toHaveLength(18);
    expect(short.cards.filter((c) => c.schedule.dueDate !== null)).toHaveLength(14);
    expect(short.plan.seedRemaining).toBe(0);

    const empty = await readyPlan('?scenario=empty');
    expect(empty.plan.cardIds).toHaveLength(0);
    expect(empty.plan.noonItems).toHaveLength(0);
  });

  it('(AC-T33-12) (TC-15) prep-pending answers pending; srs defaults; checkin succeeds; nothing touches the network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { client } = createMockApi('?scenario=prep-pending');
    const plan = await client.planToday();
    expect(plan.ok && plan.value.status).toBe('pending');
    const srs = await client.getSrsSettings();
    expect(srs.ok && srs.value.step_days).toEqual([3, 7, 14]);
    const checkin = await client.checkin({ planDate: DEMO_PLAN_DATE, slot: 'noon', step: 'slot', status: 'opened' });
    expect(checkin).toEqual({ ok: true, value: null });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('(AC-T59-1) (TC-2) ready plans of size 25, 18 and 0 carry meta null and fallbackReason null', async () => {
    for (const query of ['', '?noon=short', '?scenario=empty']) {
      const { plan } = await readyPlan(query);
      expect(plan.status).toBe('ready');
      expect(plan.meta).toBeNull();
      expect(plan.fallbackReason).toBeNull();
    }
  });

  it('(AC-T61-18) (TC-27) the default ready noon plan carries noonFallbackReason null and parses as DailyPlan', async () => {
    const { plan } = await readyPlan('');
    expect(Object.keys(plan)).toContain('noonFallbackReason');
    expect(plan.noonFallbackReason).toBeNull();
    expect(DailyPlanSchema.safeParse(plan).success).toBe(true);
  });

  it('(AC-T33-6) review applies applyReview once per card and a second review is a conflict', async () => {
    const { client, plan, cards } = await readyPlan('');
    const first = plan.cardIds[0];
    if (first === undefined) throw new Error('no card');
    const before = cards.find((c) => c.id === first);
    const done = await client.review({ cardId: first, mode: 'A', rating: 'forgot' });
    expect(done.ok && done.value.schedule.state).toBe(before?.schedule.state === 'reviewing' ? 'learning' : before?.schedule.state);
    const again = await client.review({ cardId: first, mode: 'A', rating: 'fast' });
    expect(!again.ok && again.error.kind).toBe('conflict');
    const reviewed = await client.listReviewedCardIds(plan.planDate);
    expect(reviewed).toEqual({ ok: true, value: [first] });
  });

  it('(AC-T62-12) (TC-20) simplified, simplified-short carry llm_batch_failed with 25 and 12 cards; the other plans keep null', async () => {
    const simplified = await readyPlan('?noon=simplified');
    expect(simplified.plan.cardIds).toHaveLength(25);
    expect(simplified.plan.noonFallbackReason).toBe('llm_batch_failed');
    const short = await readyPlan('?noon=simplified-short');
    expect(short.plan.cardIds).toHaveLength(12);
    expect(short.plan.noonFallbackReason).toBe('llm_batch_failed');
    expect((await readyPlan('?noon=short')).plan.cardIds).toHaveLength(18);
    expect((await readyPlan('')).plan.noonFallbackReason).toBeNull();
  });

  it('(AC-T62-12) (TC-20) list-failed: plan and list fail until the first retry, which freezes a ready list; no network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { client } = createMockApi('?noon=list-failed');
    const plan = await client.planToday();
    expect(plan.ok && plan.value.status).toBe('failed');
    const checked = await client.noonToday(false);
    expect(checked.ok && checked.value.status).toBe('failed');
    const retried = await client.noonToday(true);
    expect(retried.ok && retried.value.status).toBe('ready');
    const again = await client.noonToday(false);
    expect(again.ok && again.value.status).toBe('ready');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('(AC-T62-12) (TC-20) list-pending answers pending to every check and retry', async () => {
    const { client } = createMockApi('?noon=list-pending');
    for (const retry of [false, true, false]) {
      const r = await client.noonToday(retry);
      expect(r.ok && r.value.status).toBe('pending');
    }
  });

  it('(AC-T62-12) (TC-20) the fixtures folder gains no file', () => {
    expect(Object.keys(fixtureModules).sort()).toEqual(['./fixtures/demo-session.ts', './fixtures/noon.ts']);
  });
});

describe('mock api: morning and check-ins (T-026)', () => {
  const planDate = PlanDateSchema.parse(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date()));

  it('(AC-T26-14) (TC-23) the three new methods are in the mock; check-ins sent in this run are read back', async () => {
    const { client } = createMockApi('');
    expect(typeof client.markArticleRead).toBe('function');
    expect(typeof client.getArticlePublishedAt).toBe('function');
    expect(await client.listCheckins(planDate)).toEqual({ ok: true, value: [] });
    await client.checkin({ planDate, slot: 'morning', step: 'slot', status: 'opened' });
    await client.checkin({ planDate, slot: 'morning', step: 'slot', status: 'opened' });
    const r = await client.listCheckins(planDate);
    expect(r.ok && r.value.map((e) => `${e.slot}.${e.step}.${e.status}`)).toEqual(['morning.slot.opened']);
  });

  it('(AC-T26-14) (TC-23) ?checkins= seeds the initial check-ins; unknown items are skipped', async () => {
    const { client } = createMockApi('?checkins=morning.opened,morning.reading.completed,nonsense');
    const r = await client.listCheckins(planDate);
    expect(r.ok && r.value.map((e) => `${e.slot}.${e.step}.${e.status}`)).toEqual(['morning.slot.opened', 'morning.reading.completed']);
  });

  it('(AC-T26-14) (TC-23) the plan carries a five-chunk article, and fallback-article answers an old article', async () => {
    const normal = await createMockApi('').client.planToday();
    expect(normal.ok && normal.value.status === 'ready' && normal.value.article.chunks.length).toBe(5);
    expect(normal.ok && normal.value.status === 'ready' && normal.value.isFallbackArticle).toBe(false);
    const { client } = createMockApi('?scenario=fallback-article');
    const old = await client.planToday();
    expect(old.ok && old.value.status === 'ready' && old.value.isFallbackArticle).toBe(true);
    const published = await client.getArticlePublishedAt(old.ok && old.value.status === 'ready' ? old.value.article.id : ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'));
    expect(published.ok && published.value.startsWith('2026-11-24')).toBe(true);
  });

  it('(AC-T26-14) (TC-23) MOCK_SCENARIOS is unchanged', () => {
    expect([...MOCK_SCENARIOS]).toEqual(['default', 'empty', 'error', 'fallback-article', 'prep-pending', 'offline']);
  });

  it('(AC-T26-14) (TC-23) makeTestApiClient answers not stubbed: for the three new methods', async () => {
    const client = makeTestApiClient();
    for (const r of [await client.listCheckins(planDate), await client.markArticleRead(ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001')), await client.getArticlePublishedAt(ArticleIdSchema.parse('00000000-0000-4000-9000-000000000001'))]) {
      expect(!r.ok && r.error.kind).toBe('internal');
      expect(!r.ok && r.error.message).toMatch(/^not stubbed:/);
    }
  });
});

describe('mock api: records methods (T-044a)', () => {
  const today = PlanDateSchema.parse(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date()));
  const longAgo = PlanDateSchema.parse('2000-01-01');
  const farFuture = PlanDateSchema.parse('2999-12-31');

  it('(AC-T44-5) (TC-10) the mock answers all four methods without any network request and has no history for today', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { client } = createMockApi('');
    const events = await client.listCheckinsBetween(longAgo, farFuture);
    expect(events.ok && events.value.length > 0).toBe(true);
    expect(events.ok && events.value.every((e) => e.planDate < today)).toBe(true);
    const counts = await client.countCardsByState();
    expect(counts.ok && Object.keys(counts.value).sort()).toEqual(['collected', 'learning', 'mastered', 'reviewing']);
    const first = await client.firstCheckinDate();
    expect(first.ok && first.value !== null && first.value < today).toBe(true);
    const noon = await client.noonCardCounts(longAgo, farFuture);
    expect(noon.ok && noon.value.size > 0 && !noon.value.has(today)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('(AC-T44-5) (TC-10) today still comes only from ?checkins= (and this run), on top of the fake history', async () => {
    const { client } = createMockApi('?checkins=morning.opened');
    const r = await client.listCheckinsBetween(today, today);
    expect(r.ok && r.value.map((e) => `${e.slot}.${e.step}.${e.status}`)).toEqual(['morning.slot.opened']);
    const none = await createMockApi('').client.listCheckinsBetween(today, today);
    expect(none).toEqual({ ok: true, value: [] });
  });

  it('(AC-T44-8) (TC-12) ?stats=failed makes both stats reads return db_failed; without it they succeed', async () => {
    const { client } = createMockApi('?stats=failed');
    const list = await client.listCheckinsBetween(longAgo, farFuture);
    const counts = await client.countCardsByState();
    expect(!list.ok && list.error.kind).toBe('db_failed');
    expect(!counts.ok && counts.error.kind).toBe('db_failed');
    const normal = await createMockApi('').client.countCardsByState();
    expect(normal.ok).toBe(true);
  });

  it('(AC-T44-5) (TC-10) makeTestApiClient answers not stubbed: <name> for the four new methods', async () => {
    const client = makeTestApiClient();
    const answers = [
      ['listCheckinsBetween', await client.listCheckinsBetween(longAgo, today)],
      ['countCardsByState', await client.countCardsByState()],
      ['firstCheckinDate', await client.firstCheckinDate()],
      ['noonCardCounts', await client.noonCardCounts(longAgo, today)],
    ] as const;
    for (const [name, r] of answers) {
      expect(!r.ok && r.error.kind).toBe('internal');
      expect(!r.ok && r.error.message).toBe(`not stubbed: ${name}`);
    }
  });
});

describe('mock api: growth and practice log (T-045)', () => {
  const today = PlanDateSchema.parse(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date()));
  const back = (n: number) => {
    const r = addDays(today, -n);
    if (!r.ok) throw new Error('date out of range');
    return r.value;
  };

  it('(AC-T45-1) (TC-1) listWeeklyMetrics gives 12 valid rows by weekStart ascending, Mastered 48 at the end, with weeks that have no answer', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const r = await createMockApi('').client.listWeeklyMetrics();
    expect(r.ok && r.value).toHaveLength(12);
    const rows = r.ok ? r.value : [];
    expect(rows.every((w) => WeeklyMetricSchema.safeParse(w).success)).toBe(true);
    expect(rows.map((w) => w.weekStart)).toEqual([...rows.map((w) => w.weekStart)].sort());
    expect(rows.every((w) => new Date(`${w.weekStart}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
    expect(rows[11]?.masteredCumulative).toBe(48);
    expect(rows[11]?.noScriptChunkSpokenRate).toBeCloseTo(0.625, 5);
    expect(rows.some((w) => w.pauseFillerCountAvg === null)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    const failed = await createMockApi('?stats=failed').client.listWeeklyMetrics();
    expect(!failed.ok && failed.error.kind).toBe('db_failed');
  });

  it('(AC-T45-5) (TC-5) listPracticeLog returns yesterday as growth.md 11/26: 停頓＋贅詞 9, 講出 2／3, a skipped step and the five steps in order', async () => {
    const { client } = createMockApi('');
    const r = await client.listPracticeLog(back(29), back(1));
    const days = r.ok ? r.value : [];
    expect(days).toHaveLength(29);
    expect(days.map((d) => d.planDate)).toEqual([...days.map((d) => d.planDate)].sort().reverse());
    expect(days[0]?.planDate).toBe(back(1));
    expect(days[0]?.rows.map((row) => row.step)).toEqual(['reading', 'shadowing', 'cards', 'first_answer', 'no_script']);
    expect(days[0]?.rows[3]?.summary).toMatchObject({ pauseFillerCount: 9, textOnly: false });
    expect(days[0]?.rows[4]?.summary).toMatchObject({ spoken: 2, targets: 3 });
    expect(days[1]?.rows[1]).toMatchObject({ step: 'shadowing', status: 'skipped' });
  });

  it('(AC-T45-6) (TC-6) only requested days come back, and the recordings of days beyond 90 are text only', async () => {
    const { client } = createMockApi('');
    const old = await client.listPracticeLog(back(100), back(91));
    expect(old.ok && old.value).toHaveLength(10);
    expect(old.ok && old.value.every((d) => d.rows.every((row) => (row.step === 'first_answer' || row.step === 'no_script' ? row.summary.textOnly : true)))).toBe(true);
    const none = await client.listPracticeLog(back(130), back(101));
    expect(none).toEqual({ ok: true, value: [] });
  });

  it('(AC-T45-8) (TC-8) getEveningAnswer gives the 11/26 first answer with 3 pauses, 6 fillers, wpm 128, and the retell with 2 of 3 chunks', async () => {
    const { client } = createMockApi('');
    const day = await client.listPracticeLog(back(1), back(1));
    const [first, retell] = day.ok ? (day.value[0]?.rows.slice(3) ?? []) : [];
    const firstId = first !== undefined && first.step === 'first_answer' ? first.summary.answerId : null;
    const retellId = retell !== undefined && retell.step === 'no_script' ? retell.summary.answerId : null;
    expect(firstId !== null && retellId !== null).toBe(true);
    const a = firstId === null ? null : await client.getEveningAnswer(firstId);
    const detail = a !== null && a.ok ? a.value : null;
    expect(detail).toMatchObject({ kind: 'first', pauseCount: 3, fillerCount: 6, wpm: 128, question: 'Describe a disagreement with a process engineer and how you resolved it.' });
    expect(detail?.marks.filter((m) => m.type === 'filler')).toHaveLength(6);
    expect(detail?.pauseAfter).toHaveLength(3);
    expect(detail?.audioPath).not.toBeNull();
    const b = retellId === null ? null : await client.getEveningAnswer(retellId);
    expect(b !== null && b.ok && b.value.hits?.filter((h) => h.level === 'full').length).toBe(2);
  });

  it('(AC-T45-8) (TC-8) an old answer has no audio path; an unknown id is not_found; audioSignedUrl needs no network', async () => {
    const { client } = createMockApi('');
    const old = await client.listPracticeLog(back(95), back(95));
    const row = old.ok ? old.value[0]?.rows[3] : undefined;
    const id = row !== undefined && row.step === 'first_answer' ? row.summary.answerId : null;
    const detail = id === null ? null : await client.getEveningAnswer(id);
    expect(detail !== null && detail.ok && detail.value.audioPath).toBeNull();
    const unknown = await client.getEveningAnswer(AnswerIdSchema.parse('00000000-0000-4000-8000-000000000001'));
    expect(!unknown.ok && unknown.error.kind).toBe('not_found');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const url = await client.audioSignedUrl(StoragePathSchema.parse(`${DEMO_USER_ID}/evening/${'0'.repeat(8)}-0000-4000-8000-000000000000.webm`));
    expect(url.ok).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('mock api: retryAnswer (T-043b)', () => {
  const req = { uploadId: 'u', questionId: QuestionIdSchema.parse('00000000-0000-4000-a000-000000000001'), kind: 'first' as const };

  it('(AC-T43-9) (TC-10) a failed send leaves a failed row; retryAnswer redoes it, returns the stt result and clears the failure', async () => {
    const { client } = createMockApi('?evsubmit=failed');
    const sent = await client.submitEveningAnswer(req);
    expect(!sent.ok && sent.error.kind).toBe('quota_exhausted');
    const row = await client.findEveningFirstAnswer(PlanDateSchema.parse('2026-11-29'));
    expect(row.ok && row.value?.status).toBe('failed');
    const redone = await client.retryAnswer(MOCK_EVENING_ANSWER_ID);
    expect(redone.ok && redone.value.step === 'stt' && redone.value.result.transcript).toBe(MOCK_EVENING_TRANSCRIPT);
    const after = await client.findEveningFirstAnswer(PlanDateSchema.parse('2026-11-29'));
    expect(after.ok && after.value?.status).toBe('transcribed');
  });

  it('(AC-T43-9) (TC-10) rate_limited: before retryAfterSec has passed retryAnswer answers rate_limited with the remaining seconds', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-29T13:30:00Z'));
      const { client } = createMockApi('?evsubmit=rate-limited');
      await client.submitEveningAnswer(req);
      vi.advanceTimersByTime(2000);
      const early = await client.retryAnswer(MOCK_EVENING_ANSWER_ID);
      expect(!early.ok && early.error.kind === 'rate_limited' && early.error.retryAfterSec).toBe(3);
      vi.advanceTimersByTime(3000);
      expect((await client.retryAnswer(MOCK_EVENING_ANSWER_ID)).ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('(AC-T43-9) (TC-10) nothing to retry or an unknown answer: conflict and not_found; upload-fail-once fails the first upload only', async () => {
    const { client } = createMockApi('?evsubmit=upload-fail-once');
    const none = await client.retryAnswer(MOCK_EVENING_ANSWER_ID);
    expect(!none.ok && none.error.kind).toBe('conflict');
    const other = await client.retryAnswer(MOCK_EVENING_NO_SCRIPT_ANSWER_ID);
    expect(!other.ok && other.error.kind).toBe('not_found');
    const audio = new ArrayBuffer(1);
    expect((await client.uploadEveningAudio('u', audio)).ok).toBe(false);
    expect((await client.uploadEveningAudio('u', audio)).ok).toBe(true);
  });
});

describe('merge union (T-020-fix3)', () => {
  it('(AC-T20-25) (TC-36) App registers both /settings and /noon behind RequireSession', () => {
    const route = (path: string) => new RegExp(`path="${path}"\\s+element=\\{\\s*<RequireSession>\\s*<\\w+Page />\\s*</RequireSession>`);
    expect(appSource).toMatch(route('/settings'));
    expect(appSource).toMatch(route('/noon'));
    expect(appSource).not.toMatch(/<<<<<<<|>>>>>>>/);
  });

  it('(AC-T20-25) (TC-37) mock and test factory both carry the settings and the six noon methods; tts stays not-stubbed', async () => {
    const { client } = createMockApi('');
    for (const name of ['getSettings', 'saveSettings', 'planToday', 'listCards', 'listReviewedCardIds', 'getSrsSettings', 'review', 'checkin'] as const) {
      expect(typeof client[name]).toBe('function');
      expect(typeof makeTestApiClient()[name]).toBe('function');
    }
    const tts = await makeTestApiClient().tts('x');
    const signed = await makeTestApiClient().ttsSignedUrl(StoragePathSchema.parse(`${DEMO_USER_ID}/${'0'.repeat(64)}.mp3`));
    expect(!tts.ok && tts.error.message).toMatch(/^not stubbed:/);
    expect(!signed.ok && signed.error.message).toMatch(/^not stubbed:/);
  });
});

describe('mock api: resume (T-036)', () => {
  const upload = {
    storagePath: StoragePathSchema.parse(`${DEMO_USER_ID}/resume/abc.pdf`),
    redactedText: 'text',
    originalFilename: 'My Resume.pdf',
    piiRemoved: { phone: 2, email: 1, address: 0 },
  };

  it('(AC-T36-7) (TC-9) default: no resume; createResume gives 15 questions and getResume then returns the new file name and counts', async () => {
    const { client } = createMockApi('');
    const before = await client.getResume();
    expect(before).toEqual({ ok: true, value: null });
    const made = await client.createResume(upload);
    expect(made.ok && made.value.questions).toHaveLength(15);
    const after = await client.getResume();
    expect(after.ok && after.value?.fileName).toBe('My Resume.pdf');
    expect(after.ok && after.value?.piiRemoved).toEqual({ phone: 2, email: 1, address: 0 });
    const removed = await client.deleteResume();
    expect(removed.ok).toBe(true);
    expect(await client.getResume()).toEqual({ ok: true, value: null });
  });

  it('(AC-T36-8) (TC-10) ?resume=fail fails the first generation only; ?resume=storage-fail and delete-fail likewise', async () => {
    const gen = createMockApi('?resume=fail').client;
    const first = await gen.createResume(upload);
    expect(!first.ok && first.error.kind).toBe('timeout');
    expect((await gen.createResume(upload)).ok).toBe(true);

    const storage = createMockApi('?resume=storage-fail').client;
    const up = await storage.uploadResumeFile(new Blob(['x']), 'pdf');
    expect(!up.ok && up.error.kind).toBe('storage_failed');
    expect((await storage.uploadResumeFile(new Blob(['x']), 'pdf')).ok).toBe(true);

    const del = createMockApi('?resume=delete-fail').client;
    expect((await del.getResume()).ok).toBe(true);
    const failed = await del.deleteResume();
    expect(!failed.ok && failed.error.kind).toBe('db_failed');
    const still = await del.getResume();
    expect(still.ok && still.value).not.toBeNull();
    expect((await del.deleteResume()).ok).toBe(true);
  });

  it('(AC-T36-7) ?resume=has starts with a resume of 15 questions', async () => {
    const { client } = createMockApi('?resume=has');
    const view = await client.getResume();
    expect(view.ok && view.value?.questions).toHaveLength(15);
    expect((await client.deleteResume()).ok).toBe(true);
  });
});

describe('mock api: cards (T-027a)', () => {
  it('(AC-T27-15) (TC-12) createCard twice with the same chunk (different case and hyphen) returns the same card and alreadyCollected true', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { client } = createMockApi('');
    const first = await client.createCard({ chunk: 'Take ownership', sourceType: 'manual' });
    const second = await client.createCard({ chunk: 'take-ownership', sourceType: 'manual', meaningZh: '不該寫入' });
    expect(first.ok && first.value.alreadyCollected).toBe(false);
    expect(second.ok && second.value.alreadyCollected).toBe(true);
    expect(second.ok && second.value.card.id).toBe(first.ok ? first.value.card.id : null);
    expect(second.ok && second.value.card.meaningZh).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('(AC-T27-15) (TC-12) createCard rejects an invalid request; lookupSelection returns a fixed fake; enrichCard fills only empty fields', async () => {
    const { client } = createMockApi('');
    const bad = await client.createCard({ chunk: 'news without sentence', sourceType: 'news' });
    expect(!bad.ok && bad.error.kind).toBe('validation');
    const looked = await client.lookupSelection({ selection: 'a', sentence: 'b' });
    expect(looked.ok && looked.value.meaningZh).not.toBe('');
    const made = await client.createCard({ chunk: 'zebra crossing ahead', sourceType: 'manual', meaningZh: '自己的意思' });
    if (!made.ok) throw new Error('create failed');
    const enriched = await client.enrichCard(made.value.card.id);
    expect(enriched.ok && enriched.value.meaningZh).toBe('自己的意思');
    expect(enriched.ok && enriched.value.synonyms.length).toBeGreaterThan(0);
    expect(enriched.ok && enriched.value.exampleEn).not.toBeNull();
  });
});

describe('mock api: add-card (T-034)', () => {
  const run = async (search: string, advanceMs: number, signal = new AbortController().signal) => {
    vi.useFakeTimers();
    try {
      const { client } = createMockApi(search);
      const events: { type: string; kind?: string }[] = [];
      const reading = (async () => {
        for await (const e of client.generateCard('ramp up', signal)) events.push(e.type === 'error' ? { type: e.type, kind: e.error.kind } : { type: e.type });
      })();
      await vi.advanceTimersByTimeAsync(advanceMs);
      await reading;
      return events;
    } finally {
      vi.useRealTimers();
    }
  };

  it('(AC-T34-5) (TC-7) the default stream sends chunk first and the rest later, then done with the model', async () => {
    vi.useFakeTimers();
    try {
      const { client } = createMockApi('');
      const events: string[] = [];
      const reading = (async () => {
        for await (const e of client.generateCard('ramp up', new AbortController().signal)) events.push(e.type);
      })();
      await vi.advanceTimersByTimeAsync(999);
      expect(events).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(events).toEqual(['chunk']);
      await vi.advanceTimersByTimeAsync(2000);
      await reading;
      expect(events).toEqual(['chunk', 'example', 'synonyms', 'done']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('(AC-T34-6) (TC-8) ?gen=partial sends only the chunk then a timeout; ?gen=fail sends quota_exhausted first', async () => {
    expect(await run('?gen=partial', 9000)).toEqual([{ type: 'chunk' }, { type: 'error', kind: 'timeout' }]);
    expect(await run('?gen=fail', 1000)).toEqual([{ type: 'error', kind: 'quota_exhausted' }]);
  });

  it('(AC-T34-7) (TC-9) listRecentManualCards returns manual cards newest first, at most 5; a repeated chunk is alreadyCollected', async () => {
    const { client } = createMockApi('');
    for (const chunk of ['alpha one', 'beta two', 'gamma three', 'delta four', 'epsilon five', 'zeta six']) {
      const made = await client.createCard({ chunk, sourceType: 'manual' });
      expect(made.ok && made.value.alreadyCollected).toBe(false);
    }
    const again = await client.createCard({ chunk: 'Beta Two', sourceType: 'manual' });
    expect(again.ok && again.value.alreadyCollected).toBe(true);
    const recent = await client.listRecentManualCards(5);
    expect(recent.ok && recent.value.map((c) => c.chunk)).toEqual(['zeta six', 'epsilon five', 'delta four', 'gamma three', 'beta two']);
  });

  it('(AC-T34-8) (TC-10) aborting the signal ends the stream without further events', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await run('', 5000, controller.signal)).toEqual([]);
  });
});

describe('mock api: evening (T-039)', () => {
  const REQ = { uploadId: '00000000-0000-4000-8000-0000000000aa', questionId: QuestionIdSchema.parse('00000000-0000-4000-a000-000000000001'), kind: 'first' } as const;

  it('(AC-T39-4) (TC-3) diagnose returns a response that passes DiagnoseResponseSchema, with a hole before the first source and a sentence with no source', async () => {
    const { client } = createMockApi('');
    const r = await client.diagnoseEveningAnswer(MOCK_EVENING_ANSWER_ID);
    expect(r.ok && DiagnoseResponseSchema.safeParse(r.value).success).toBe(true);
    if (!r.ok) return;
    expect(r.value.transcript).toBe(MOCK_EVENING_TRANSCRIPT);
    expect(r.value.words.join(' ')).toBe(MOCK_EVENING_TRANSCRIPT);
    expect(r.value.diagnosis.marks.map((m) => m.type).sort()).toEqual(['filler', 'grammar', 'plain']);
    expect(r.value.diagnosis.senior.some((s) => s.source === null)).toBe(true);
    const unknown = await client.diagnoseEveningAnswer(AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e02'));
    expect(!unknown.ok && unknown.error.kind).toBe('not_found');
  });

  it('(AC-T39-1) (TC-1) ?evhints=N gives that many hint cards (default 3, at most 4)', async () => {
    const count = async (search: string): Promise<number> => {
      const r = await createMockApi(search).client.listEveningHintSources(DEMO_PLAN_DATE);
      return r.ok ? r.value.reviewedToday.length : -1;
    };
    expect(await count('')).toBe(3);
    expect(await count('?evhints=4')).toBe(4);
    expect(await count('?evhints=1')).toBe(1);
    expect(await count('?evhints=0')).toBe(0);
    expect(await count('?evhints=99')).toBe(4);
    const r = await createMockApi('').client.listEveningHintSources(DEMO_PLAN_DATE);
    expect(r.ok && r.value.reviewedToday.every((c) => r.value.states.has(c.cardId))).toBe(true);
  });

  it('(AC-T39-4) (TC-3) ?evsubmit= picks the failure of the upload or of the submit; the default succeeds', async () => {
    const run = async (search: string) => {
      const { client } = createMockApi(search);
      const up = await client.uploadEveningAudio(REQ.uploadId, new ArrayBuffer(1));
      return { up, sent: await client.submitEveningAnswer(REQ) };
    };
    const ok1 = await run('');
    expect(ok1.up.ok && ok1.sent.ok && ok1.sent.value.answerId).toBe(MOCK_EVENING_ANSWER_ID);
    expect((await run('?evsubmit=upload-fail')).up.ok).toBe(false);
    const failed = await run('?evsubmit=failed');
    expect(!failed.sent.ok && failed.sent.error.kind).toBe('quota_exhausted');
    const retry = await run('?evsubmit=needs-retry');
    expect(!retry.sent.ok && retry.sent.error.kind === 'conflict' && retry.sent.error.answerId).toBe(MOCK_EVENING_ANSWER_ID);
    const rejected = await run('?evsubmit=rejected');
    expect(!rejected.sent.ok && rejected.sent.error.kind === 'validation' && rejected.sent.error.issues.some((i) => i.path === 'audio')).toBe(true);
  });

  it('(AC-T39-6) (TC-5) the first answer: none by default, one after a submit, or preset by ?evfirst=', async () => {
    const { client } = createMockApi('');
    expect(await client.findEveningFirstAnswer(DEMO_PLAN_DATE)).toEqual({ ok: true, value: null });
    await client.submitEveningAnswer(REQ);
    const after = await client.findEveningFirstAnswer(DEMO_PLAN_DATE);
    expect(after.ok && after.value?.id).toBe(MOCK_EVENING_ANSWER_ID);
    const diagnosed = await createMockApi('?evfirst=diagnosed').client.findEveningFirstAnswer(DEMO_PLAN_DATE);
    expect(diagnosed.ok && diagnosed.value?.status).toBe('diagnosed');
    const failed = await createMockApi('?evfirst=failed').client.findEveningFirstAnswer(DEMO_PLAN_DATE);
    expect(failed.ok && failed.value?.status).toBe('failed');
  });

  it('(AC-T39-5) (TC-4) last week averages exist by default and are all null with ?evweek=none', async () => {
    const some = await createMockApi('').client.lastWeekEveningAverages(DEMO_PLAN_DATE);
    expect(some.ok && some.value.pauseCount !== null && some.value.fillerCount !== null && some.value.wpm !== null).toBe(true);
    const none = await createMockApi('?evweek=none').client.lastWeekEveningAverages(DEMO_PLAN_DATE);
    expect(none).toEqual({ ok: true, value: { pauseCount: null, fillerCount: null, wpm: null } });
  });

  it('(AC-T40-8) (AC-T40-9) (TC-8) upgradeEvening: new chunks become priority new cards in index order, a repeat is alreadyCollected, 0 is fine', async () => {
    const { client } = createMockApi('');
    const first = await client.upgradeEvening({ answerId: MOCK_EVENING_ANSWER_ID, chunkIndexes: [2, 0] });
    expect(first.ok && first.value.items.map((i) => [i.index, i.alreadyCollected, i.card.priorityNew, i.card.schedule.state])).toEqual([
      [0, false, true, 'collected'],
      [2, false, true, 'collected'],
    ]);
    const again = await client.upgradeEvening({ answerId: MOCK_EVENING_ANSWER_ID, chunkIndexes: [0] });
    expect(again.ok && again.value.items.map((i) => i.alreadyCollected)).toEqual([true]);
    const none = await client.upgradeEvening({ answerId: MOCK_EVENING_ANSWER_ID, chunkIndexes: [] });
    expect(none.ok && none.value.items).toEqual([]);
  });

  it('(AC-T40-8) (TC-8) upgradeEvening rejects an out-of-range index and an unknown answer', async () => {
    const { client } = createMockApi('');
    const range = await client.upgradeEvening({ answerId: MOCK_EVENING_ANSWER_ID, chunkIndexes: [3] });
    expect(!range.ok && range.error.kind).toBe('validation');
    const unknown = await client.upgradeEvening({ answerId: AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e02'), chunkIndexes: [] });
    expect(!unknown.ok && unknown.error.kind).toBe('not_found');
  });

  it('(AC-T40-10) (TC-9) ?evupgrade=fail fails the first upgrade with db_failed, then succeeds', async () => {
    const { client } = createMockApi('?evupgrade=fail');
    const first = await client.upgradeEvening({ answerId: MOCK_EVENING_ANSWER_ID, chunkIndexes: [] });
    expect(!first.ok && first.error.kind).toBe('db_failed');
    const second = await client.upgradeEvening({ answerId: MOCK_EVENING_ANSWER_ID, chunkIndexes: [] });
    expect(second.ok).toBe(true);
  });
});

describe('mock api: retell and no-script (T-042a)', () => {
  const REQ = { uploadId: '00000000-0000-4000-8000-0000000000aa', questionId: QuestionIdSchema.parse('00000000-0000-4000-a000-000000000001') } as const;

  it('(AC-T42-3) (TC-3) readEveningRetellSource follows the last upgrade: [] before any, then the picked indexes in order; ?evpicked= presets them', async () => {
    const { client } = createMockApi('');
    const before = await client.readEveningRetellSource(MOCK_EVENING_ANSWER_ID);
    expect(before.ok && before.value?.selectedUpgradeIndexes).toEqual([]);
    expect(before.ok && before.value?.senior.length).toBeGreaterThan(0);
    expect(before.ok && before.value?.upgradeChunks).toHaveLength(3);
    await client.upgradeEvening({ answerId: MOCK_EVENING_ANSWER_ID, chunkIndexes: [2, 0] });
    const after = await client.readEveningRetellSource(MOCK_EVENING_ANSWER_ID);
    expect(after.ok && after.value?.selectedUpgradeIndexes).toEqual([0, 2]);
    const preset = await createMockApi('?evpicked=0,2').client.readEveningRetellSource(MOCK_EVENING_ANSWER_ID);
    expect(preset.ok && preset.value?.selectedUpgradeIndexes).toEqual([0, 2]);
    const none = await createMockApi('?evpicked=none').client.readEveningRetellSource(MOCK_EVENING_ANSWER_ID);
    expect(none.ok && none.value?.selectedUpgradeIndexes).toEqual([]);
  });

  it('(AC-T42-3) (TC-3) readEveningRetellSource is null for another answer and when the first answer failed (?evfirst=failed)', async () => {
    const other = await createMockApi('').client.readEveningRetellSource(MOCK_EVENING_NO_SCRIPT_ANSWER_ID);
    expect(other).toEqual({ ok: true, value: null });
    const failed = await createMockApi('?evfirst=failed').client.readEveningRetellSource(MOCK_EVENING_ANSWER_ID);
    expect(failed).toEqual({ ok: true, value: null });
  });

  it('(AC-T42-3) (TC-10) a no_script submit returns its own answer id and does not count as a first answer; /chunks then returns ChunkHits for the picked chunks', async () => {
    const { client } = createMockApi('?evpicked=0,2');
    const sent = await client.submitEveningAnswer({ ...REQ, kind: 'no_script' });
    expect(sent.ok && sent.value.answerId).toBe(MOCK_EVENING_NO_SCRIPT_ANSWER_ID);
    expect(await client.findEveningFirstAnswer(DEMO_PLAN_DATE)).toEqual({ ok: true, value: null });
    const hits = await client.chunksEveningAnswer(MOCK_EVENING_NO_SCRIPT_ANSWER_ID);
    expect(hits.ok && ChunkHitsSchema.safeParse(hits.value).success).toBe(true);
    expect(hits.ok && hits.value.kind).toBe('no_script');
    expect(hits.ok && hits.value.hits.map((h) => h.target)).toEqual(['spend my evenings', 'practice every day']);
    const unknown = await client.chunksEveningAnswer(MOCK_EVENING_ANSWER_ID);
    expect(!unknown.ok && unknown.error.kind).toBe('not_found');
  });

  it('(AC-T42-6) (TC-6) ?evchunks=fail fails the first /chunks with db_failed, then succeeds', async () => {
    const { client } = createMockApi('?evchunks=fail');
    const first = await client.chunksEveningAnswer(MOCK_EVENING_NO_SCRIPT_ANSWER_ID);
    expect(!first.ok && first.error.kind).toBe('db_failed');
    const second = await client.chunksEveningAnswer(MOCK_EVENING_NO_SCRIPT_ANSWER_ID);
    expect(second.ok).toBe(true);
  });
});

describe('mock api: evening result (T-042b)', () => {
  it('(AC-T42-10) (TC-11) readEveningChunkResult is null for another answer; hits are null until /chunks ran, then match it (?evhits sets the levels)', async () => {
    const { client } = createMockApi('?evpicked=0,1,2&evhits=full,partial,none');
    expect(await client.readEveningChunkResult(MOCK_EVENING_ANSWER_ID)).toEqual({ ok: true, value: null });
    const before = await client.readEveningChunkResult(MOCK_EVENING_NO_SCRIPT_ANSWER_ID);
    expect(before.ok && before.value?.hits).toBeNull();
    const computed = await client.chunksEveningAnswer(MOCK_EVENING_NO_SCRIPT_ANSWER_ID);
    const after = await client.readEveningChunkResult(MOCK_EVENING_NO_SCRIPT_ANSWER_ID);
    expect(computed.ok && computed.value.hits.map((h) => h.level)).toEqual(['full', 'partial', 'none']);
    expect(computed.ok && computed.value.score).toBe(1);
    expect(after.ok && after.value?.hits?.map((h) => h.level)).toEqual(['full', 'partial', 'none']);
    expect(after.ok && after.value?.fullHitCount).toBe(1);
    expect(after.ok && after.value?.targetCount).toBe(3);
  });

  it('(AC-T42-11) (TC-12) ?evmastered sets the Mastered count', async () => {
    const r = await createMockApi('?evmastered=49').client.countCardsByState();
    expect(r.ok && r.value.mastered).toBe(49);
  });

  it('(AC-T72-2) (TC-3) mock settings: shadow_auto_listen starts false, saving it sticks, and saving m2_seen keeps it', async () => {
    const api = createMockApi('');
    const first = await api.client.getSettings();
    expect(first.ok && first.value.settings.ui.shadow_auto_listen).toBe(false);
    const saved = await api.client.saveSettings({ ui: { shadow_auto_listen: true } });
    expect(saved.ok && saved.value.settings.ui.shadow_auto_listen).toBe(true);
    const seen = await api.client.saveSettings({ ui: { m2_seen: [15] } });
    expect(seen.ok && seen.value.settings.ui).toEqual({ m2_seen: [15], shadow_auto_listen: true });
    const again = await api.client.getSettings();
    expect(again.ok && again.value.settings.ui.shadow_auto_listen).toBe(true);
  });

  it('(AC-T42-12) (TC-13) ?m2seen seeds ui.m2_seen, saves union it, and ?m2save=fail rejects the ui patch', async () => {
    const seeded = await createMockApi('?m2seen=15').client.getSettings();
    expect(seeded.ok && seeded.value.settings.ui.m2_seen).toEqual([15]);
    const saved = await createMockApi('').client.saveSettings({ ui: { m2_seen: [15] } });
    expect(saved.ok && saved.value.settings.ui.m2_seen).toEqual([15]);
    const failing = await createMockApi('?m2save=fail').client.saveSettings({ ui: { m2_seen: [15] } });
    expect(!failing.ok && failing.error.kind).toBe('db_failed');
  });
});
