// @vitest-environment jsdom
import { err, ok, PlanDateSchema } from '@english-coach/contracts';
import type { AnswerId } from '@english-coach/contracts';
import { addDays } from '@english-coach/domain';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup'; // afterEach(cleanup) 與 matchMedia stub
import { ApiProvider } from '../../api';
import type { ApiClient, EveningAnswerDetail } from '../../api/client';
import { mockEveningAnswer, mockPracticeLog } from '../../api/mock/fixtures/growth/data';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { AnswerDetailPage, expiryDate } from './AnswerDetailPage';

const TODAY = PlanDateSchema.parse('2026-12-08');
const back = (n: number) => {
  const r = addDays(TODAY, -n);
  if (!r.ok) throw new Error('date out of range');
  return r.value;
};

/** 昨天（growth.md 的 11/26 那一組）的首答與無稿重答，以及 95 天前的首答（錄音已刪）。 */
function idsAt(offset: number): { readonly first: AnswerId; readonly retell: AnswerId } {
  const day = mockPracticeLog(TODAY, back(offset), back(offset))[0];
  const first = day?.rows.find((r) => r.step === 'first_answer');
  const retell = day?.rows.find((r) => r.step === 'no_script');
  if (first?.step !== 'first_answer' || retell?.step !== 'no_script' || first.summary.answerId === null || retell.summary.answerId === null) throw new Error('no fixture');
  return { first: first.summary.answerId, retell: retell.summary.answerId };
}
const RECENT = idsAt(1);
const OLD = idsAt(95);

function detailOf(id: AnswerId): EveningAnswerDetail {
  const d = mockEveningAnswer(TODAY, id);
  if (d === null) throw new Error('no detail');
  return d;
}

function Probe() {
  return <span data-testid="path">{useLocation().pathname}</span>;
}

function show(id: string, client: Partial<ApiClient>) {
  return render(
    <ApiProvider runtime={makeTestApiRuntime({ client })}>
      <MemoryRouter initialEntries={[`/records/log/${id}`]}>
        <Routes>
          <Route path="/records/log/:answerId" element={<AnswerDetailPage />} />
          <Route path="/records/log" element={<span>log list</span>} />
          <Route path="/login" element={<span>login</span>} />
        </Routes>
        <Probe />
      </MemoryRouter>
    </ApiProvider>,
  );
}
const serve = (extra: Partial<ApiClient> = {}): Partial<ApiClient> => ({
  getEveningAnswer: (id) => Promise.resolve(ok(detailOf(id))),
  ...extra,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('single evening answer page', () => {
  it('(AC-T45-8) (TC-8) shows the question, the transcript with read-only marks, the Senior version with underlined chunks, and the heading with the day', async () => {
    const { container } = show(RECENT.first, serve());
    expect(await screen.findByRole('heading', { level: 1, name: '12/7（一）晚上・首答' })).toBeTruthy();
    expect(screen.getByText('Describe a disagreement with a process engineer and how you resolved it.')).toBeTruthy();
    expect(screen.queryByText(/引用你的履歷/)).toBeNull();
    // 標記只看不點：標記不是按鈕、也不是連結
    expect(container.querySelectorAll('[data-mark]').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('[data-mark] button, button[data-mark], a[data-mark]')).toHaveLength(0);
    const senior = screen.getByRole('region', { name: 'Senior 版' });
    expect([...senior.querySelectorAll('u')].map((u) => u.textContent)).toEqual(['pushed back on', 'walked him through', 'met in the middle']);
    expect(screen.getByRole('link', { name: /紀錄/ }).getAttribute('href')).toBe('/records/log');
  });

  it('(AC-T45-8) (TC-8) the number of marks equals the scores on the right: 停頓 3, 贅詞 6, 每分鐘字數 128', async () => {
    const { container } = show(RECENT.first, serve());
    await screen.findByRole('region', { name: '分數' });
    expect(container.querySelectorAll('[data-mark][data-type="filler"]')).toHaveLength(6);
    expect(container.querySelectorAll('[data-pause]')).toHaveLength(3);
    const scores = screen.getByRole('region', { name: '分數' });
    const value = (label: string) => within(scores).getByText(label).parentElement?.querySelector('dd')?.textContent;
    expect(value('停頓 >2 秒')).toBe('3');
    expect(value('贅詞')).toBe('6');
    expect(value('每分鐘字數')).toBe('128');
  });

  it('(AC-T45-8) (TC-8) names the speech-to-text and the model that were used (AC-24)', async () => {
    show(RECENT.first, serve());
    const meta = await screen.findByRole('region', { name: '這次使用的服務' });
    expect(within(meta).getByText(/^語音轉文字：/).textContent).toContain('Groq');
    expect(within(meta).getByText(/^診斷：/).textContent).toContain('Gemini');
  });

  it('(AC-T45-8) (TC-8) with a recording: a play button, the keep-until date from audio_expires_at, and no URL request until it is pressed', async () => {
    const audioSignedUrl = vi.fn<ApiClient['audioSignedUrl']>(() => Promise.resolve(err({ kind: 'storage_failed', op: 'sign', message: 'x' })));
    show(RECENT.first, serve({ audioSignedUrl }));
    expect(await screen.findByRole('button', { name: '播放錄音' })).toBeTruthy();
    expect(screen.getByText(`錄音保存到 ${expiryDate(detailOf(RECENT.first).audioExpiresAt) ?? ''}（90 天），之後只剩文字。`)).toBeTruthy();
    expect(expiryDate(detailOf(RECENT.first).audioExpiresAt)).toBe('2027/3/7');
    expect(audioSignedUrl).not.toHaveBeenCalled();
  });

  it('(AC-T45-8) (TC-8) without a recording (audio_path null): one line of text, no player, and audioSignedUrl is never called', async () => {
    const audioSignedUrl = vi.fn<ApiClient['audioSignedUrl']>(() => Promise.resolve(ok('https://x.test/a.webm')));
    show(OLD.first, serve({ audioSignedUrl }));
    expect(await screen.findByText('錄音已超過 90 天，只保留文字')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '播放錄音' })).toBeNull();
    expect(screen.queryByText(/錄音保存到/)).toBeNull();
    expect(screen.getByRole('region', { name: '逐字稿' })).toBeTruthy();
    expect(audioSignedUrl).not.toHaveBeenCalled();
  });

  it('(AC-T45-11) (TC-12) when the signed URL fails, only the recording area shows the reason and 重試; transcript and Senior stay', async () => {
    const audioSignedUrl = vi.fn<ApiClient['audioSignedUrl']>(() => Promise.resolve(err({ kind: 'storage_failed', op: 'sign', message: 'createSignedUrl failed' })));
    const { container } = show(RECENT.first, serve({ audioSignedUrl }));
    fireEvent.click(await screen.findByRole('button', { name: '播放錄音' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('錄音暫時取不到，請再試一次。');
    expect(within(alert).getByRole('button', { name: '重試' })).toBeTruthy();
    expect(container.querySelectorAll('[data-mark]').length).toBeGreaterThan(0);
    expect(screen.getByRole('region', { name: 'Senior 版' })).toBeTruthy();
    fireEvent.click(within(alert).getByRole('button', { name: '重試' }));
    await waitFor(() => {
      expect(audioSignedUrl).toHaveBeenCalledTimes(2);
    });
  });

  it('(AC-T45-8) (TC-8) the no-script answer lists what was said (+1) and what was not (這次沒講到), with no Senior card and no first-answer scores', async () => {
    show(RECENT.retell, serve());
    expect(await screen.findByRole('heading', { level: 1, name: '12/7（一）晚上・無稿重答' })).toBeTruthy();
    const list = screen.getByRole('region', { name: '講出清單' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.getAttribute('data-level'))).toEqual(['full', 'full', 'none']);
    expect(within(items[0] as HTMLElement).getByText('+1')).toBeTruthy();
    expect(within(items[2] as HTMLElement).getByText(/這次沒講到/)).toBeTruthy();
    expect(within(list).getByText('加分 +20')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Senior 版' })).toBeNull();
    expect(screen.queryByRole('region', { name: '分數' })).toBeNull();
  });

  it('(AC-T45-8) (TC-8) an answer that is not there says so with a retry and a way back; a bad id goes back to the list', async () => {
    let calls = 0;
    show(RECENT.first, {
      getEveningAnswer: (id) => {
        calls += 1;
        return Promise.resolve(calls === 1 ? err({ kind: 'not_found', entity: 'answer', message: 'gone' }) : ok(detailOf(id)));
      },
    });
    expect((await screen.findByRole('alert')).textContent).toBe('找不到這次練習。');
    expect(screen.getByRole('link', { name: '回練習紀錄' }).getAttribute('href')).toBe('/records/log');
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    expect(await screen.findByRole('region', { name: '逐字稿' })).toBeTruthy();
    cleanup();
    show('not-a-uuid', serve());
    expect(await screen.findByText('log list')).toBeTruthy();
  });
});
