-- T-061a: the noon list is frozen on its own lease, apart from plan completion (ARCHITECTURE §4.14.6, first of two migrations).
-- Add only: an older Edge Function that still writes `ready` without `noon_prepared_at` keeps working (no check on `status` here).
-- No new privileges: the table-wide select, insert, update privilege on daily_plan from T-005 already covers the new columns.

alter table public.daily_plan
  add column noon_prepared_at timestamptz,
  add column noon_claimed_at timestamptz,
  add column noon_failure jsonb,
  add column noon_fallback_reason text;

alter table public.daily_plan
  add constraint daily_plan_noon_failure_object_check
    check (noon_failure is null or jsonb_typeof(noon_failure) = 'object'),
  add constraint daily_plan_noon_frozen_no_failure_check
    check (noon_prepared_at is null or noon_failure is null),
  add constraint daily_plan_noon_fallback_reason_check
    check (noon_fallback_reason is null or noon_fallback_reason in ('settings_read_failed', 'usage_read_failed', 'no_consent', 'monthly_cap_reached', 'resolve_failed', 'llm_batch_failed')),
  add constraint daily_plan_noon_fallback_reason_frozen_check
    check (noon_fallback_reason is null or noon_prepared_at is not null);

-- Plans that are already ready have their list written: count it as frozen. failed / pending rows stay unfrozen.
update public.daily_plan
  set noon_prepared_at = claimed_at
  where status = 'ready' and noon_prepared_at is null;
