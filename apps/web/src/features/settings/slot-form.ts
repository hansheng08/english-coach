import { SLOTS, SlotStartSchema, type Slot, type SlotStart, type ValidationIssue } from '@english-coach/contracts';

/** 三個時段的畫面順序與名稱（`settings.md` §2）。 */
export const SLOT_LABELS: Readonly<Record<Slot, string>> = { morning: '早上', noon: '中午', evening: '晚上' };

export type SlotErrors = Partial<Record<Slot, string>>;
export type SlotIssue = { readonly slot: Slot; readonly message: string };

/** 「還原預設」：預設值從 contracts 算（07:30／12:30／21:00），只填回欄位。 */
export const defaultSlotForm = (): SlotStart => SlotStartSchema.parse({});

/** 小時選項 00～23、分鐘選項 00～55 每 5 分（所以一定是 5 的倍數）。 */
export const HOUR_OPTIONS: readonly string[] = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
export const MINUTE_OPTIONS: readonly string[] = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

const toMinutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMinutes = (m: number): string =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const GENERIC_MESSAGE = '這個時間不符合規則。';

/** 後面那格違反的規則訊息（`settings.md` §3 的句型）；沒違反回 null。 */
function messageFor(slot: Slot, v: SlotStart): string | null {
  switch (slot) {
    case 'morning':
      return null;
    case 'noon': {
      const earliest = toMinutes(v.morning) + 30;
      return earliest > toMinutes(v.noon) ? `中午至少要比早上晚 30 分。早上是 ${v.morning}，中午最早 ${fromMinutes(earliest)}。` : null;
    }
    case 'evening': {
      const earliest = toMinutes(v.noon) + 20;
      if (earliest > toMinutes(v.evening)) return `晚上至少要比中午晚 20 分。中午是 ${v.noon}，晚上最早 ${fromMinutes(earliest)}。`;
      return toMinutes(v.evening) > 23 * 60 + 25 ? '晚上最晚 23:25。' : null;
    }
    default: {
      const unreachable: never = slot;
      return unreachable;
    }
  }
}

/** 和伺服器同一套 `SlotStartSchema`；不合格時，每個錯的時段回一句訊息（issue 的 path 指向後面那個時段）。 */
export function slotFormIssues(value: SlotStart): readonly SlotIssue[] {
  const parsed = SlotStartSchema.safeParse(value);
  if (parsed.success) return [];
  const out: SlotIssue[] = [];
  for (const issue of parsed.error.issues) {
    const slot = SLOTS.find((s) => s === issue.path[0]);
    if (slot === undefined || out.some((o) => o.slot === slot)) continue;
    out.push({ slot, message: messageFor(slot, value) ?? GENERIC_MESSAGE });
  }
  return out;
}

export const issuesToErrors = (issues: readonly SlotIssue[]): SlotErrors =>
  Object.fromEntries(issues.map((i) => [i.slot, i.message]));

/** 伺服器回的 `issues`（路徑如 `slot_start.evening`）→ 每個時段的錯誤訊息。 */
export function serverSlotErrors(issues: readonly ValidationIssue[], value: SlotStart): SlotErrors {
  const errors: SlotErrors = {};
  for (const issue of issues) {
    const head = issue.path.replace(/^slot_start\./u, '').split('.')[0];
    const slot = SLOTS.find((s) => s === head);
    if (slot !== undefined && errors[slot] === undefined) errors[slot] = messageFor(slot, value) ?? GENERIC_MESSAGE;
  }
  return errors;
}

export const withHour = (v: SlotStart, slot: Slot, hour: string): SlotStart => ({ ...v, [slot]: `${hour}:${v[slot].slice(3, 5)}` });
export const withMinute = (v: SlotStart, slot: Slot, minute: string): SlotStart => ({ ...v, [slot]: `${v[slot].slice(0, 2)}:${minute}` });
