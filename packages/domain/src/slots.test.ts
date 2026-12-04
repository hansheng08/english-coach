import { describe, expect, it } from 'vitest';
import { SlotStartSchema } from '@english-coach/contracts';
import { slotAt, slotWindow, taipeiMinuteOfDay } from './slots.ts';

const defaults = SlotStartSchema.parse({});
const custom = SlotStartSchema.parse({ morning: '06:00', noon: '11:15', evening: '22:30' });

describe('slotAt', () => {
  it.each([
    ['defaults', defaults, 750, 1260],
    ['custom', custom, 675, 1350],
  ] as const)('(AC-T62-9) (TC-16) %s: boundaries', (_name, start, noon, evening) => {
    expect(slotAt(0, start)).toBe('morning');
    expect(slotAt(noon - 1, start)).toBe('morning');
    expect(slotAt(noon, start)).toBe('noon');
    expect(slotAt(evening - 1, start)).toBe('noon');
    expect(slotAt(evening, start)).toBe('evening');
    expect(slotAt(1439, start)).toBe('evening');
  });
});

describe('slotWindow', () => {
  it('(AC-T62-9) (TC-16) windows touch and cover the whole day', () => {
    for (const start of [defaults, custom]) {
      const m = slotWindow('morning', start);
      const n = slotWindow('noon', start);
      const e = slotWindow('evening', start);
      expect(m.fromMinute).toBe(0);
      expect(m.toMinute).toBe(n.fromMinute);
      expect(n.toMinute).toBe(e.fromMinute);
      expect(e.toMinute).toBe(1440);
    }
    expect(slotWindow('noon', defaults)).toEqual({ fromMinute: 750, toMinute: 1260 });
  });
});

describe('taipeiMinuteOfDay', () => {
  it('(AC-T62-9) (TC-16) counts minutes in Asia/Taipei, not the system zone', () => {
    expect(taipeiMinuteOfDay(new Date('2026-11-22T16:00:00.000Z'))).toBe(0);
    expect(taipeiMinuteOfDay(new Date('2026-11-23T15:59:00.000Z'))).toBe(1439);
    expect(taipeiMinuteOfDay(new Date('2026-12-02T04:30:00.000Z'))).toBe(750);
  });

  it('(AC-T62-9) (TC-16) an invalid date gives 0', () => {
    expect(taipeiMinuteOfDay(new Date(NaN))).toBe(0);
  });
});
