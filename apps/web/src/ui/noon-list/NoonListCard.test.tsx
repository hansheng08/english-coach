// @vitest-environment jsdom
import { err, ok, SettingsResponseSchema } from '@english-coach/contracts';
import type { NoonFallbackReasonParsed, SettingsResponse } from '@english-coach/contracts';
import { SlotStartSchema } from '@english-coach/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../test/setup';
import { ApiProvider } from '../../api';
import type { ApiClient } from '../../api';
import { makeTestApiRuntime } from '../../api/test/fakes';
import { planFailureMessage } from '../error-messages';
import { NoonListCard, NoonListStatus } from './NoonListCard';
import { SimplifiedNote } from './SimplifiedNote';
import { noonFallbackSentence, slotEyebrow } from './sentences';
import { failure } from './test/helpers';

afterEach(() => {
  vi.useRealTimers();
});

describe('NoonListCard', () => {
  it('(AC-T62-5) (TC-10) failed: eyebrow, title, a role=alert reason from planFailureMessage, and one retry button', () => {
    const onRetry = vi.fn();
    const f = failure();
    render(<NoonListCard state={{ kind: 'failed', failure: f }} eyebrow="中午 · 12:30" onRetry={onRetry} />);
    expect(screen.getByText('中午 · 12:30')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '中午的字卡沒備好' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(planFailureMessage(f));
    const button = screen.getByRole('button', { name: '重試' });
    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('(AC-T62-5) (TC-10) waiting: title, status line, and no button at all', () => {
    render(<NoonListCard state={{ kind: 'waiting' }} eyebrow={null} onRetry={() => undefined} />);
    expect(screen.getByRole('heading', { name: '中午的字卡還在準備' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('會自動再檢查（每 3 秒一次，最多等 3 分鐘）；還沒好就顯示原因和『重試』。');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('(AC-T62-5) (TC-10) retrying: its own status line and a single disabled, busy "重試中…" button', () => {
    render(<NoonListCard state={{ kind: 'retrying' }} eyebrow={null} onRetry={() => undefined} />);
    expect(screen.getByRole('heading', { name: '中午的字卡還在準備' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('正在重算中午的字卡名單，好了會自動開始。最多等 170 秒；逾時會再顯示原因和『重試』。');
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    const [button] = buttons;
    expect(button?.textContent).toBe('重試中…');
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button?.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
  });
});

const reasons: readonly [Exclude<NoonFallbackReasonParsed, null>, string][] = [
  ['settings_read_failed', '今天題目是簡化版：讀不到你的設定。'],
  ['usage_read_failed', '今天題目是簡化版：無法確認本月用量。'],
  ['no_consent', '今天題目是簡化版：還沒同意使用付費供應商。'],
  ['monthly_cap_reached', '今天題目是簡化版：本月付費上限已用完。'],
  ['resolve_failed', '今天題目是簡化版：沒有可用的語言模型。'],
  ['llm_batch_failed', '今天題目是簡化版：語言模型沒有回應。'],
  ['unknown', '今天題目是簡化版：改用基本題型。'],
];

describe('noonFallbackSentence and SimplifiedNote', () => {
  it.each(reasons)('(AC-T62-7) (TC-13) %s has its own sentence and never says "改用免費"', (reason, sentence) => {
    expect(noonFallbackSentence(reason)).toBe(sentence);
    expect(sentence).not.toContain('改用免費');
  });

  it('(AC-T62-7) (TC-13) null and undefined give null; SimplifiedNote renders nothing then, and a role=status sentence otherwise', () => {
    expect(noonFallbackSentence(null)).toBeNull();
    expect(noonFallbackSentence(undefined)).toBeNull();
    const none = render(<SimplifiedNote reason={null} />);
    expect(none.container.childNodes).toHaveLength(0);
    none.unmount();
    render(<SimplifiedNote reason="llm_batch_failed" />);
    expect(screen.getByRole('status').textContent).toBe('今天題目是簡化版：語言模型沒有回應。');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});

describe('slotEyebrow and NoonListStatus', () => {
  const custom = SlotStartSchema.parse({ morning: '06:30', noon: '11:45', evening: '22:00' });

  it('(AC-T62-10) (TC-17) defaults and custom start times drive the eyebrow text', () => {
    const defaults = SlotStartSchema.parse({});
    expect(slotEyebrow('morning', defaults)).toBe('早上 · 07:30');
    expect(slotEyebrow('noon', defaults)).toBe('中午 · 12:30');
    expect(slotEyebrow('evening', defaults)).toBe('今晚 · 21:00');
    expect(slotEyebrow('noon', custom)).toBe('中午 · 11:45');
  });

  const renderStatus = (getSettings: ApiClient['getSettings']) => {
    const runtime = makeTestApiRuntime({ client: { getSettings } });
    render(
      <ApiProvider runtime={runtime}>
        <NoonListStatus state={{ kind: 'waiting' }} onRetry={() => undefined} />
      </ApiProvider>,
    );
  };
  const settings = (slotStart: SettingsResponse['slotStart']): SettingsResponse =>
    SettingsResponseSchema.parse({ settings: {}, slotStart, paidUsageThisMonthNtd: 0 });

  it('(AC-T62-10) (TC-17) the eyebrow follows the saved start time of the current slot (Taipei 12:00 is noon)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T04:00:00.000Z')); // 12:00 台北
    renderStatus(() => Promise.resolve(ok(settings(custom))));
    await screen.findByText('中午 · 11:45');
  });

  it('(AC-T62-10) (TC-17) a settings failure falls back to the defaults with no error on screen', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T05:00:00.000Z')); // 13:00 台北
    renderStatus(() => Promise.resolve(err({ kind: 'internal', message: 'x' })));
    await screen.findByText('中午 · 12:30');
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});
