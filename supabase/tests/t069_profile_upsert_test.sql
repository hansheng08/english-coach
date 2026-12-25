-- T-069 pgTAP: write_profile_settings() / set_paid_consent() create the profile row when it is missing.
-- Run by the CI db job (`supabase test db`); one rolled-back transaction.
begin;
select plan(16);

insert into auth.users (id, email) values
  ('a0690000-0000-4000-8000-000000000001', 't069-a@example.com'),
  ('a0690000-0000-4000-8000-000000000002', 't069-b@example.com'),
  ('a0690000-0000-4000-8000-000000000003', 't069-c@example.com'),
  ('a0690000-0000-4000-8000-000000000004', 't069-d@example.com');

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0690000-0000-4000-8000-000000000001","role":"authenticated"}';

select lives_ok(
  $$select public.write_profile_settings('{"llm":{"provider":"gemini","model":"gemini-3.8-flash"}}'::jsonb, '{"morning":"08:00"}'::jsonb)$$,
  '(AC-T69-1) (TC-1) a user without a profile row can write settings'
);
select is(
  (select settings -> 'llm' ->> 'model' from public.profile where user_id = 'a0690000-0000-4000-8000-000000000001'),
  'gemini-3.8-flash',
  '(AC-T69-1) (TC-1) the row was created with the settings'
);
select is(
  (select slot_start ->> 'morning' from public.profile where user_id = 'a0690000-0000-4000-8000-000000000001'),
  '08:00',
  '(AC-T69-1) (TC-1) slot_start comes from p_slot_start'
);

set local request.jwt.claims to '{"sub":"a0690000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select public.write_profile_settings('{"llm":{"provider":"gemini","model":"m"}}'::jsonb, null)$$,
  '(AC-T69-1) (TC-1) null p_slot_start on a new account'
);
select is(
  (select slot_start from public.profile where user_id = 'a0690000-0000-4000-8000-000000000002'),
  '{}'::jsonb,
  '(AC-T69-1) (TC-1) slot_start defaults to {}'
);

set local request.jwt.claims to '{"sub":"a0690000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok(
  $$select public.write_profile_settings('{"llm":{"provider":"gemini","model":"m"},"paid_consent_at":"2030-01-01T00:00:00+00:00","monthly_paid_cap_ntd":999}'::jsonb, null)$$,
  '(AC-T69-1) (TC-2) paid keys sent by a new account do not fail'
);
select ok(
  (select not (settings ? 'paid_consent_at') and not (settings ? 'monthly_paid_cap_ntd') from public.profile where user_id = 'a0690000-0000-4000-8000-000000000003'),
  '(AC-T69-1) (TC-2) the new row has no paid keys'
);

select lives_ok(
  $$select public.write_profile_settings('{"llm":{"provider":"gemini","model":"m2"}}'::jsonb, '{"noon":"12:30"}'::jsonb)$$,
  '(AC-T69-2) (TC-3) a second write on the existing row works'
);
select is(
  (select settings -> 'llm' ->> 'model' from public.profile where user_id = 'a0690000-0000-4000-8000-000000000003'),
  'm2',
  '(AC-T69-2) (TC-3) the existing row is merged'
);

-- auth.uid() null: no row is created.
set local request.jwt.claims to '{"role":"authenticated"}';
select lives_ok(
  $$select public.write_profile_settings('{"llm":{"provider":"gemini","model":"x"}}'::jsonb, null)$$,
  '(AC-T69-4) (TC-5) no auth.uid() does not fail'
);
reset role;
select is(
  (select count(*)::int from public.profile where user_id = 'a0690000-0000-4000-8000-000000000004' or user_id is null),
  0,
  '(AC-T69-4) (TC-5) no row is created without auth.uid()'
);

-- set_paid_consent as service_role on a user with no row.
set local role service_role;
select is(
  (select public.set_paid_consent('a0690000-0000-4000-8000-000000000004', true, 300) ->> 'monthly_paid_cap_ntd'),
  '300',
  '(AC-T69-3) (TC-4) consent creates the row and returns settings'
);
select ok(
  (select settings ? 'paid_consent_at' from public.profile where user_id = 'a0690000-0000-4000-8000-000000000004'),
  '(AC-T69-3) (TC-4) paid_consent_at is written'
);
select is(
  (select public.set_paid_consent('a0690000-0000-4000-8000-000000000004', false, 300)),
  '{}'::jsonb,
  '(AC-T69-3) (TC-4) withdrawal removes both keys'
);
reset role;

-- permissions unchanged.
select ok(
  has_function_privilege('authenticated', 'public.write_profile_settings(jsonb, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.write_profile_settings(jsonb, jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.set_paid_consent(uuid, boolean, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.set_paid_consent(uuid, boolean, integer)', 'execute')
  and not has_function_privilege('anon', 'public.set_paid_consent(uuid, boolean, integer)', 'execute'),
  '(AC-T69-4) (TC-5) execute privileges are unchanged'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0690000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$update public.profile set settings = settings || '{"monthly_paid_cap_ntd": 5}'::jsonb where user_id = 'a0690000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  '(AC-T69-4) (TC-5) authenticated still cannot write a paid key directly'
);
reset role;

select * from finish();
rollback;
