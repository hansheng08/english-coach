// @vitest-environment jsdom
import { AnswerIdSchema, err, ok } from '@english-coach/contracts';
import type { AppError, Result } from '@english-coach/contracts';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import type { ApiClient, EveningFirstAnswer } from '../../api/client';
import type { PendingRecording, PendingRecordingStore } from '../../storage/pending-recordings';
import { eveningErrorViewOfBody } from './EveningMessages';
import { cardActions, infoFromError, infoFromRow, redoAnswer, remainingSec } from './EveningRetry';
import type { RetryInfo } from './EveningRetry';
import { EveningRetryCard, EveningRetryUsage } from './EveningRetryCard';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const ANSWER_ID = AnswerIdSchema.parse('00000000-0000-4000-8000-000000000e01');
const UPLOAD_ID = '00000000-0000-4000-8000-0000000000aa';
const T0 = new Date('2026-11-29T13:30:00Z');

const groq = (kind: 'quota_exhausted' | 'rate_limited', retryAfterSec: number | null): AppError => ({
  kind,
  provider: 'groq',
  capability: 'stt',
  message: 'x',
  retryAfterSec,
});

function infoOf(error: AppError, over: Partial<RetryInfo> = {}, nowMs = 0): RetryInfo {
  return { ...infoFromError(error, { step: 'stt', answerId: ANSWER_ID, uploadId: UPLOAD_ID }, nowMs), ...over };
}

function renderCard(info: RetryInfo | null, onRetry: () => void = () => undefined, retrying = false) {
  const view = eveningErrorViewOfBody(info?.error ?? { kind: 'internal', message: 'x', retryable: true });
  return render(
    <MemoryRouter>
      <EveningRetryCard view={view} info={info} durationMs={65_000} retrying={retrying} onRetry={onRetry} />
      {info === null ? null : <EveningRetryUsage info={info} />}
    </MemoryRouter>,
  );
}

describe('EveningRetryCard: what the card shows (errors.md §1～§3)', () => {
  it('(AC-T43-7) (TC-8) Groq quota without retryAfterSec: title, reason, kept line, 稍後重送 to /, settings as the secondary; no codes or English', () => {
    renderCard(infoOf(groq('quota_exhausted', null)));
    expect(screen.getByRole('heading', { name: '這次還沒轉成逐字稿' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Groq的免費額度用完了（語音轉文字），明天再試。不會自動改用其他或付費供應商。');
    expect(screen.getByText('錄音已保存在這台裝置（1:05）')).toBeTruthy();
    expect(screen.getByRole('link', { name: '稍後重送' }).getAttribute('href')).toBe('/');
    expect(screen.getByRole('link', { name: '到設定改用其他供應商' }).getAttribute('href')).toBe('/settings#providers');
    expect(document.body.textContent).not.toMatch(/quota_exhausted|429|HTTP|mock:|retryAfterSec/u);
  });

  it('(AC-T43-8) (TC-9) the right column shows the provider, the retry time from retryTimeText and the fixed no-fallback sentence', () => {
    renderCard(infoOf(groq('quota_exhausted', null)));
    expect(screen.getByRole('heading', { name: '這次使用' })).toBeTruthy();
    expect(screen.getByText('Groq')).toBeTruthy();
    expect(screen.getByText('明天再試')).toBeTruthy();
    expect(screen.getByText('不會自動改用其他供應商，也不會改用付費方案。')).toBeTruthy();
  });

  it('(AC-T43-8) (TC-9) with retryAfterSec the card reads 約 N 分鐘後可重送 (seconds under a minute)', () => {
    renderCard(infoOf(groq('quota_exhausted', 600)));
    expect(screen.getByRole('alert').textContent).toContain('約 10 分鐘後可重送');
    expect(screen.getByText('約 10 分鐘後')).toBeTruthy();
  });

  it('(AC-T43-10) (TC-11) auth / not_configured / region_blocked only offer the settings link; paid_not_allowed goes to #paid and 回今天', () => {
    const view = (kind: 'auth' | 'not_configured') => eveningErrorViewOfBody({ kind, provider: 'groq', capability: 'stt', message: 'x', retryable: false });
    for (const kind of ['auth', 'not_configured'] as const) {
      const actions = cardActions(infoOf({ kind, provider: 'groq', capability: 'stt', message: 'x' }), view(kind), 0);
      expect(actions.primary).toEqual({ kind: 'link', label: '到設定改用其他供應商', to: '/settings#providers' });
      expect(actions.secondary).toBeUndefined();
    }
    const paid = infoOf({ kind: 'paid_not_allowed', provider: 'gemini-paid', capability: 'llm', message: 'x', reason: 'no_consent' });
    const paidView = eveningErrorViewOfBody(paid.error);
    const actions = cardActions(paid, paidView, 0);
    expect(actions.primary).toEqual({ kind: 'link', label: '到設定', to: '/settings#paid' });
    expect(actions.secondary).toEqual({ label: '回今天', to: '/' });
  });
});

describe('EveningRetryCard: the retry button (AC-25)', () => {
  it('(AC-T43-9) (TC-10) rate_limited: the button is disabled with the remaining seconds, counts down, and turns into 重送 when the time is up', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const onRetry = vi.fn();
    renderCard(infoOf(groq('rate_limited', 5), {}, T0.getTime()), onRetry);
    const waiting = screen.getByRole('button', { name: '重送（5 秒）' });
    expect(waiting.hasAttribute('disabled')).toBe(true);
    fireEvent.click(waiting);
    expect(onRetry).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('button', { name: '重送（3 秒）' }).hasAttribute('disabled')).toBe(true);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    const ready = screen.getByRole('button', { name: '重送' });
    expect(ready.hasAttribute('disabled')).toBe(false);
    fireEvent.click(ready);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('(AC-T43-9) (TC-10) while retrying the button is busy and disabled', () => {
    renderCard(infoOf(groq('rate_limited', null)), () => undefined, true);
    const busy = screen.getByRole('button', { name: '重送中…' });
    expect(busy.hasAttribute('disabled')).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
  });

  it('(AC-T43-10) (TC-11) quota: a fresh failure shows 稍後重送; coming back (restored) shows the 重送 button', () => {
    const fresh = infoOf(groq('quota_exhausted', null));
    const view = eveningErrorViewOfBody(fresh.error);
    expect(cardActions(fresh, view, 0).primary.kind).toBe('link');
    expect(cardActions({ ...fresh, restored: true }, view, 0).primary).toEqual({ kind: 'retry', label: '重送', waitSec: 0 });
  });

  it('(AC-T43-12) (TC-13) the reason is role=alert and the countdown seconds are in the button name', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    renderCard(infoOf(groq('rate_limited', 30), {}, T0.getTime()));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: /重送（\d+ 秒）/u })).toBeTruthy();
  });

  it('(AC-T43-7) (TC-8) nothing to resend (no recording and no server row): the buttons stay as the plain links', () => {
    const none = infoOf(groq('rate_limited', null), { answerId: null, uploadId: null });
    expect(cardActions(none, eveningErrorViewOfBody(none.error), 0).primary.kind).toBe('link');
  });

  it('(AC-T43-9) (TC-10) remainingSec rounds up and never goes below zero', () => {
    expect(remainingSec(null, 0)).toBe(0);
    expect(remainingSec(5_000, 0)).toBe(5);
    expect(remainingSec(5_001, 0)).toBe(6);
    expect(remainingSec(5_000, 9_000)).toBe(0);
  });
});

describe('infoFromRow: the failed row the server left behind', () => {
  const row = (failure: Record<string, unknown> | null): EveningFirstAnswer => ({ id: ANSWER_ID, status: 'failed', failure });

  it('(AC-T43-10) (TC-11) reads step, error and the due time (failed_at + retryAfterSec); the card was seen before, so it is restored', () => {
    const failedAt = '2026-11-29T13:30:00.000Z';
    const info = infoFromRow(
      row({ step: 'stt', failed_at: failedAt, error: { kind: 'rate_limited', provider: 'groq', capability: 'stt', message: 'x', retryable: true, retryAfterSec: 30 } }),
      UPLOAD_ID,
    );
    expect(info?.step).toBe('stt');
    expect(info?.answerId).toBe(ANSWER_ID);
    expect(info?.uploadId).toBe(UPLOAD_ID);
    expect(info?.dueAtMs).toBe(Date.parse(failedAt) + 30_000);
    expect(info?.restored).toBe(true);
  });

  it('(AC-T43-10) (TC-11) a step that is not this page (chunks), a missing step or a row that is not failed gives null; an unreadable error becomes internal', () => {
    expect(infoFromRow(row({ step: 'chunks' }), null)).toBeNull();
    expect(infoFromRow(row(null), null)).toBeNull();
    expect(infoFromRow({ id: ANSWER_ID, status: 'diagnosed', failure: null }, null)).toBeNull();
    expect(infoFromRow(row({ step: 'diagnose', error: 'nope' }), null)?.error.kind).toBe('internal');
  });
});

function memory(rec: PendingRecording | null) {
  const rows = new Map<string, PendingRecording>(rec === null ? [] : [[rec.id, rec]]);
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

const RECORDING: PendingRecording = {
  id: UPLOAD_ID,
  kind: 'evening',
  mime: 'audio/webm',
  durationMs: 65_000,
  createdAt: '2026-11-29T13:30:00.000Z',
  audio: new Uint8Array([1, 2, 3]).buffer,
  meta: {},
};

describe('redoAnswer: resend a failed row (§4.16.3, §6 第 3 點)', () => {
  const sttResult = { step: 'stt' as const, result: { answerId: ANSWER_ID, transcript: 'I fixed it.' } };
  function clientOf(retry: ApiClient['retryAnswer'], upload: ApiClient['uploadEveningAudio'] = () => Promise.resolve(ok(null))) {
    const calls: string[] = [];
    const client: Pick<ApiClient, 'retryAnswer' | 'uploadEveningAudio'> = {
      retryAnswer: (id) => {
        calls.push('retry');
        return retry(id);
      },
      uploadEveningAudio: (id, audio) => {
        calls.push(`upload:${id}`);
        return upload(id, audio);
      },
    };
    return { client, calls };
  }

  it('(AC-T43-9) (TC-10) stt success: calls /retry once and only then removes the recording from IndexedDB', async () => {
    const { store, rows } = memory(RECORDING);
    const { client, calls } = clientOf(() => Promise.resolve(ok(sttResult)));
    const info = { ...infoOf(groq('quota_exhausted', null)), answerId: ANSWER_ID };
    const r = await redoAnswer({ client, store }, info);
    expect(r.ok && r.value.step).toBe('stt');
    expect(calls).toEqual(['retry']);
    expect(rows.size).toBe(0);
  });

  it('(AC-T43-9) (TC-10) stt failure: the recording stays in IndexedDB and the error is returned', async () => {
    const { store, rows } = memory(RECORDING);
    const { client } = clientOf(() => Promise.resolve(err(groq('rate_limited', 9))));
    const r = await redoAnswer({ client, store }, { ...infoOf(groq('rate_limited', 9)), answerId: ANSWER_ID });
    expect(!r.ok && r.error.kind).toBe('rate_limited');
    expect(rows.size).toBe(1);
  });

  it('(AC-T43-9) (TC-10) upload step: re-uploads the kept recording to the same upload id first, then calls /retry', async () => {
    const { store, rows } = memory(RECORDING);
    const { client, calls } = clientOf(() => Promise.resolve(ok(sttResult)));
    const info = { ...infoOf({ kind: 'storage_failed', op: 'upload', message: 'x' }, { step: 'upload' }), answerId: ANSWER_ID };
    const r = await redoAnswer({ client, store }, info);
    expect(r.ok).toBe(true);
    expect(calls).toEqual([`upload:${UPLOAD_ID}`, 'retry']);
    expect(rows.size).toBe(0);
  });

  it('(AC-T43-9) (TC-10) upload step: if the re-upload fails /retry is not called and the recording stays', async () => {
    const { store, rows } = memory(RECORDING);
    const failure: Result<null, AppError> = err({ kind: 'storage_failed', op: 'upload', message: 'x' });
    const { client, calls } = clientOf(() => Promise.resolve(ok(sttResult)), () => Promise.resolve(failure));
    const info = { ...infoOf({ kind: 'storage_failed', op: 'upload', message: 'x' }, { step: 'upload' }), answerId: ANSWER_ID };
    const r = await redoAnswer({ client, store }, info);
    expect(!r.ok && r.error.kind).toBe('storage_failed');
    expect(calls).toEqual([`upload:${UPLOAD_ID}`]);
    expect(rows.size).toBe(1);
  });

  it('(AC-T43-9) (TC-10) diagnose step (no recording on this page): only /retry is called and nothing is removed', async () => {
    const { client, calls } = clientOf(() => Promise.resolve(ok(sttResult)));
    const info = { ...infoOf(groq('quota_exhausted', null), { step: 'diagnose', uploadId: null }), answerId: ANSWER_ID };
    const r = await redoAnswer({ client, store: null }, info);
    expect(r.ok).toBe(true);
    expect(calls).toEqual(['retry']);
  });
});
