-- T-025b pgTAP: public.top_up_seed_cards and public.count_unused_seeds (ARCHITECTURE §4.22.6).
-- Run by the CI db job (`supabase test db`); each file is one transaction.
-- Two connections at once cannot be tested here (single connection); the definition text check (TC-64) stands in for that case.
begin;
select plan(33);

-- Fixtures (inserted by the migration owner; RLS does not apply to the table owner). The real seed library is removed inside this transaction only.
insert into auth.users (id, email) values
  ('a2500000-0000-4000-8000-000000000001', 't025b-user-a@example.com'),
  ('b2500000-0000-4000-8000-000000000002', 't025b-user-b@example.com');
insert into public.profile (user_id) values
  ('a2500000-0000-4000-8000-000000000001'),
  ('b2500000-0000-4000-8000-000000000002');
delete from public.seed_chunk;
insert into public.seed_chunk (id, chunk, meaning_zh, example_en, tags, batch) values
  ('e2500000-0000-4000-8000-000000000001', 'T25 Alpha One', '測試一', 'This is t25 alpha one.', '{meeting}', 2),
  ('e2500000-0000-4000-8000-000000000003', 'T25 Beta Two', '測試二', 'This is t25 beta two.', '{meeting}', 1),
  ('e2500000-0000-4000-8000-000000000002', 'T25 Gamma Three', '測試三', 'This is t25 gamma three.', '{meeting}', 1),
  ('e2500000-0000-4000-8000-000000000004', 'T25 Delta Four', '測試四', 'This is t25 delta four.', '{meeting}', 3),
  ('e2500000-0000-4000-8000-000000000005', 'T25 Eps Five', '測試五', 'This is t25 eps five.', '{meeting}', 1);
-- User A already holds the key of seed four with a manual card, and already converted seed five.
insert into public.card (id, user_id, chunk, source_type) values
  ('a2500000-0000-4000-8000-0000000000c1', 'a2500000-0000-4000-8000-000000000001', 'T25 delta-four', 'manual');
insert into public.card (id, user_id, chunk, source_type, seed_chunk_id) values
  ('a2500000-0000-4000-8000-0000000000c2', 'a2500000-0000-4000-8000-000000000001', 'T25 Eps Five', 'seed', 'e2500000-0000-4000-8000-000000000005');

-- TC-62: exclusion and counting.
select is(public.count_unused_seeds('a2500000-0000-4000-8000-000000000001'), 3, '(AC-T25-42) (TC-62) count_unused_seeds skips the same-key manual card and the converted seed');
select is(public.count_unused_seeds('b2500000-0000-4000-8000-000000000002'), 5, '(AC-T25-42) (TC-62) a user without cards has every seed unused');
select is((select count(*)::int from public.top_up_seed_cards('a2500000-0000-4000-8000-000000000001', 0)), 0, '(AC-T25-42) (TC-62) p_limit = 0 returns no rows');
select is((select count(*)::int from public.card where user_id = 'a2500000-0000-4000-8000-000000000001'), 2, '(AC-T25-42) (TC-62) p_limit = 0 adds no card');
select is(
  array(select seed_chunk_id from public.top_up_seed_cards('a2500000-0000-4000-8000-000000000001', 2)),
  array['e2500000-0000-4000-8000-000000000002', 'e2500000-0000-4000-8000-000000000003']::uuid[],
  '(AC-T25-42) (TC-62) p_limit = 2 inserts exactly two seeds in batch then id order'
);
select is(public.count_unused_seeds('a2500000-0000-4000-8000-000000000001'), 1, '(AC-T25-42) (TC-62) count_unused_seeds drops by the number inserted');
select is(
  array(select seed_chunk_id from public.top_up_seed_cards('a2500000-0000-4000-8000-000000000001', 5)),
  array['e2500000-0000-4000-8000-000000000001']::uuid[],
  '(AC-T25-42) (TC-62) fewer usable seeds than p_limit returns the actual rows without an error'
);
select is(public.count_unused_seeds('a2500000-0000-4000-8000-000000000001'), 0, '(AC-T25-42) (TC-62) nothing left after the last top up');
select is((select count(*)::int from public.top_up_seed_cards('a2500000-0000-4000-8000-000000000001', 3)), 0, '(AC-T25-42) (TC-62) no usable seed returns 0 rows');
select is(
  (select count(*)::int from public.card where user_id = 'a2500000-0000-4000-8000-000000000001' and seed_chunk_id = 'e2500000-0000-4000-8000-000000000004'),
  0,
  '(AC-T25-42) (TC-62) the seed whose key is held by a manual card is never inserted'
);
select is(
  (select count(*)::int from public.card where user_id = 'a2500000-0000-4000-8000-000000000001' and source_type = 'seed'),
  4,
  '(AC-T25-42) (TC-62) the converted seed is not inserted twice'
);
select results_eq(
  $$ select state, due_date, priority_new, synonyms, source_type from public.card where seed_chunk_id = 'e2500000-0000-4000-8000-000000000002' $$,
  $$ values ('collected'::text, null::date, false, '{}'::text[], 'seed'::text) $$,
  '(AC-T25-42) (TC-62) inserted seed cards use the table defaults'
);

-- TC-63: privileges, volatility, parameter errors.
select function_privs_are('public', 'top_up_seed_cards', array['uuid', 'integer'], 'anon', array[]::text[], '(AC-T25-42) (TC-63) anon cannot execute top_up_seed_cards');
select function_privs_are('public', 'top_up_seed_cards', array['uuid', 'integer'], 'authenticated', array['EXECUTE'], '(AC-T25-42) (TC-63) authenticated can execute top_up_seed_cards');
select function_privs_are('public', 'top_up_seed_cards', array['uuid', 'integer'], 'service_role', array['EXECUTE'], '(AC-T25-42) (TC-63) service_role can execute top_up_seed_cards');
select function_privs_are('public', 'count_unused_seeds', array['uuid'], 'anon', array[]::text[], '(AC-T25-42) (TC-63) anon cannot execute count_unused_seeds');
select function_privs_are('public', 'count_unused_seeds', array['uuid'], 'authenticated', array['EXECUTE'], '(AC-T25-42) (TC-63) authenticated can execute count_unused_seeds');
select function_privs_are('public', 'count_unused_seeds', array['uuid'], 'service_role', array['EXECUTE'], '(AC-T25-42) (TC-63) service_role can execute count_unused_seeds');
select volatility_is('public', 'top_up_seed_cards', array['uuid', 'integer'], 'volatile', '(AC-T25-42) (TC-63) top_up_seed_cards is volatile');
select volatility_is('public', 'count_unused_seeds', array['uuid'], 'stable', '(AC-T25-42) (TC-63) count_unused_seeds is stable');
select throws_ok(
  $$ select * from public.top_up_seed_cards('a2500000-0000-4000-8000-000000000001', null) $$,
  '22004', 'top_up_seed_cards: p_limit must not be null', '(AC-T25-42) (TC-63) null p_limit gives 22004'
);
select throws_ok(
  $$ select * from public.top_up_seed_cards('a2500000-0000-4000-8000-000000000001', -1) $$,
  '22023', 'top_up_seed_cards: p_limit must be between 0 and 25', '(AC-T25-42) (TC-63) negative p_limit gives 22023'
);
select throws_ok(
  $$ select * from public.top_up_seed_cards('a2500000-0000-4000-8000-000000000001', 26) $$,
  '22023', 'top_up_seed_cards: p_limit must be between 0 and 25', '(AC-T25-42) (TC-63) p_limit above 25 gives 22023'
);
select throws_ok(
  $$ select * from public.top_up_seed_cards(null, 1) $$,
  '22004', 'top_up_seed_cards: p_user_id must not be null', '(AC-T25-42) (TC-63) null p_user_id gives 22004'
);
select throws_ok(
  $$ select public.count_unused_seeds(null) $$,
  '22004', 'count_unused_seeds: p_user_id must not be null', '(AC-T25-42) (TC-63) count_unused_seeds with null p_user_id gives 22004'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"b2500000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select * from public.top_up_seed_cards('a2500000-0000-4000-8000-000000000001', 1) $$,
  '42501', 'top_up_seed_cards: p_user_id must equal auth.uid()', '(AC-T25-42) (TC-63) authenticated with another user id gives 42501'
);
select throws_ok(
  $$ select public.count_unused_seeds('a2500000-0000-4000-8000-000000000001') $$,
  '42501', 'count_unused_seeds: p_user_id must equal auth.uid()', '(AC-T25-42) (TC-63) count_unused_seeds with another user id gives 42501'
);
-- card.seed_chunk_id is unique across users (T-004), so the seeds user A already converted are skipped for B ("skip and go on to the next one"): the first seed B can take is seed four.
select is(
  array(select seed_chunk_id from public.top_up_seed_cards('b2500000-0000-4000-8000-000000000002', 1)),
  array['e2500000-0000-4000-8000-000000000004']::uuid[],
  '(AC-T25-42) (TC-63) authenticated can top up its own cards, skipping a seed a concurrent insert already took'
);
reset role;
select is(
  (select count(*)::int from public.card where user_id = 'b2500000-0000-4000-8000-000000000002' and source_type = 'seed'),
  1,
  '(AC-T25-42) (TC-63) the own-id call inserted the user''s own card'
);

-- TC-64: definition text (stands in for the two-connection case).
select matches(
  pg_get_functiondef('public.top_up_seed_cards(uuid, integer)'::regprocedure),
  'on conflict do nothing',
  '(AC-T25-42) (TC-64) the insert has no conflict target'
);
select doesnt_match(
  pg_get_functiondef('public.top_up_seed_cards(uuid, integer)'::regprocedure),
  'on conflict \(',
  '(AC-T25-42) (TC-64) the definition never names a conflict target'
);
select has_function('public', 'top_up_seed_cards', array['uuid', 'integer'], '(AC-T25-42) (TC-64) top_up_seed_cards exists');
select has_function('public', 'count_unused_seeds', array['uuid'], '(AC-T25-42) (TC-64) count_unused_seeds exists');

select * from finish();
rollback;
