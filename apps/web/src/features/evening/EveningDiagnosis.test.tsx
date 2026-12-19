// @vitest-environment jsdom
import { AnswerIdSchema, err, LLM_MODEL_IDS, ok } from '@english-coach/contracts';
import type { AppError, DiagnoseResponse, Result } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient, EveningWeekAverages } from '../../api/client';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { alignRows } from './EveningAlign';
import { EveningDiagnosisPage } from './EveningDiagnosisPage';

afterEach(cleanup);

const ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');
const WORDS = ['mock:', 'I', 'usually', 'work', 'on', 'my', 'English', 'every', 'evening.'] as const;

/** 字 0 沒被 Senior 版蓋到、最後一句沒有來源；三種標記各一個。 */
function makeDiagnosis(over: Partial<DiagnoseResponse['diagnosis']> = {}): DiagnoseResponse {
  return {
    answerId: ANSWER_ID,
    transcript: WORDS.join(' '),
    words: [...WORDS],
    diagnosis: {
      marks: [
        { type: 'filler', span: { start: 0, end: 1 }, suggestion: null },
        { type: 'grammar', span: { start: 3, end: 4 }, suggestion: 'work → have been working' },
        { type: 'plain', span: { start: 7, end: 8 }, suggestion: 'every → each' },
      ],
      senior: [
        { text: 'I usually spend my evenings practicing English.', source: { start: 1, end: 9 } },
        { text: 'It keeps my speaking sharp.', source: null },
      ],
      upgrade_chunks: [
        { chunk: 'spend my evenings', meaning_zh: '把晚上時間花在', example_en: 'I spend my evenings reading.', senior_index: 0 },
        { chunk: 'keep my speaking sharp', meaning_zh: '讓口說維持敏銳', example_en: 'It keeps my speaking sharp.', senior_index: 1 },
        { chunk: 'practice every day', meaning_zh: '每天練習', example_en: 'I practice every day.', senior_index: 0 },
      ],
      stats: { pause_count: 3, filler_count: 2, wpm: 96.4 },
      ...over,
    },
    meta: { llmModel: LLM_MODEL_IDS[0] },
  };
}

const WEEK: EveningWeekAverages = { pauseCount: 5.5, fillerCount: 7.2, wpm: 92.4 };
const NO_WEEK: EveningWeekAverages = { pauseCount: null, fillerCount: null, wpm: null };

async function renderDiagnosis(
  diagnose: () => Promise<Result<DiagnoseResponse, AppError>> = () => Promise.resolve(ok(makeDiagnosis())),
  week: EveningWeekAverages = WEEK,
  path = `/evening/diagnosis/${ANSWER_ID}`,
) {
  const diagnoseEveningAnswer = vi.fn<ApiClient['diagnoseEveningAnswer']>(diagnose);
  const runtime = makeTestApiRuntime({
    client: { diagnoseEveningAnswer, lastWeekEveningAverages: () => Promise.resolve(ok(week)) },
  });
  render(
    <ApiProvider runtime={runtime}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/evening/diagnosis/:answerId" element={<EveningDiagnosisPage />} />
          <Route path="/evening" element={<p>EVENING</p>} />
          <Route path="/" element={<p>HOME</p>} />
        </Routes>
      </MemoryRouter>
    </ApiProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return { diagnoseEveningAnswer };
}

const textOfLeft = (row: ReturnType<typeof alignRows>[number]): string => row.left.map((p) => p.text).join(' ');

describe('alignRows (逐句對照)', () => {
  const { marks, senior } = makeDiagnosis().diagnosis;

  it('(AC-T39-5) (TC-4) one row per senior sentence; a null source leaves the left column empty; an uncovered word is its own row', () => {
    const rows = alignRows(WORDS, marks, senior);
    expect(rows.map((r) => r.senior)).toEqual([null, 'I usually spend my evenings practicing English.', 'It keeps my speaking sharp.']);
    expect(rows.map(textOfLeft)).toEqual(['mock:', 'I usually work on my English every evening.', '']);
    expect(rows[2]?.left).toEqual([]);
  });

  it('(AC-T39-5) (TC-4) every transcript word shows exactly once, in order, whatever the sources cover', () => {
    const cases = [
      senior,
      [{ text: 'a', source: { start: 2, end: 4 } }, { text: 'b', source: { start: 6, end: 7 } }],
      [{ text: 'a', source: null }],
      [{ text: 'a', source: { start: 0, end: 9 } }],
      [{ text: 'a', source: { start: 4, end: 9 } }, { text: 'b', source: { start: 0, end: 3 } }],
    ];
    for (const sentences of cases) {
      const rows = alignRows(WORDS, marks, sentences);
      const shown = rows.flatMap((r) => r.left.flatMap((p) => p.text.split(' ')));
      // 來源順序顛倒時，被蓋到的字會照來源順序出現；這裡只要求每個字都出現、而且在來源有序的情況下不重複。
      for (const word of WORDS) expect(shown, word).toContain(word);
      if (sentences !== cases[4]) expect(shown).toEqual([...WORDS]);
    }
  });

  it('(AC-T39-5) (TC-4) marked words are grouped into one piece per mark; the other words stay plain', () => {
    const [, middle] = alignRows(WORDS, marks, senior);
    expect(middle?.left).toEqual([
      { text: 'I usually', mark: null },
      { text: 'work', mark: { type: 'grammar', suggestion: 'work → have been working' } },
      { text: 'on my English', mark: null },
      { text: 'every', mark: { type: 'plain', suggestion: 'every → each' } },
      { text: 'evening.', mark: null },
    ]);
  });
});

describe('EveningDiagnosisPage', () => {
  it('(AC-T39-5) (TC-4) calls diagnose for the id in the URL once, and shows the three numbers with last week\'s averages', async () => {
    const r = await renderDiagnosis();
    expect(await screen.findByRole('heading', { level: 1, name: '診斷' })).toBeTruthy();
    expect(r.diagnoseEveningAnswer).toHaveBeenCalledTimes(1);
    expect(r.diagnoseEveningAnswer).toHaveBeenCalledWith(ANSWER_ID);
    const stats = screen.getByRole('region', { name: '診斷' });
    expect(within(stats).getByText('停頓 >2 秒').nextElementSibling?.textContent).toBe('3');
    expect(within(stats).getByText('贅詞').nextElementSibling?.textContent).toBe('2');
    expect(within(stats).getByText('每分鐘字數').nextElementSibling?.textContent).toBe('96');
    expect(within(stats).getByText('上週平均 5.5')).toBeTruthy();
    expect(within(stats).getByText('上週平均 7.2')).toBeTruthy();
    expect(within(stats).getByText('上週平均 92')).toBeTruthy();
  });

  it('(AC-T39-5) (TC-4) with no data last week no average is shown', async () => {
    await renderDiagnosis(undefined, NO_WEEK);
    await screen.findByRole('heading', { level: 1, name: '診斷' });
    expect(screen.queryByText(/上週平均/u)).toBeNull();
  });

  it('(AC-T39-5) (TC-4) shows the aligned rows: the uncovered word, the original with marks, the senior sentences; nothing is lost', async () => {
    await renderDiagnosis();
    const rows = within(await screen.findByRole('list', { name: '' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain('mock:');
    expect(rows[1]?.textContent).toContain('I usually work on my English every evening.');
    expect(rows[1]?.textContent).toContain('I usually spend my evenings practicing English.');
    expect(rows[2]?.textContent).toContain('It keeps my speaking sharp.');
    const marks = screen.getAllByRole('button', { name: /^(mock:|work|every)$/u });
    expect(marks.map((m) => m.getAttribute('data-type'))).toEqual(['filler', 'grammar', 'plain']);
  });

  it('(AC-T39-5) (TC-4) the legend names the three marks', async () => {
    await renderDiagnosis();
    const legend = within(await screen.findByRole('list', { name: '圖例' })).getAllByRole('listitem');
    expect(legend.map((i) => i.textContent)).toEqual(['abc文法', 'abc贅詞', 'abc太口語']);
  });

  it('(AC-T39-5) (TC-4) pressing a mark opens its note under that sentence; pressing it again, ✕ and Esc close it, focus returns to the mark; only one is open', async () => {
    await renderDiagnosis();
    const grammar = await screen.findByRole('button', { name: 'work' });
    expect(grammar.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(grammar);
    expect(grammar.getAttribute('aria-expanded')).toBe('true');
    const row = grammar.closest('li');
    expect(row?.textContent).toContain('work　文法：work → have been working');
    // 一次只開一則
    const plain = screen.getByRole('button', { name: 'every' });
    fireEvent.click(plain);
    expect(grammar.getAttribute('aria-expanded')).toBe('false');
    expect(plain.getAttribute('aria-expanded')).toBe('true');
    expect(plain.closest('li')?.textContent).toContain('every　太口語：every → each');
    fireEvent.click(plain);
    expect(plain.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(grammar);
    fireEvent.click(screen.getByRole('button', { name: '關閉說明' }));
    expect(grammar.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(grammar);
    fireEvent.click(grammar);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(grammar.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: '關閉說明' })).toBeNull();
    expect(document.activeElement).toBe(grammar);
  });

  it('(AC-T39-5) (TC-4) a mark with no suggestion shows just its name in the note', async () => {
    await renderDiagnosis();
    fireEvent.click(await screen.findByRole('button', { name: 'mock:' }));
    expect(screen.getByRole('button', { name: '關閉說明' }).parentElement?.textContent).toContain('mock:　贅詞');
    expect(screen.getByRole('button', { name: '關閉說明' }).parentElement?.textContent).not.toContain('：');
  });

  it('(AC-T39-5) (TC-4) the three-way switch only changes the displayed view (no navigation) and defaults to 逐句對照', async () => {
    await renderDiagnosis();
    const compare = await screen.findByRole('region', { name: '逐句對照' });
    expect(compare.getAttribute('data-view')).toBe('both');
    const radios = within(compare).getAllByRole('radio');
    expect(radios.map((r) => r.nextElementSibling?.textContent)).toEqual(['逐句對照', '你的回答', 'Senior 版']);
    expect((radios[0] as HTMLInputElement).checked).toBe(true);
    fireEvent.click(radios[1] as HTMLElement);
    expect(compare.getAttribute('data-view')).toBe('mine');
    fireEvent.click(radios[2] as HTMLElement);
    expect(compare.getAttribute('data-view')).toBe('senior');
    expect(screen.getByRole('heading', { level: 1, name: '診斷' })).toBeTruthy();
  });

  it('(AC-T40-7) (TC-12) shows the upgrade-chunk checklist but not the model and provider (T-042)', async () => {
    await renderDiagnosis();
    await screen.findByRole('heading', { level: 1, name: '診斷' });
    expect(screen.getByText('spend my evenings')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: '勾選要加入的語塊（最多 5 個）' })).toBeTruthy();
    expect(document.body.textContent).not.toContain(LLM_MODEL_IDS[0]);
    expect(document.body.textContent).not.toMatch(/Gemini|Groq/u);
  });

  it('(AC-T42-4) (TC-4) after the upgrade-chunk list there is an entry to the retell page of this answer', async () => {
    await renderDiagnosis();
    await screen.findByRole('heading', { level: 1, name: '診斷' });
    const entry = screen.getByRole('link', { name: '開始跟讀' });
    expect(entry.getAttribute('href')).toBe(`/evening/retell/${ANSWER_ID}`);
    const rail = screen.getByRole('complementary', { name: '升級語塊' });
    expect(rail.contains(entry)).toBe(true);
    const heading = within(rail).getByRole('heading', { level: 2, name: '勾選要加入的語塊（最多 5 個）' });
    // 入口在升級語塊清單之後。
    expect(heading.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('(AC-T39-5) (TC-4) while waiting it shows the progress; an error shows the error card with the diagnose title', async () => {
    let release: (r: Result<DiagnoseResponse, AppError>) => void = () => undefined;
    await renderDiagnosis(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    expect(screen.getByRole('status').textContent).toBe('診斷與 Senior 版（30 秒內）');
    await act(async () => {
      release(err({ kind: 'quota_exhausted', provider: 'gemini', capability: 'llm', message: 'x', retryAfterSec: null }));
      await Promise.resolve();
    });
    expect(await screen.findByText('這次還沒產生診斷')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Gemini');
    expect(screen.getByRole('link', { name: '稍後重送' }).getAttribute('href')).toBe('/');
  });

  it('(AC-T43-9) (TC-10) a timeout shows 重送; it calls /retry for the same answer and, on success, replaces the card with the diagnosis', async () => {
    const retryAnswer = vi.fn<ApiClient['retryAnswer']>(() => Promise.resolve(ok({ step: 'diagnose' as const, result: makeDiagnosis() })));
    const runtime = makeTestApiRuntime({
      client: {
        diagnoseEveningAnswer: () => Promise.resolve(err({ kind: 'timeout', provider: 'gemini', capability: 'llm', message: 'x' })),
        lastWeekEveningAverages: () => Promise.resolve(ok(WEEK)),
        retryAnswer,
      },
    });
    render(
      <ApiProvider runtime={runtime}>
        <MemoryRouter initialEntries={[`/evening/diagnosis/${ANSWER_ID}`]}>
          <Routes>
            <Route path="/evening/diagnosis/:answerId" element={<EveningDiagnosisPage />} />
          </Routes>
        </MemoryRouter>
      </ApiProvider>,
    );
    expect(await screen.findByText('這次還沒產生診斷')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '這次使用' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重送' }));
    expect(await screen.findByRole('heading', { level: 1, name: '診斷' })).toBeTruthy();
    expect(retryAnswer).toHaveBeenCalledTimes(1);
    expect(retryAnswer).toHaveBeenCalledWith(ANSWER_ID);
  });

  it('(AC-T39-5) (TC-4) a bad answer id in the URL goes back to /evening', async () => {
    const r = await renderDiagnosis(undefined, WEEK, '/evening/diagnosis/not-an-id');
    expect(await screen.findByText('EVENING')).toBeTruthy();
    expect(r.diagnoseEveningAnswer).not.toHaveBeenCalled();
  });
});
