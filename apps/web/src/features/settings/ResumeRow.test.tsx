// @vitest-environment jsdom
import { QuestionIdSchema, ok } from '@english-coach/contracts';
import type { ResumeView } from '@english-coach/contracts';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiClient } from '../../api/test/fakes';
import { ResumeRow } from './ResumeRow';

const view = (fileName: string): ResumeView => ({
  fileName,
  piiRemoved: { phone: 2, email: 1, address: 0 },
  uploadedAt: '2026-11-20T04:00:00.000Z',
  questions: Array.from({ length: 16 }, (_, i) => ({
    id: QuestionIdSchema.parse(`00000000-0000-4000-8000-0000000036${String(i).padStart(2, '0')}`),
    category: 'intro' as const,
    text: `Question ${String(i)} about your work in detail please`,
    citedExperience: 'x',
  })),
});

function renderRow(over: Partial<ApiClient>) {
  render(
    <ApiProvider runtime={{ client: makeTestApiClient(over), preview: null }}>
      <MemoryRouter>
        <ResumeRow />
      </MemoryRouter>
    </ApiProvider>,
  );
}

describe('ResumeRow (settings)', () => {
  it('(AC-T36-9) (TC-11) 有履歷：副標是「檔名・題數 題」，完整檔名在 title，連結名稱不變', async () => {
    renderRow({ getResume: () => Promise.resolve(ok(view('Hansheng_Resume_2026.pdf'))) });
    expect(await screen.findByText('・16 題')).toBeTruthy();
    expect(screen.getByText('Hansheng_Resume_2026').closest('[title]')?.getAttribute('title')).toBe('Hansheng_Resume_2026.pdf');
    expect(screen.getByRole('link', { name: '履歷與面試題' }).getAttribute('href')).toBe('/resume');
  });

  it('(AC-T36-9) (TC-11) 還沒上傳：只寫「還沒上傳」，不放檔名與題數', async () => {
    renderRow({ getResume: () => Promise.resolve(ok(null)) });
    expect(await screen.findByText('還沒上傳')).toBeTruthy();
    expect(screen.queryByText(/・\d+ 題/u)).toBeNull();
  });
});
