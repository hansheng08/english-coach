-- T-020 pgTAP: write_profile_settings() keeps the paid keys; provider_call cost columns.
-- Run by the CI db job (`supabase test db`); one rolled-back transaction.
begin;
select plan(7);

insert into auth.users (id, email) values ('a0200000-0000-4000-8000-000000000001', 't020-user@example.com');
insert into public.profile (user_id, settings) values
  ('a0200000-0000-4000-8000-000000000001',
   '{"llm":{"provider":"gemini","model":"gemini-3.5-flash-lite"},"paid_consent_at":"2026-11-01T00:00:00+00:00","monthly_paid_cap_ntd":300}');

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0200000-0000-4000-8000-000000000001","role":"authenticated"}';

select lives_ok(
  $$select public.write_profile_settings('{"llm":{"provider":"gemini","model":"gemini-3.8-flash","diagnose_model":null}}'::jsonb, '{"morning":"08:00","noon":"12:30","evening":"21:00"}'::jsonb)$$,
  '(AC-T20-4) (TC-5) authenticated can write settings without the paid keys'
);
select is(
  (select settings -> 'llm' ->> 'model' from public.profile where user_id = 'a0200000-0000-4000-8000-000000000001'),
  'gemini-3.8-flash',
  '(AC-T20-4) (TC-5) llm was updated'
);
select is(
  (select settings ->> 'paid_consent_at' from public.profile where user_id = 'a0200000-0000-4000-8000-000000000001'),
  '2026-11-01T00:00:00+00:00',
  '(AC-T20-4) (TC-5) paid_consent_at is unchanged'
);
select is(
  (select (settings ->> 'monthly_paid_cap_ntd')::int from public.profile where user_id = 'a0200000-0000-4000-8000-000000000001'),
  300,
  '(AC-T20-4) (TC-5) monthly_paid_cap_ntd is unchanged'
);
select is(
  (select slot_start ->> 'morning' from public.profile where user_id = 'a0200000-0000-4000-8000-000000000001'),
  '08:00',
  '(AC-T20-4) slot_start is written to profile.slot_start'
);
select lives_ok(
  $$select public.write_profile_settings('{"paid_consent_at":"2030-01-01T00:00:00+00:00","monthly_paid_cap_ntd":999}'::jsonb, null)$$,
  '(AC-T20-4) (TC-5) paid keys sent by mistake are stripped'
);
select is(
  (select (settings ->> 'monthly_paid_cap_ntd')::int from public.profile where user_id = 'a0200000-0000-4000-8000-000000000001'),
  300,
  '(AC-T20-4) (TC-5) the cap is still 300'
);

reset role;
select * from finish();
rollback;
