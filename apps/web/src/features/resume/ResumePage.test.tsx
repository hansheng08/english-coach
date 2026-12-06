// @vitest-environment jsdom
import { QuestionIdSchema, StoragePathSchema, err, ok } from '@english-coach/contracts';
import type { AppError, ResumeUploadResponse, ResumeView } from '@english-coach/contracts';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiClient } from '../../api/test/fakes';
import type { ExtractDeps } from './extract';
import { ResumePage } from './ResumePage';
import { formatPiiRemoved, splitFileName } from './text';

const USER = '00000000-0000-4000-8000-0000000000aa';
const PATH = StoragePathSchema.parse(`${USER}/resume/abc.pdf`);

const questions = (['intro', 'behavioral', 'technical'] as const).flatMap((category, k) =>
  Array.from({ length: 3 }, (_, i) => ({
    id: QuestionIdSchema.parse(`00000000-0000-4000-8000-0000000036${String(k * 3 + i).padStart(2, '0')}`),
    category,
    text: `Question ${String(k * 3 + i)} about your work in detail please`,
    citedExperience: `Experience ${String(k * 3 + i)}`,
  })),
);

const view = (over: Partial<ResumeView> = {}): ResumeView => ({
  fileName: 'resume.pdf',
  piiRemoved: { phone: 2, email: 1, address: 0 },
  uploadedAt: '2026-11-20T04:00:00.000Z',
  questions,
  ...over,
});

const created: ResumeUploadResponse = { questions, meta: { llmModel: 'gemini-3.5-flash-lite', provider: 'gemini' } };

const deps = (text = 'Jane worked on lithography. Call 0912-345-678 or jane@example.com'): ExtractDeps => ({
  pdfPages: () => Promise.resolve([[{ str: text, hasEOL: false }]]),
  docxRawText: () => Promise.resolve(text),
});

function renderPage(over: Partial<ApiClient>, extractDeps: ExtractDeps = deps()) {
  render(
    <ApiProvider runtime={{ client: makeTestApiClient(over), preview: null }}>
      <MemoryRouter initialEntries={['/resume']}>
        <ResumePage extractDeps={extractDeps} />
      </MemoryRouter>
    </ApiProvider>,
  );
}

const input = () => screen.getByLabelText<HTMLInputElement>('選擇履歷檔案');
const pick = (file: File) => {
  fireEvent.change(input(), { target: { files: [file] } });
};
const pdf = (name = 'My Resume.pdf') => new File(['%PDF'], name, { type: 'application/pdf' });

describe('ResumePage', () => {
  it('(AC-T36-7) (TC-9) 還沒上傳：上傳區、說明與右欄文字照規格', async () => {
    renderPage({ getResume: () => Promise.resolve(ok(null)) });
    await screen.findByRole('heading', { name: '上傳英文履歷' });
    expect(screen.getByText(/PDF 或 DOCX。60 秒內產生至少 15 題面試題/u)).toBeTruthy();
    expect(screen.getByRole('button', { name: '選擇檔案' })).toBeTruthy();
    expect(screen.getByText('晚上從內建面試題庫出題。上傳履歷後，晚上只出履歷題。')).toBeTruthy();
    expect(input().getAttribute('accept')).toBe('.pdf,.docx');
  });

  it('(AC-T36-7) (AC-T36-9) (TC-9) (TC-11) 有履歷：題目依三類分組並顯示題數、引用經歷、檔名／日期／格式與移除計數', async () => {
    renderPage({ getResume: () => Promise.resolve(ok(view())) });
    const group = await screen.findByRole('region', { name: '技術題' });
    expect(within(group).getByText('（3 題）')).toBeTruthy();
    expect(screen.getByText('引用：Experience 8')).toBeTruthy();
    expect(screen.getByText('11/20 上傳・PDF')).toBeTruthy();
    expect(screen.getByText('已移除 2 支電話、1 個 Email')).toBeTruthy();
    expect(screen.getByText('resume').closest('[title]')?.getAttribute('title')).toBe('resume.pdf');
    expect(screen.queryByText(/被問過/u)).toBeNull();
  });

  it('(AC-T36-9) (TC-11) 計數全 0 → 「沒有找到電話、Email、地址」；只有一類不加頓號；只列 > 0 的類別', () => {
    expect(formatPiiRemoved({ phone: 0, email: 0, address: 0 })).toBe('沒有找到電話、Email、地址');
    expect(formatPiiRemoved({ phone: 0, email: 0, address: 3 })).toBe('已移除 3 個地址');
    expect(formatPiiRemoved({ phone: 2, email: 1, address: 0 })).toBe('已移除 2 支電話、1 個 Email');
    expect(splitFileName('a.b.docx')).toEqual({ base: 'a.b', ext: '.docx' });
  });

  it('(AC-T36-7) (AC-T36-10) (TC-9) (TC-12) 處理中：三步清單、「約 60 秒內」、beforeunload 提示；送出的只有去個資後的文字', async () => {
    let finish: (r: ReturnType<typeof ok<ResumeUploadResponse>>) => void = () => undefined;
    const createResume = vi.fn<ApiClient['createResume']>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    let stored: ResumeView | null = null;
    renderPage({
      getResume: () => Promise.resolve(ok(stored)),
      uploadResumeFile: () => Promise.resolve(ok(PATH)),
      createResume,
    });
    await screen.findByRole('heading', { name: '上傳英文履歷' });
    pick(pdf());

    await screen.findByText('約 60 秒內');
    expect(screen.getByText('請留在這一頁；完成後這裡會換成題目清單。')).toBeTruthy();
    expect(screen.getByText('在這台裝置讀出文字')).toBeTruthy();
    expect(screen.getByText('移除電話、Email、地址')).toBeTruthy();
    expect(screen.getByText('產生面試題')).toBeTruthy();
    await waitFor(() => {
      expect(createResume).toHaveBeenCalledTimes(1);
    });
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);

    const body = createResume.mock.calls[0]?.[0];
    expect(body?.storagePath).toBe(PATH);
    expect(body?.originalFilename).toBe('My Resume.pdf');
    expect(body?.piiRemoved).toEqual({ phone: 1, email: 1, address: 0 });
    expect(body?.redactedText).not.toContain('0912');
    expect(body?.redactedText).not.toContain('jane@example.com');
    expect(body?.redactedText).toContain('lithography');

    stored = view({ fileName: 'My Resume.pdf' });
    await act(async () => {
      finish(ok(created));
      await Promise.resolve();
    });
    await screen.findByRole('region', { name: '自我介紹' });
    const after = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it('(AC-T36-8) (TC-10) 不是 PDF／DOCX → 欄位訊息，不呼叫任何 API', async () => {
    const uploadResumeFile = vi.fn<ApiClient['uploadResumeFile']>();
    renderPage({ getResume: () => Promise.resolve(ok(null)), uploadResumeFile });
    await screen.findByRole('heading', { name: '上傳英文履歷' });
    pick(new File(['x'], 'photo.png', { type: 'image/png' }));
    expect((await screen.findByRole('alert')).textContent).toBe('只能上傳 PDF 或 DOCX');
    expect(uploadResumeFile).not.toHaveBeenCalled();
  });

  it('(AC-T36-8) (TC-10) 讀不出文字 → 欄位訊息，不上傳', async () => {
    const uploadResumeFile = vi.fn<ApiClient['uploadResumeFile']>();
    renderPage({ getResume: () => Promise.resolve(ok(null)), uploadResumeFile }, deps('   '));
    await screen.findByRole('heading', { name: '上傳英文履歷' });
    pick(pdf());
    expect((await screen.findByRole('alert')).textContent).toBe('這個檔案讀不出文字，換一個檔案再試');
    expect(uploadResumeFile).not.toHaveBeenCalled();
  });

  it.each<readonly [string, AppError]>([
    ['storage_failed', { kind: 'storage_failed', op: 'upload', message: 'x' }],
    ['timeout', { kind: 'timeout', provider: 'gemini', capability: 'llm', message: 'x' }],
  ])('(AC-T36-8) (TC-10) %s → 錯誤卡、舊履歷與舊題目還在、可重新上傳', async (kind, error) => {
    const removeResumeFile = vi.fn<ApiClient['removeResumeFile']>(() => Promise.resolve(ok(null)));
    renderPage({
      getResume: () => Promise.resolve(ok(view())),
      uploadResumeFile: () => Promise.resolve(kind === 'storage_failed' ? err(error) : ok(PATH)),
      createResume: () => Promise.resolve(err(error)),
      removeResumeFile,
    });
    await screen.findByRole('region', { name: '自我介紹' });
    pick(pdf());
    const card = await screen.findByRole('alert');
    expect(card.textContent).toContain('舊的履歷與題目沒有變。');
    expect(within(card).getByRole('button', { name: '重新上傳' })).toBeTruthy();
    expect(screen.getByRole('region', { name: '技術題' })).toBeTruthy();
    if (kind === 'timeout') await waitFor(() => { expect(removeResumeFile).toHaveBeenCalledWith(PATH); });
    else expect(removeResumeFile).not.toHaveBeenCalled();
  });

  it('(AC-T36-7) (AC-T36-12) (TC-9) (TC-14) 刪除確認：焦點移入、Esc 關閉並把焦點還給「刪除履歷」；刪除完成顯示綠色狀態列', async () => {
    const deleteResume = vi.fn<ApiClient['deleteResume']>(() => Promise.resolve(ok(null)));
    renderPage({ getResume: () => Promise.resolve(ok(view())), deleteResume });
    const open = await screen.findByRole('button', { name: '刪除履歷' });
    fireEvent.click(open);
    const dialog = screen.getByRole('dialog', { name: '刪除履歷？' });
    expect(dialog.textContent).toContain('會從雲端刪除履歷原檔和解析出的文字。之後產生的題目不再引用這份履歷。');
    expect(dialog.textContent).toContain('已經練過的紀錄會保留。沒有履歷時，晚上改從內建題庫出題。');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: '取消' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(open);

    fireEvent.click(open);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '刪除履歷' }));
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('履歷已刪除');
    expect(status.textContent).toContain('原檔和解析文字都已從雲端刪除。');
    expect(screen.getByRole('heading', { name: '上傳英文履歷' })).toBeTruthy();
    expect(deleteResume).toHaveBeenCalledTimes(1);
  });

  it('(AC-T36-8) (TC-10) 刪除中按鈕「刪除中…」且 disabled；失敗時 sheet 內「沒有刪除成功，再試一次。」並可再試', async () => {
    let fail: (r: ReturnType<typeof err<AppError>>) => void = () => undefined;
    let calls = 0;
    renderPage({
      getResume: () => Promise.resolve(ok(view())),
      deleteResume: () => {
        calls += 1;
        return calls === 1
          ? new Promise((resolve) => {
              fail = resolve;
            })
          : Promise.resolve(ok(null));
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: '刪除履歷' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '刪除履歷' }));
    const busy = within(screen.getByRole('dialog')).getByRole('button', { name: '刪除中…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      fail(err({ kind: 'db_failed', message: 'x' }));
      await Promise.resolve();
    });
    expect((await screen.findByRole('alert')).textContent).toBe('沒有刪除成功，再試一次。');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '刪除履歷' }));
    await screen.findByRole('status');
  });

  it('(AC-T36-13) features/resume 與 features/settings 的正式程式沒有直接 fetch、沒有 supabase-js、沒有模組載入時建好的 client', () => {
    const sources = import.meta.glob(['./*.ts', './*.tsx', '../settings/*.ts', '../settings/*.tsx', '!./**/*.test.*', '!../settings/*.test.*', '!../settings/*.qa.test.*', '!./*.qa.test.*'], {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    for (const [file, source] of Object.entries(sources)) {
      expect(source, file).not.toMatch(/\bfetch\s*\(/u);
      expect(source, file).not.toContain('@supabase/');
      expect(source, file).not.toMatch(/^const \w+ = createClient/mu);
    }
  });
});
