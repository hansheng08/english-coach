// @vitest-environment jsdom
// QA adversarial probes for T-036 ResumePage (resume.md §1/§3, T-036 前端 upload flow).
import { err, ok } from '@english-coach/contracts';
import type { ApiClient } from '../../api';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import { makeTestApiClient } from '../../api/test/fakes';
import type { ExtractDeps } from './extract';
import { ResumePage } from './ResumePage';

const deps: ExtractDeps = {
  pdfPages: () => Promise.resolve([[{ str: 'Jane worked on lithography software', hasEOL: false }]]),
  docxRawText: () => Promise.resolve('Jane worked on lithography software'),
};

function renderPage(over: Partial<ApiClient>) {
  render(
    createElement(ApiProvider, {
      runtime: { client: makeTestApiClient(over), preview: null },
      children: createElement(MemoryRouter, { initialEntries: ['/resume'] }, createElement(ResumePage, { extractDeps: deps })),
    }),
  );
}
const pick = (file: File) => {
  fireEvent.change(screen.getByLabelText<HTMLInputElement>('選擇履歷檔案'), { target: { files: [file] } });
};

describe('QA T-036 ResumePage', () => {
  it('(QA-T36-17) a .DOCX file is uploaded as docx (T-036: <user_id>/resume/<uuid>.<副檔名>)', async () => {
    const uploadResumeFile = vi.fn<ApiClient['uploadResumeFile']>(() => Promise.resolve(err({ kind: 'storage_failed', op: 'upload', message: 'x' })));
    renderPage({ getResume: () => Promise.resolve(ok(null)), uploadResumeFile });
    await screen.findByRole('button', { name: '選擇檔案' });
    pick(new File(['PK'], 'Resume.DOCX', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    await waitFor(() => {
      expect(uploadResumeFile).toHaveBeenCalledTimes(1);
    });
    expect(uploadResumeFile.mock.calls[0]?.[1]).toBe('docx');
  });

  it('(QA-T36-18) while processing, the file name shown is the cleaned basename (resume.md §1 處理中, §3)', async () => {
    renderPage({ getResume: () => Promise.resolve(ok(null)), uploadResumeFile: () => new Promise(() => undefined) });
    await screen.findByRole('button', { name: '選擇檔案' });
    pick(new File(['%PDF'], 'C:\\Users\\jane\\My\u0007Resume.pdf', { type: 'application/pdf' }));
    const panel = await screen.findByRole('region', { name: '處理中' });
    expect(panel.textContent).toContain('MyResume.pdf');
    expect(panel.textContent).not.toContain('Users');
  });
});
