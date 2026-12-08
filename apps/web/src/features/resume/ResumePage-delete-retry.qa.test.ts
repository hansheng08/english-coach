// @vitest-environment jsdom
// QA lock for D-1 on the screen: after a failed delete the retry finishes (AC-T36-8, AC-12).
import { QuestionIdSchema, err, ok } from '@english-coach/contracts';
import type { ResumeView } from '@english-coach/contracts';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import { makeTestApiClient } from '../../api/test/fakes';
import { ResumePage } from './ResumePage';

const view: ResumeView = {
  fileName: 'resume.pdf',
  piiRemoved: { phone: 2, email: 1, address: 0 },
  uploadedAt: '2026-11-20T04:00:00.000Z',
  questions: (['intro', 'behavioral', 'technical'] as const).flatMap((category, k) =>
    Array.from({ length: 3 }, (_, i) => ({
      id: QuestionIdSchema.parse(`00000000-0000-4000-8000-0000000037${String(k * 3 + i).padStart(2, '0')}`),
      category,
      text: `Question ${String(k * 3 + i)} about your work in detail please`,
      citedExperience: `Experience ${String(k * 3 + i)}`,
    })),
  ),
};

describe('QA-T36-R2 the delete sheet after step 3 failed（AC-T36-8, AC-12）', () => {
  it('(QA-T36-R2) 502 storage_failed, then the retry succeeds: the sheet closes and「履歷已刪除」shows', async () => {
    let calls = 0;
    const client = makeTestApiClient({
      getResume: () => Promise.resolve(ok(view)),
      deleteResume: () => {
        calls += 1;
        return Promise.resolve(calls === 1 ? err({ kind: 'storage_failed', op: 'delete', message: 'x' }) : ok(null));
      },
    });
    render(
      createElement(ApiProvider, {
        runtime: { client, preview: null },
        children: createElement(MemoryRouter, { initialEntries: ['/resume'] }, createElement(ResumePage)),
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: '刪除履歷' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '刪除履歷' }));
    expect((await within(screen.getByRole('dialog')).findByRole('alert')).textContent).toBe('沒有刪除成功，再試一次。');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '刪除履歷' }));
    await screen.findByRole('status');
    expect(calls).toBe(2);
    expect(screen.queryByRole('dialog')).toBeNull();
    // what the AC/ARCH expect after a retry: the deletion completes and the green status shows
    expect(screen.queryByRole('status')).not.toBeNull();
  });
});
