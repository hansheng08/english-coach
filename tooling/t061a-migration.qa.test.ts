// QA static probes for T-061a AC-T61-1 / TC-1: the four checks carry exactly the conditions ARCHITECTURE §4.14.6 lists
// for check ①②④⑤ (the pgTAP file tests behaviour; this pins the text so a widened condition cannot slip in), and check ③ is absent.
import { describe, expect, it } from 'vitest';
import migration from '../supabase/migrations/20261202184117_daily_plan_noon_lease.sql?raw';

const compact = (sql: string): string => sql.replace(/\s+/gu, ' ').trim().toLowerCase();

/** The text of one `add constraint <name> check (...)` clause, up to the next constraint or the end of the statement. */
function checkBody(sql: string, name: string): string | null {
  const s = compact(sql);
  const at = s.indexOf(`add constraint ${name} check (`);
  if (at < 0) return null;
  const rest = s.slice(at + `add constraint ${name} check (`.length);
  const end = rest.search(/\),\s*add constraint |\);/u);
  return end < 0 ? null : rest.slice(0, end).trim();
}

describe('T-061a QA migration checks (AC-T61-1)', () => {
  it('(AC-T61-1) (TC-1) QA: checks ①②④⑤ have exactly the ARCHITECTURE conditions', () => {
    expect(checkBody(migration, 'daily_plan_noon_failure_object_check')).toBe("noon_failure is null or jsonb_typeof(noon_failure) = 'object'");
    expect(checkBody(migration, 'daily_plan_noon_frozen_no_failure_check')).toBe('noon_prepared_at is null or noon_failure is null');
    expect(checkBody(migration, 'daily_plan_noon_fallback_reason_check')).toBe(
      "noon_fallback_reason is null or noon_fallback_reason in ('settings_read_failed', 'usage_read_failed', 'no_consent', 'monthly_cap_reached', 'resolve_failed', 'llm_batch_failed')",
    );
    expect(checkBody(migration, 'daily_plan_noon_fallback_reason_frozen_check')).toBe('noon_fallback_reason is null or noon_prepared_at is not null');
  });

  it('(AC-T61-1) (TC-1) QA: no status-implies-frozen check (check ③ belongs to T-061b) and the backfill only touches ready rows', () => {
    const s = compact(migration);
    expect(s).not.toMatch(/status\s*<>\s*'ready'/u);
    expect(s).toContain("update public.daily_plan set noon_prepared_at = claimed_at where status = 'ready' and noon_prepared_at is null;");
  });
});
