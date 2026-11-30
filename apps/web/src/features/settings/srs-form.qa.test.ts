import { describe, expect, it } from 'vitest';
import { defaultSrsForm, parseSrsForm, serverSrsErrors, SRS_FIELDS, SRS_LABELS, srsToForm, type SrsForm } from './srs-form';

// QA probes for T-020 AC-T20-8 (TC-12, TC-13): the five interval fields, their messages and the mapping of server issues.
const form = (a: string, b: string, c: string, after: string, forgot: string): SrsForm => ({ step0: a, step1: b, step2: c, after, forgot });
const errorsOf = (f: SrsForm) => {
  const r = parseSrsForm(f);
  return r.ok ? null : r.errors;
};

describe('QA T-020 srs form', () => {
  it('(AC-T20-8) (TC-12) the five fields come in screen order and 還原預設 is 3/7/14/14/1 taken from the schema', () => {
    expect(SRS_FIELDS).toEqual(['step0', 'step1', 'step2', 'after', 'forgot']);
    expect(defaultSrsForm()).toEqual(form('3', '7', '14', '14', '1'));
    expect(SRS_LABELS).toEqual({ step0: '第 1 階', step1: '第 2 階', step2: '第 3 階', after: '第 3 階之後', forgot: '忘記後' });
  });

  it('(AC-T20-8) (TC-12) a valid form parses to the whole srs value, surrounding spaces allowed; srsToForm is its inverse', () => {
    const r = parseSrsForm(form(' 2 ', '5', '9', '10', '1'));
    expect(r).toEqual({ ok: true, value: { step_days: [2, 5, 9], after_last_days: 10, forgot_days: 1 } });
    expect(srsToForm({ step_days: [2, 5, 9], after_last_days: 10, forgot_days: 1 })).toEqual(form('2', '5', '9', '10', '1'));
  });

  it('(AC-T20-8) (TC-12) an out-of-order second step says it must be longer than the first, with the first step\'s number', () => {
    expect(errorsOf(form('3', '2', '14', '14', '1'))).toEqual({ step1: '要比第 1 階（3 天）長。' });
    expect(errorsOf(form('3', '3', '14', '14', '1'))).toEqual({ step1: '要比第 1 階（3 天）長。' });
  });

  it('(AC-T20-8) (TC-12) when one field breaks two rules only the first message is kept', () => {
    // second step 0: out of the 1～365 range and not longer than the first
    expect(errorsOf(form('3', '0', '14', '14', '1'))?.step1).toBe('請填 1～365 的整數。');
  });

  it('(AC-T20-8) (TC-12) each rule is reported on its own field with its own message', () => {
    expect(errorsOf(form('3', '7', '7', '14', '1'))).toEqual({ step2: '要比第 2 階（7 天）長。' });
    expect(errorsOf(form('3', '7', '14', '10', '1'))).toEqual({ after: '要不小於第 3 階（14 天）。' });
    expect(errorsOf(form('3', '7', '14', '14', '4'))).toEqual({ forgot: '要不大於第 1 階（3 天）。' });
    expect(errorsOf(form('3', '7', '14', '14', '3'))).toBeNull();
    expect(errorsOf(form('3', '7', '14', '14', '1'))).toBeNull();
  });

  it('(AC-T20-8) (TC-12) blank, fractional, zero, negative, too large or non-numeric text gets the 1～365 message on that field', () => {
    const range = '請填 1～365 的整數。';
    for (const bad of ['', '  ', '0', '-3', '1.5', '366', '1e1x', 'abc']) {
      expect(errorsOf(form(bad, '7', '14', '14', '1'))?.step0).toBe(range);
      expect(errorsOf(form('3', '7', '14', bad, '1'))?.after).toBe(range);
      expect(errorsOf(form('3', '7', '14', '14', bad))?.forgot).toBe(range);
    }
    expect(errorsOf(form('3', '7', '365', '365', '1'))).toBeNull();
    expect(errorsOf(form('1', '2', '3', '3', '1'))).toBeNull();
  });

  it('(AC-T20-8) (TC-12) several bad fields are all reported, first message per field only', () => {
    const e = errorsOf(form('', '7', '14', '', '1'));
    expect(Object.keys(e ?? {}).sort()).toEqual(['after', 'step0']);
  });

  it('(AC-T20-8) (TC-13) server issues map to the field of their path, ignoring other paths; messages use the typed numbers', () => {
    const f = form('3', '7', '14', '14', '1');
    expect(serverSrsErrors([{ path: 'srs.step_days.2', message: 'x' }], f)).toEqual({ step2: '要比第 2 階（7 天）長。' });
    expect(serverSrsErrors([{ path: 'srs.step_days.1', message: 'x' }], f)).toEqual({ step1: '要比第 1 階（3 天）長。' });
    expect(serverSrsErrors([{ path: 'srs.step_days.0', message: 'x' }], f)).toEqual({ step0: '請填 1～365 的整數。' });
    expect(serverSrsErrors([{ path: 'srs.after_last_days', message: 'x' }], f)).toEqual({ after: '要不小於第 3 階（14 天）。' });
    expect(serverSrsErrors([{ path: 'srs.forgot_days', message: 'x' }], f)).toEqual({ forgot: '要不大於第 1 階（3 天）。' });
    expect(serverSrsErrors([{ path: 'tts.voice', message: 'x' }, { path: 'srs.nothing', message: 'x' }], f)).toEqual({});
    expect(serverSrsErrors([{ path: 'srs.step_days.1', message: 'a' }, { path: 'srs.step_days.1', message: 'b' }, { path: 'srs.forgot_days', message: 'c' }], f)).toEqual({
      step1: '要比第 1 階（3 天）長。',
      forgot: '要不大於第 1 階（3 天）。',
    });
  });
});
