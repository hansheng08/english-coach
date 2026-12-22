-- T-068 pgTAP (TC-1, TC-4, TC-10, TC-11): list_expired_tts_objects and clear_tts_path_refs; tts policies.
begin;
select plan(25);

-- TC-10 privileges, definer, search_path
select function_privs_are('public', 'list_expired_tts_objects', array['timestamp with time zone', 'integer'], 'anon', array[]::text[], '(AC-T68-8) (TC-10) anon has no privilege on list_expired_tts_objects');
select function_privs_are('public', 'list_expired_tts_objects', array['timestamp with time zone', 'integer'], 'authenticated', array[]::text[], '(AC-T68-8) (TC-10) authenticated has no privilege on list_expired_tts_objects');
select function_privs_are('public', 'list_expired_tts_objects', array['timestamp with time zone', 'integer'], 'service_role', array['EXECUTE'], '(AC-T68-8) (TC-10) service_role has EXECUTE on list_expired_tts_objects');
select function_privs_are('public', 'clear_tts_path_refs', array['text[]'], 'anon', array[]::text[], '(AC-T68-8) (TC-10) anon has no privilege on clear_tts_path_refs');
select function_privs_are('public', 'clear_tts_path_refs', array['text[]'], 'authenticated', array[]::text[], '(AC-T68-8) (TC-10) authenticated has no privilege on clear_tts_path_refs');
select function_privs_are('public', 'clear_tts_path_refs', array['text[]'], 'service_role', array['EXECUTE'], '(AC-T68-8) (TC-10) service_role has EXECUTE on clear_tts_path_refs');
select is(
  (select count(*)::int from pg_proc p, aclexplode(p.proacl) a
   where p.oid = 'public.list_expired_tts_objects(timestamptz, integer)'::regprocedure and a.grantee = 0),
  0, '(AC-T68-8) (TC-10) PUBLIC has no EXECUTE on list_expired_tts_objects');
select is(
  (select count(*)::int from pg_proc p, aclexplode(p.proacl) a
   where p.oid = 'public.clear_tts_path_refs(text[])'::regprocedure and a.grantee = 0),
  0, '(AC-T68-8) (TC-10) PUBLIC has no EXECUTE on clear_tts_path_refs');
select is_definer('public', 'list_expired_tts_objects', array['timestamp with time zone', 'integer'], '(AC-T68-8) (TC-10) list_expired_tts_objects is security definer');
select is_definer('public', 'clear_tts_path_refs', array['text[]'], '(AC-T68-8) (TC-10) clear_tts_path_refs is security definer');
select ok((select 'search_path=""' = any(proconfig) from pg_proc where oid = 'public.list_expired_tts_objects(timestamptz, integer)'::regprocedure),
  '(AC-T68-8) (TC-10) list_expired_tts_objects has an empty search_path');
select ok((select 'search_path=""' = any(proconfig) from pg_proc where oid = 'public.clear_tts_path_refs(text[])'::regprocedure),
  '(AC-T68-8) (TC-10) clear_tts_path_refs has an empty search_path');

set local role anon;
select throws_ok($$select * from public.list_expired_tts_objects(now(), 1)$$, '42501', null, '(AC-T68-8) (TC-10) anon cannot call list_expired_tts_objects');
select throws_ok($$select public.clear_tts_path_refs(array['x'])$$, '42501', null, '(AC-T68-8) (TC-10) anon cannot call clear_tts_path_refs');
reset role;
set local role authenticated;
select throws_ok($$select * from public.list_expired_tts_objects(now(), 1)$$, '42501', null, '(AC-T68-8) (TC-10) authenticated cannot call list_expired_tts_objects');
select throws_ok($$select public.clear_tts_path_refs(array['x'])$$, '42501', null, '(AC-T68-8) (TC-10) authenticated cannot call clear_tts_path_refs');
reset role;

-- TC-11 policies: tts has only select and insert
select is(
  (select array_agg(cmd order by cmd) from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and coalesce(qual, '') || coalesce(with_check, '') like '%''tts''%'),
  array['INSERT', 'SELECT'],
  '(AC-T68-9) (TC-11) tts policies are only select and insert');

-- fixtures
select lives_ok($$
  insert into auth.users (id, email) values ('a0000000-0000-4000-8000-000000000068', 't068-user@example.com');
  insert into public.card (id, user_id, chunk, source_type, tts_path) values
    ('c0000000-0000-4000-8000-000000000068', 'a0000000-0000-4000-8000-000000000068', 't068 hit', 'manual', 'a0000000-0000-4000-8000-000000000068/h1.wav'),
    ('c0000000-0000-4000-8000-000000000069', 'a0000000-0000-4000-8000-000000000068', 't068 miss', 'manual', 'a0000000-0000-4000-8000-000000000068/keep.wav');
  insert into public.daily_plan (user_id, plan_date, planned_category, status, shadow_items) values
    ('a0000000-0000-4000-8000-000000000068', date '2026-12-01', 'ai', 'pending',
     '[{"text":"a","tts_path":"a0000000-0000-4000-8000-000000000068/h1.wav"},{"text":"b","tts_path":"a0000000-0000-4000-8000-000000000068/keep.wav"},{"text":"c","tts_path":"a0000000-0000-4000-8000-000000000068/h1.r1.wav"}]'::jsonb);
  insert into storage.objects (bucket_id, name, created_at) values
    ('tts', 'a0000000-0000-4000-8000-000000000068/old-b.wav', timestamptz '2026-10-01 00:00+00'),
    ('tts', 'a0000000-0000-4000-8000-000000000068/old-a.wav', timestamptz '2026-10-01 00:00+00'),
    ('tts', 'a0000000-0000-4000-8000-000000000068/older.mp3', timestamptz '2026-09-01 00:00+00'),
    ('tts', 'a0000000-0000-4000-8000-000000000068/old.r1.wav', timestamptz '2026-10-02 00:00+00'),
    ('tts', 'a0000000-0000-4000-8000-000000000068/exact.wav', timestamptz '2026-10-29 00:00+00'),
    ('tts', 'a0000000-0000-4000-8000-000000000068/new.wav', timestamptz '2026-11-20 00:00+00'),
    ('audio', 'a0000000-0000-4000-8000-000000000068/evening/old.webm', timestamptz '2026-09-01 00:00+00'),
    ('resume', 'a0000000-0000-4000-8000-000000000068/resume/old.pdf', timestamptz '2026-09-01 00:00+00');
$$, '(AC-T68-1) (TC-1) fixtures insert');

-- TC-1
set local role service_role;
select is(
  (select array_agg(object_name order by created_at, object_name) from public.list_expired_tts_objects(timestamptz '2026-10-29 00:00+00', 100)),
  array[
    'a0000000-0000-4000-8000-000000000068/older.mp3',
    'a0000000-0000-4000-8000-000000000068/old-a.wav',
    'a0000000-0000-4000-8000-000000000068/old-b.wav',
    'a0000000-0000-4000-8000-000000000068/old.r1.wav'
  ],
  '(AC-T68-1) (TC-1) only tts objects strictly older than the cutoff, ordered by created_at then name; audio, resume and equal-to-cutoff excluded');
select is((select count(*)::int from public.list_expired_tts_objects(timestamptz '2026-10-29 00:00+00', 2)), 2, '(AC-T68-1) (TC-1) p_limit caps the result');
select is(
  (select object_name from public.list_expired_tts_objects(timestamptz '2026-10-29 00:00+00', 1)),
  'a0000000-0000-4000-8000-000000000068/older.mp3', '(AC-T68-1) (TC-1) the oldest object comes first');

-- TC-4
select is(public.clear_tts_path_refs(array['a0000000-0000-4000-8000-000000000068/h1.wav', 'a0000000-0000-4000-8000-000000000068/h1.r1.wav']),
  3, '(AC-T68-3) (TC-4) returns changed elements plus changed card rows');
reset role;
select is(
  (select shadow_items from public.daily_plan where user_id = 'a0000000-0000-4000-8000-000000000068'),
  '[{"text":"a","tts_path":null},{"text":"b","tts_path":"a0000000-0000-4000-8000-000000000068/keep.wav"},{"text":"c","tts_path":null}]'::jsonb,
  '(AC-T68-3) (TC-4) matching elements get tts_path null; other keys, elements and order are unchanged');
select is((select status from public.daily_plan where user_id = 'a0000000-0000-4000-8000-000000000068'), 'pending', '(AC-T68-3) (TC-4) daily_plan status is unchanged');
select is(
  (select array_agg(tts_path order by chunk) from public.card where user_id = 'a0000000-0000-4000-8000-000000000068'),
  array[null, 'a0000000-0000-4000-8000-000000000068/keep.wav'],
  '(AC-T68-3) (TC-4) card.tts_path is nulled only when it matches');

select * from finish();
rollback;
