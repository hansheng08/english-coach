import { SrsSettingsSchema, type SrsSettings, type ValidationIssue } from '@english-coach/contracts';

/** 複習間隔的 5 格（順序與畫面一致）。 */
export const SRS_FIELDS = ['step0', 'step1', 'step2', 'after', 'forgot'] as const;
export type SrsField = (typeof SRS_FIELDS)[number];
export type SrsForm = Readonly<Record<SrsField, string>>;
export type SrsErrors = Partial<Record<SrsField, string>>;

export const SRS_LABELS: Readonly<Record<SrsField, string>> = {
  step0: '第 1 階',
  step1: '第 2 階',
  step2: '第 3 階',
  after: '第 3 階之後',
  forgot: '忘記後',
};

export const srsToForm = (s: SrsSettings): SrsForm => ({
  step0: String(s.step_days[0]),
  step1: String(s.step_days[1]),
  step2: String(s.step_days[2]),
  after: String(s.after_last_days),
  forgot: String(s.forgot_days),
});

/** 「還原預設」：預設值從 contracts 算，畫面不寫死數字（只填回欄位，不送出）。 */
export const defaultSrsForm = (): SrsForm => srsToForm(SrsSettingsSchema.parse({}));

const RANGE_MESSAGE = '請填 1～365 的整數。';

const toNumber = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));

/** 欄位文字 → 設定；不合格時回每格的錯誤訊息（和伺服器同一套 `SrsSettingsSchema`）。 */
export function parseSrsForm(form: SrsForm): { readonly ok: true; readonly value: SrsSettings } | { readonly ok: false; readonly errors: SrsErrors } {
  const n = SRS_FIELDS.map((f) => toNumber(form[f]));
  const [a = 0, b = 0, c = 0, after = 0, forgot = 0] = n;
  const parsed = SrsSettingsSchema.safeParse({ step_days: [a, b, c], after_last_days: after, forgot_days: forgot });
  if (parsed.success) return { ok: true, value: parsed.data };
  const errors: SrsErrors = {};
  for (const issue of parsed.error.issues) {
    const field = fieldOfPath(issue.path.map(String).join('.'));
    if (field === null || errors[field] !== undefined) continue;
    errors[field] = issue.code === 'custom' ? ruleMessage(field, [a, b, c, after, forgot]) : RANGE_MESSAGE;
  }
  return { ok: false, errors };
}

/** 伺服器回的 `issues`（路徑如 `srs.step_days.2`）→ 每格的錯誤訊息。 */
export function serverSrsErrors(issues: readonly ValidationIssue[], form: SrsForm): SrsErrors {
  const nums = SRS_FIELDS.map((f) => toNumber(form[f]));
  const errors: SrsErrors = {};
  for (const issue of issues) {
    const field = fieldOfPath(issue.path.replace(/^srs\./u, ''));
    if (field !== null && errors[field] === undefined) errors[field] = ruleMessage(field, nums);
  }
  return errors;
}

function fieldOfPath(path: string): SrsField | null {
  switch (path) {
    case 'step_days.0':
      return 'step0';
    case 'step_days.1':
      return 'step1';
    case 'step_days.2':
      return 'step2';
    case 'after_last_days':
      return 'after';
    case 'forgot_days':
      return 'forgot';
    default:
      return null;
  }
}

function ruleMessage(field: SrsField, n: readonly number[]): string {
  switch (field) {
    case 'step0':
      return RANGE_MESSAGE;
    case 'step1':
      return `要比第 1 階（${String(n[0])} 天）長。`;
    case 'step2':
      return `要比第 2 階（${String(n[1])} 天）長。`;
    case 'after':
      return `要不小於第 3 階（${String(n[2])} 天）。`;
    case 'forgot':
      return `要不大於第 1 階（${String(n[0])} 天）。`;
    default: {
      const unreachable: never = field;
      return unreachable;
    }
  }
}
