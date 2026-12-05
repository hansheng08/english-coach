// QA 探針（T-062）：時段邊界與台北分鐘數（ARCHITECTURE §4.15.3）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { slotAt, slotWindow, taipeiMinuteOfDay } from './index.ts';

const CUSTOM = { morning: '05:00', noon: '11:15', evening: '18:45' };
const LATE = { morning: '07:30', noon: '12:30', evening: '23:55' };

afterEach(() => {
  vi.useRealTimers();
});

describe('T-062 QA: slots (AC-T62-9)', () => {
  it('(QA-T62-19) (AC-T62-9) custom starts: one minute either side of each boundary, and the morning start does not move the morning window', () => {
    expect(slotAt(0, CUSTOM)).toBe('morning');
    expect(slotAt(299, CUSTOM)).toBe('morning');
    expect(slotAt(674, CUSTOM)).toBe('morning');
    expect(slotAt(675, CUSTOM)).toBe('noon');
    expect(slotAt(1124, CUSTOM)).toBe('noon');
    expect(slotAt(1125, CUSTOM)).toBe('evening');
    expect(slotAt(1439, CUSTOM)).toBe('evening');
    expect(slotAt(1434, LATE)).toBe('noon');
    expect(slotAt(1435, LATE)).toBe('evening');
  });

  it('(QA-T62-20) (AC-T62-9) the three windows tile [0, 1440) exactly and agree with slotAt at every minute', () => {
    for (const start of [CUSTOM, LATE, { morning: '07:30', noon: '12:30', evening: '21:00' }]) {
      const m = slotWindow('morning', start);
      const n = slotWindow('noon', start);
      const e = slotWindow('evening', start);
      expect(m.fromMinute).toBe(0);
      expect(m.toMinute).toBe(n.fromMinute);
      expect(n.toMinute).toBe(e.fromMinute);
      expect(e.toMinute).toBe(1440);
      for (let minute = 0; minute < 1440; minute += 1) {
        const slot = slotAt(minute, start);
        const w = slotWindow(slot, start);
        expect(minute >= w.fromMinute && minute < w.toMinute).toBe(true);
      }
    }
  });

  it('(QA-T62-21) (AC-T62-9) taipeiMinuteOfDay is UTC+8 (no DST), handles pre-1970 instants and never reads the clock', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2030-06-15T09:17:00Z'));
    expect(taipeiMinuteOfDay(new Date('2026-12-03T15:59:59.999Z'))).toBe(1439);
    expect(taipeiMinuteOfDay(new Date('2026-12-03T16:00:00Z'))).toBe(0);
    expect(taipeiMinuteOfDay(new Date('2026-07-01T04:30:00Z'))).toBe(750);
    expect(taipeiMinuteOfDay(new Date('2026-12-03T04:30:00-05:00'))).toBe(17 * 60 + 30);
    expect(taipeiMinuteOfDay(new Date('1969-12-31T15:59:00Z'))).toBe(1439);
    expect(taipeiMinuteOfDay(new Date('1969-12-31T16:01:00Z'))).toBe(1);
  });
});
