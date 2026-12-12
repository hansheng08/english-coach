import { SlotStartSchema, type SlotStart } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { defaultSlotForm, HOUR_OPTIONS, MINUTE_OPTIONS, serverSlotErrors, slotFormIssues, withHour, withMinute } from './slot-form';

const value = (v: Partial<SlotStart>): SlotStart => ({ ...SlotStartSchema.parse({}), ...v });

describe('slot-form', () => {
  it('(AC-T47-3) (TC-6) the options are hours 00-23 and minutes 00-55 in steps of 5', () => {
    expect(HOUR_OPTIONS).toHaveLength(24);
    expect(MINUTE_OPTIONS).toEqual(['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55']);
  });

  it('(AC-T47-4) (TC-7) 11:45 / 12:00 / 23:30 marks noon and evening with the settings.md sentences', () => {
    const issues = slotFormIssues(value({ morning: '11:45', noon: '12:00', evening: '23:30' }));
    expect(issues).toEqual([
      { slot: 'noon', message: '中午至少要比早上晚 30 分。早上是 11:45，中午最早 12:15。' },
      { slot: 'evening', message: '晚上最晚 23:25。' },
    ]);
  });

  it('(AC-T47-4) (TC-7) evening too close to noon names the earliest allowed time; evening after 23:25 says 晚上最晚 23:25。', () => {
    expect(slotFormIssues(value({ noon: '12:30', evening: '12:40' }))).toEqual([
      { slot: 'evening', message: '晚上至少要比中午晚 20 分。中午是 12:30，晚上最早 12:50。' },
    ]);
    expect(slotFormIssues(value({ evening: '23:30' }))).toEqual([{ slot: 'evening', message: '晚上最晚 23:25。' }]);
    expect(slotFormIssues(defaultSlotForm())).toEqual([]);
  });

  it('(AC-T47-5) (TC-9) a server issue on slot_start.evening marks the evening slot', () => {
    expect(Object.keys(serverSlotErrors([{ path: 'slot_start.evening', message: 'x' }], defaultSlotForm()))).toEqual(['evening']);
  });

  it('(AC-T47-5) (TC-8) hour and minute selects rebuild the HH:MM string', () => {
    expect(withMinute(withHour(defaultSlotForm(), 'noon', '13'), 'noon', '05').noon).toBe('13:05');
  });
});
