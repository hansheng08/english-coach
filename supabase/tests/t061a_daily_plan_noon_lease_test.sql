-- T-061a pgTAP: daily_plan.noon_* columns, checks 1, 2, 4, 5 and the lease / freeze / fail conditions (ARCHITECTURE §4.14.6).
-- Run by the CI db job (`supabase test db`); each file is one transaction. Not runnable locally (no database).
begin;
select plan(24);

insert into auth.users (id, email) values ('a0000000-0000-4000-8000-0000000000f8', 't061a-user@example.com');

-- The same conditional updates the PlanStore sends (plan-store.ts); each returns the number of rows it changed.
create function pg_temp.claim_lease(p_date text, p_at timestamptz, p_stale timestamptz) returns int language plpgsql as $$
declare n int;
begin
  update public.daily_plan set noon_claimed_at = p_at
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date::text = p_date
      and noon_prepared_at is null and (noon_claimed_at is null or noon_claimed_at < p_stale);
  get diagnostics n = row_count;
  return n;
end $$;

create function pg_temp.freeze(p_date text, p_lease timestamptz, p_at timestamptz) returns int language plpgsql as $$
declare n int;
begin
  update public.daily_plan
    set card_ids = '{}', noon_items = '[]'::jsonb, seed_remaining = null,
        noon_prepared_at = p_at, noon_failure = null, noon_fallback_reason = null, noon_claimed_at = null
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date::text = p_date
      and noon_prepared_at is null and noon_claimed_at = p_lease;
  get diagnostics n = row_count;
  return n;
end $$;

insert into public.daily_plan (user_id, plan_date, planned_category, status) values
  ('a0000000-0000-4000-8000-0000000000f8', '2026-12-01', 'ai', 'pending'),   -- A: unfrozen, for checks 1, 2, 5
  ('a0000000-0000-4000-8000-0000000000f8', '2026-12-03', 'ai', 'pending'),   -- L: lease and freeze
  ('a0000000-0000-4000-8000-0000000000f8', '2026-12-04', 'ai', 'pending');   -- E: expired lease
insert into public.daily_plan (user_id, plan_date, planned_category, status, noon_prepared_at) values
  ('a0000000-0000-4000-8000-0000000000f8', '2026-12-02', 'ai', 'pending', '2026-12-02 05:00+00');   -- B: frozen
insert into public.daily_plan (user_id, plan_date, planned_category, status, error, failure, noon_prepared_at, noon_fallback_reason) values
  ('a0000000-0000-4000-8000-0000000000f8', '2026-12-05', 'ai', 'failed', 'news_unavailable', '{"step":"news"}'::jsonb, '2026-12-05 05:00+00', 'no_consent');   -- F: failed but frozen
update public.daily_plan set noon_claimed_at = '2026-12-04 04:00+00'
  where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-04';

-- (TC-2) check 1: noon_failure must be an object; check 2: a frozen row carries no noon_failure
select throws_ok(
  $$update public.daily_plan set noon_failure = '"x"'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-01'$$,
  '23514', null, '(AC-T61-2) (TC-2) noon_failure as a string is rejected');
select lives_ok(
  $$update public.daily_plan set noon_failure = '{"step":"noon"}'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-01'$$,
  '(AC-T61-2) (TC-2) an unfrozen row accepts a noon_failure object');
select throws_ok(
  $$update public.daily_plan set noon_prepared_at = '2026-12-01 05:00+00'
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-01'$$,
  '23514', null, '(AC-T61-2) (TC-2) freezing a row that still carries noon_failure is rejected');

-- (TC-3) check 4: the six reasons are writable (row B is frozen, so check 5 passes)
select lives_ok(
  $$update public.daily_plan set noon_fallback_reason = 'settings_read_failed'
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-02'$$,
  '(AC-T61-2) (TC-3) settings_read_failed is accepted');
select lives_ok(
  $$update public.daily_plan set noon_fallback_reason = 'usage_read_failed'
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-02'$$,
  '(AC-T61-2) (TC-3) usage_read_failed is accepted');
select lives_ok(
  $$update public.daily_plan set noon_fallback_reason = 'no_consent'
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-02'$$,
  '(AC-T61-2) (TC-3) no_consent is accepted');
select lives_ok(
  $$update public.daily_plan set noon_fallback_reason = 'monthly_cap_reached'
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-02'$$,
  '(AC-T61-2) (TC-3) monthly_cap_reached is accepted');
select lives_ok(
  $$update public.daily_plan set noon_fallback_reason = 'resolve_failed'
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-02'$$,
  '(AC-T61-2) (TC-3) resolve_failed is accepted');
select lives_ok(
  $$update public.daily_plan set noon_fallback_reason = 'llm_batch_failed'
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-02'$$,
  '(AC-T61-2) (TC-3) llm_batch_failed is accepted');
select throws_ok(
  $$update public.daily_plan set noon_fallback_reason = 'bogus'
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-02'$$,
  '23514', null, '(AC-T61-2) (TC-3) an unknown reason is rejected');
select throws_ok(
  $$update public.daily_plan set noon_fallback_reason = ''
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-02'$$,
  '23514', null, '(AC-T61-2) (TC-3) the empty string is rejected');
-- check 5: a reason needs a frozen row (A is not frozen); a frozen row may have a null reason
select throws_ok(
  $$update public.daily_plan set noon_fallback_reason = 'no_consent'
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-01'$$,
  '23514', null, '(AC-T61-2) (TC-3) a reason on an unfrozen row is rejected');
select lives_ok(
  $$update public.daily_plan set noon_fallback_reason = null
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-02'$$,
  '(AC-T61-2) (TC-3) a frozen row with a null reason is accepted');

-- (TC-4) lease: the first claim wins, the second (lease still fresh) and a claim on a frozen row get 0 rows
select is(pg_temp.claim_lease('2026-12-03', '2026-12-03 05:00+00', '2026-12-03 04:57+00'), 1,
  '(AC-T61-2) (TC-4) the first claim changes one row');
select is(pg_temp.claim_lease('2026-12-03', '2026-12-03 05:00:30+00', '2026-12-03 04:57:30+00'), 0,
  '(AC-T61-2) (TC-4) a second claim while the lease is fresh changes no row');
select is(pg_temp.claim_lease('2026-12-02', '2026-12-02 06:00+00', '2026-12-02 05:57+00'), 0,
  '(AC-T61-2) (TC-4) a frozen row cannot be claimed');
-- freeze: a wrong lease gets 0 rows; the right lease gets 1 and clears noon_failure and noon_claimed_at
select is(pg_temp.freeze('2026-12-03', '2026-12-03 04:00+00', '2026-12-03 05:01+00'), 0,
  '(AC-T61-2) (TC-4) freezing with a wrong lease changes no row');
select lives_ok(
  $$update public.daily_plan set noon_failure = '{"step":"noon"}'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-03'$$,
  '(AC-T61-2) (TC-4) the holder may leave a noon_failure before freezing');
select is(pg_temp.freeze('2026-12-03', '2026-12-03 05:00+00', '2026-12-03 05:01+00'), 1,
  '(AC-T61-2) (TC-4) freezing with the right lease changes one row');
select ok(
  (select noon_failure is null and noon_claimed_at is null and noon_prepared_at is not null
     from public.daily_plan where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-03'),
  '(AC-T61-2) (TC-4) after freezing noon_failure and noon_claimed_at are null');
-- an expired lease can be taken over, and the old holder's lease no longer freezes
select is(pg_temp.claim_lease('2026-12-04', '2026-12-04 05:00+00', '2026-12-04 04:57+00'), 1,
  '(AC-T61-2) (TC-4) an expired lease is taken over');
select is(pg_temp.freeze('2026-12-04', '2026-12-04 04:00+00', '2026-12-04 05:01+00'), 0,
  '(AC-T61-2) (TC-4) freezing with the expired lease changes no row');
-- reclaim of a failed row leaves the four columns alone (the update the PlanStore sends)
select lives_ok(
  $$update public.daily_plan set status = 'pending', error = null, failure = null, claimed_at = '2026-12-05 06:00+00'
    where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-05'$$,
  '(AC-T61-2) (TC-4) reclaiming a failed row is accepted');
select ok(
  (select noon_prepared_at = '2026-12-05 05:00+00' and noon_claimed_at is null and noon_failure is null and noon_fallback_reason = 'no_consent'
     from public.daily_plan where user_id = 'a0000000-0000-4000-8000-0000000000f8' and plan_date = '2026-12-05'),
  '(AC-T61-2) (TC-4) the four noon columns are unchanged after the reclaim');

select * from finish();
rollback;
