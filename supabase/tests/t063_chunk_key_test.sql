-- T-063 pgTAP: card_chunk_key, card/seed_chunk generated chunk_key, create_card (ARCHITECTURE §4.22).
-- Run by the CI db job (`supabase test db`); each file is one transaction.
begin;
select plan(74);

-- Fixtures (inserted by the migration owner; RLS does not apply to the table owner).
insert into auth.users (id, email) values
  ('a6300000-0000-4000-8000-000000000001', 't063-user-a@example.com'),
  ('b6300000-0000-4000-8000-000000000002', 't063-user-b@example.com');
insert into public.profile (user_id) values
  ('a6300000-0000-4000-8000-000000000001'),
  ('b6300000-0000-4000-8000-000000000002');
insert into public.card (id, user_id, chunk, source_type) values
  ('a6300000-0000-4000-8000-0000000000c1', 'a6300000-0000-4000-8000-000000000001', 'move the needle', 'manual'),
  ('b6300000-0000-4000-8000-0000000000c2', 'b6300000-0000-4000-8000-000000000002', 'Move the needle', 'manual');
-- Existing cards in each state for the create_card cases.
insert into public.card (id, user_id, chunk, source_type, state, correct_count, interval_step, due_date) values
  ('a6300000-0000-4000-8000-0000000000d1', 'a6300000-0000-4000-8000-000000000001', 'learn one', 'manual', 'learning', 1, 0, '2026-12-10'),
  ('a6300000-0000-4000-8000-0000000000d2', 'a6300000-0000-4000-8000-000000000001', 'review one', 'manual', 'reviewing', 2, 1, '2026-12-10'),
  ('a6300000-0000-4000-8000-0000000000d3', 'a6300000-0000-4000-8000-000000000001', 'master one', 'manual', 'reviewing', 2, 1, '2026-12-10');
update public.card set state = 'mastered', due_date = null where id = 'a6300000-0000-4000-8000-0000000000d3';
insert into public.card (id, user_id, chunk, source_type, due_date) values
  ('a6300000-0000-4000-8000-0000000000d4', 'a6300000-0000-4000-8000-000000000001', 'due one', 'manual', '2026-12-10'),
  ('a6300000-0000-4000-8000-0000000000d5', 'a6300000-0000-4000-8000-000000000001', 'fifteen key', 'manual', null);
-- Seeds and cards for the seed-slot contract (TC-16).
insert into public.seed_chunk (id, chunk, meaning_zh, example_en, tags, batch) values
  ('e6300000-0000-4000-8000-000000000001', 'T063 Collab One', '測試一', 'This is t063 collab one.', '{meeting}', 1),
  ('e6300000-0000-4000-8000-000000000002', 'T063 Collab Two', '測試二', 'This is t063 collab two.', '{meeting}', 1),
  ('e6300000-0000-4000-8000-000000000003', 'T063 Collab Three', '測試三', 'This is t063 collab three.', '{meeting}', 1),
  ('e6300000-0000-4000-8000-000000000004', 'Room 101, Floor 2', '測試四', 'This is a vector input.', '{meeting}', 1);
insert into public.card (id, user_id, chunk, source_type) values
  ('a6300000-0000-4000-8000-0000000000e1', 'a6300000-0000-4000-8000-000000000001', 'T063 collab-one', 'manual');
insert into public.card (id, user_id, chunk, source_type, seed_chunk_id) values
  ('a6300000-0000-4000-8000-0000000000e2', 'a6300000-0000-4000-8000-000000000001', 'T063 Collab Two', 'seed', 'e6300000-0000-4000-8000-000000000002');

-- The one copy of the shared vectors (identical text to packages/domain/src/chunk-key-vectors.json).
create temp table t063_vectors as select $json$[
{"input":"Take Ownership","key":"take ownership"},
{"input":"  take \t\n  ownership  ","key":"take ownership"},
{"input":"get buy-in from sb","key":"get buy in from sb"},
{"input":"\"Reach out,\"","key":"reach out"},
{"input":"Don\u2019t worry","key":"don\u2019t worry"},
{"input":"'tis","key":"'tis"},
{"input":"teams' budget","key":"teams' budget"},
{"input":"take\u00a0ownership","key":"take ownership"},
{"input":"take\u200bownership","key":"take\u200bownership"},
{"input":"\uff54\uff41\uff4b\uff45 ownership","key":"ownership"},
{"input":"Caf\u00e9 au lait","key":"caf au lait"},
{"input":"!!! ---","key":""},
{"input":"take\u1680ownership","key":"take ownership"},
{"input":"take\u2003ownership","key":"take ownership"},
{"input":"take\u2028ownership","key":"take ownership"},
{"input":"take\u202fownership","key":"take ownership"},
{"input":"take\u205fownership","key":"take ownership"},
{"input":"take\u3000ownership","key":"take ownership"},
{"input":"take\ufeffownership","key":"take ownership"},
{"input":"take\u0085ownership","key":"take\u0085ownership"},
{"input":"take\u180eownership","key":"take\u180eownership"},
{"input":"","key":""},
{"input":"!!!","key":""},
{"input":"buy---in","key":"buy in"},
{"input":"--buy-in--","key":"buy in"},
{"input":"\ud83d\ude00 smile \ud83d\ude00","key":"smile"},
{"input":"sm\ud83d\ude00ile","key":"sm\ud83d\ude00ile"},
{"input":"(call) [back], later.","key":"call back later"},
{"input":"Room 101, Floor 2","key":"room 101 floor 2"},
{"input":"it's 5 o'clock","key":"it's 5 o'clock"},
{"input":"''quoted''","key":"''quoted''"},
{"input":"\u2019hello\u2019","key":"hello"},
{"input":"e-mail","key":"e mail"},
{"input":"UPPER lower MiXeD","key":"upper lower mixed"},
{"input":"line1\nline2\r\nline3","key":"line1 line2 line3"},
{"input":"\u2013dash\u2013","key":"dash"},
{"input":"x\u2212y","key":"x\u2212y"},
{"input":"\u00a0\u3000 lead and trail \u2029","key":"lead and trail"},
{"input":"co-op's plan","key":"co op's plan"},
{"input":"caf\u00e9","key":"caf"}
]$json$::jsonb as v;

-- (TC-1) card_chunk_key declaration and privileges
select has_function('public', 'card_chunk_key', array['text'], '(AC-T63-1) (TC-1) card_chunk_key(text) exists');
select volatility_is('public', 'card_chunk_key', array['text'], 'immutable', '(AC-T63-1) (TC-1) card_chunk_key is immutable');
select function_privs_are('public', 'card_chunk_key', array['text'], 'anon', array[]::text[], '(AC-T63-1) (TC-1) anon cannot execute card_chunk_key');
select function_privs_are('public', 'card_chunk_key', array['text'], 'authenticated', array['EXECUTE'], '(AC-T63-1) (TC-1) authenticated can execute card_chunk_key');
select function_privs_are('public', 'card_chunk_key', array['text'], 'service_role', array['EXECUTE'], '(AC-T63-1) (TC-1) service_role can execute card_chunk_key');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.oid = 'public.card_chunk_key(text)'::regprocedure and a.grantee = 0), 0, '(AC-T63-1) (TC-1) PUBLIC has no privilege on card_chunk_key');
select is((select p.proisstrict and p.proparallel = 's' and p.provolatile = 'i' from pg_proc p where p.oid = 'public.card_chunk_key(text)'::regprocedure), true, '(AC-T63-1) (TC-1) card_chunk_key is strict, parallel safe and immutable');

-- (TC-10) create_card declaration and privileges
select has_function('public', 'create_card', array['uuid', 'text', 'text', 'text', 'text', 'text', 'text[]', 'boolean'], '(AC-T63-4) (TC-10) create_card exists with eight parameters');
select function_privs_are('public', 'create_card', array['uuid', 'text', 'text', 'text', 'text', 'text', 'text[]', 'boolean'], 'anon', array[]::text[], '(AC-T63-4) (TC-10) anon cannot execute create_card');
select function_privs_are('public', 'create_card', array['uuid', 'text', 'text', 'text', 'text', 'text', 'text[]', 'boolean'], 'authenticated', array['EXECUTE'], '(AC-T63-4) (TC-10) authenticated can execute create_card');
select function_privs_are('public', 'create_card', array['uuid', 'text', 'text', 'text', 'text', 'text', 'text[]', 'boolean'], 'service_role', array['EXECUTE'], '(AC-T63-4) (TC-10) service_role can execute create_card');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.oid = 'public.create_card(uuid, text, text, text, text, text, text[], boolean)'::regprocedure and a.grantee = 0), 0, '(AC-T63-4) (TC-10) PUBLIC has no privilege on create_card');

-- (TC-6) card.chunk_key column and constraints
select col_not_null('public', 'card', 'chunk_key', '(AC-T63-2) (TC-6) card.chunk_key is not null');
select col_type_is('public', 'card', 'chunk_key', 'text', '(AC-T63-2) (TC-6) card.chunk_key is text');
select is((select a.attgenerated::text from pg_attribute a where a.attrelid = 'public.card'::regclass and a.attname = 'chunk_key'), 's', '(AC-T63-2) (TC-6) card.chunk_key is a stored generated column');
select col_is_unique('public', 'card', array['user_id', 'chunk_key'], '(AC-T63-2) (TC-6) card is unique on (user_id, chunk_key)');
select is((select count(*)::int from pg_constraint where conrelid = 'public.card'::regclass and conname = 'card_user_id_chunk_key_key' and contype = 'u'), 1, '(AC-T63-2) (TC-6) the unique constraint is named card_user_id_chunk_key_key');
select is((select count(*)::int from pg_constraint where conrelid = 'public.card'::regclass and conname = 'card_chunk_key_nonempty_check' and contype = 'c'), 1, '(AC-T63-2) (TC-6) card_chunk_key_nonempty_check exists');

-- (TC-3) the shared vectors, checked against the SQL function
select is_empty($q$select e->>'input' from t063_vectors t, jsonb_array_elements(t.v) e where public.card_chunk_key(e->>'input') is distinct from e->>'key'$q$, '(AC-T63-9) (TC-3) card_chunk_key matches every shared vector');
select cmp_ok(jsonb_array_length((select v from t063_vectors)), '>=', 30, '(AC-T63-9) (TC-3) at least 30 shared vectors');

-- (TC-8) seed_chunk.chunk_key column and constraints
select col_not_null('public', 'seed_chunk', 'chunk_key', '(AC-T63-3) (TC-8) seed_chunk.chunk_key is not null');
select col_type_is('public', 'seed_chunk', 'chunk_key', 'text', '(AC-T63-3) (TC-8) seed_chunk.chunk_key is text');
select is((select a.attgenerated::text from pg_attribute a where a.attrelid = 'public.seed_chunk'::regclass and a.attname = 'chunk_key'), 's', '(AC-T63-3) (TC-8) seed_chunk.chunk_key is a stored generated column');
select col_is_unique('public', 'seed_chunk', 'chunk_key', '(AC-T63-3) (TC-8) seed_chunk.chunk_key is unique');
select is((select c.conname::text from pg_constraint c where c.conrelid = 'public.seed_chunk'::regclass and c.contype = 'u' and c.conkey = array[(select a.attnum from pg_attribute a where a.attrelid = 'public.seed_chunk'::regclass and a.attname = 'chunk_key')]), 'seed_chunk_norm_chunk_key_key', '(AC-T63-3) (TC-8) the chunk_key unique constraint is seed_chunk_norm_chunk_key_key');
select is((select c.conname::text from pg_constraint c where c.conrelid = 'public.seed_chunk'::regclass and c.contype = 'u' and c.conkey = array[(select a.attnum from pg_attribute a where a.attrelid = 'public.seed_chunk'::regclass and a.attname = 'chunk')]), 'seed_chunk_chunk_key', '(AC-T63-3) (TC-8) seed_chunk_chunk_key is still the unique on chunk');
select is((select count(*)::int from pg_constraint where conrelid = 'public.seed_chunk'::regclass and conname = 'seed_chunk_chunk_key_nonempty_check' and contype = 'c'), 1, '(AC-T63-3) (TC-8) seed_chunk_chunk_key_nonempty_check exists');

-- (TC-7) card behaviour
select is((select chunk_key from public.card where id = 'a6300000-0000-4000-8000-0000000000c1'), 'move the needle', '(AC-T63-2) (TC-7) an insert without chunk_key gets the generated key');
select throws_ok($$insert into public.card (user_id, chunk, source_type, chunk_key) values ('a6300000-0000-4000-8000-000000000001', 'with key', 'manual', 'with key')$$, '428C9', null, '(AC-T63-2) (TC-7) an insert that supplies chunk_key is refused');
select throws_ok($$insert into public.card (user_id, chunk, source_type) values ('a6300000-0000-4000-8000-000000000001', 'Move-the Needle!', 'manual')$$, '23505', 'duplicate key value violates unique constraint "card_user_id_chunk_key_key"', '(AC-T63-2) (TC-7) the same user cannot hold the same key twice');
select results_eq($$with i as (insert into public.card (user_id, chunk, source_type) values ('a6300000-0000-4000-8000-000000000001', 'MOVE THE NEEDLE', 'manual') on conflict (user_id, chunk_key) do nothing returning 1) select count(*)::int from i$$, array[0], '(AC-T63-2) (TC-7) on conflict (user_id, chunk_key) do nothing inserts nothing');
select is((select count(distinct user_id)::int from public.card where chunk_key = 'move the needle'), 2, '(AC-T63-2) (TC-7) two users can each hold the same chunk');
select throws_ok($$insert into public.card (user_id, chunk, source_type) values ('a6300000-0000-4000-8000-000000000001', '!!!', 'manual')$$, '23514', null, '(AC-T63-2) (TC-7) an all-symbol chunk (empty key) is refused');

-- (TC-9) seed_chunk behaviour
select is((select chunk_key from public.seed_chunk where id = 'e6300000-0000-4000-8000-000000000001'), 't063 collab one', '(AC-T63-3) (TC-9) a seed insert without chunk_key gets the generated key');
select throws_ok($$insert into public.seed_chunk (chunk, meaning_zh, example_en, batch, chunk_key) values ('t063 with key', 'x', 'x', 1, 't063 with key')$$, '428C9', null, '(AC-T63-3) (TC-9) a seed insert that supplies chunk_key is refused');
select throws_ok($$insert into public.seed_chunk (chunk, meaning_zh, example_en, batch) values ('???', 'x', 'x', 1)$$, '23514', null, '(AC-T63-3) (TC-9) an all-symbol seed (empty key) is refused');
select lives_ok($$insert into public.seed_chunk (chunk, meaning_zh, example_en, batch) values ('T063 Buy-in', 'x', 'x', 1)$$, '(AC-T63-3) (TC-9) T063 Buy-in is accepted');
select throws_ok($$insert into public.seed_chunk (chunk, meaning_zh, example_en, batch) values ('t063 buy in', 'x', 'x', 1)$$, '23505', 'duplicate key value violates unique constraint "seed_chunk_norm_chunk_key_key"', '(AC-T63-3) (TC-9) a second seed with the same normalised key is refused');
select is_empty($q$select id from public.seed_chunk where chunk_key is distinct from public.card_chunk_key(chunk)$q$, '(AC-T63-3) (TC-9) every seed row has chunk_key = card_chunk_key(chunk)');
select is_empty($q$select s.id from t063_vectors t cross join jsonb_array_elements(t.v) e join public.seed_chunk s on s.chunk = e->>'input' where s.chunk_key is distinct from e->>'key'$q$, '(AC-T63-3) (TC-9) seed rows whose chunk is a vector input carry the vector key');
select cmp_ok((select count(*)::int from t063_vectors t cross join jsonb_array_elements(t.v) e join public.seed_chunk s on s.chunk = e->>'input'), '>=', 1, '(AC-T63-3) (TC-9) at least one seed row matches a vector input');

-- create_card as user A (RLS applies)
set local role authenticated;
set local request.jwt.claims to '{"sub":"a6300000-0000-4000-8000-000000000001","role":"authenticated"}';

-- (1) new via POST /cards path
-- The row is created by this very call, so the id is stashed first and compared in a later statement.
do $do$ declare v_n int; v_id uuid; v_already boolean; v_priority boolean; begin select count(*)::int, (array_agg((r.r_card).id))[1], bool_and(r.r_already_collected), bool_and((r.r_card).priority_new) into v_n, v_id, v_already, v_priority from public.create_card('a6300000-0000-4000-8000-000000000001', 'Alpha Beta', null, 'manual', null, null, null, false) r; perform set_config('t063.r1', v_n::text || ',' || v_id::text || ',' || v_already::text || ',' || v_priority::text, true); end $do$;
select is(current_setting('t063.r1'), (select '1,' || id::text || ',false,false' from public.card where user_id = 'a6300000-0000-4000-8000-000000000001' and chunk_key = 'alpha beta'), '(AC-T63-4) (TC-11) (1) a new card is created with priority_new false and already_collected false; exactly one row, id matches the table row');
do $do$ begin perform set_config('t063.s1', (select jsonb_agg(to_jsonb(c))::text from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key = 'alpha beta'), true); end $do$;
-- (2) same call again
select results_eq($$select count(*)::int, bool_and(r_already_collected), bool_and(not (r_card).priority_new), bool_and((r_card).id = (select id from public.card where user_id = 'a6300000-0000-4000-8000-000000000001' and chunk_key = 'alpha beta')) from public.create_card('a6300000-0000-4000-8000-000000000001', 'Alpha Beta', null, 'manual', null, null, null, false)$$, $$values (1, true, true, true)$$, '(AC-T63-4) (TC-11) (2) the same call returns the existing card with already_collected true');
select is((select jsonb_agg(to_jsonb(c)) from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key = 'alpha beta'), current_setting('t063.s1')::jsonb, '(AC-T63-4) (TC-11) (2) still one row and every field unchanged');

-- (3) priority_new true promotes a still-new card
select results_eq($$select count(*)::int from public.create_card('a6300000-0000-4000-8000-000000000001', 'Gamma Delta', null, 'manual', null, null, null, false)$$, array[1], '(AC-T63-4) (TC-12) (3) setup: gamma delta created');
do $do$ begin perform set_config('t063.s3', (select jsonb_agg(to_jsonb(c))::text from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key = 'gamma delta'), true); end $do$;
select results_eq($$select count(*)::int, bool_and(r_already_collected), bool_and((r_card).priority_new), bool_and((r_card).id = (select id from public.card where user_id = 'a6300000-0000-4000-8000-000000000001' and chunk_key = 'gamma delta')) from public.create_card('a6300000-0000-4000-8000-000000000001', 'gamma-delta', null, 'evening', 'ignored', 'ignored', array['x'], true)$$, $$values (1, true, true, true)$$, '(AC-T63-4) (TC-12) (3) a still-new card is promoted; already_collected true');
select is((select jsonb_agg(to_jsonb(c)) from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key = 'gamma delta'), jsonb_build_array((current_setting('t063.s3')::jsonb -> 0) || '{"priority_new": true}'::jsonb), '(AC-T63-4) (TC-12) (3) only priority_new changed');

-- (4) Learning / Reviewing / Mastered keep every field
do $do$ begin perform set_config('t063.s4a', (select jsonb_agg(to_jsonb(c))::text from public.card c where c.id = 'a6300000-0000-4000-8000-0000000000d1'), true); end $do$;
select results_eq($$select count(*)::int, bool_and(r_already_collected), bool_and(not (r_card).priority_new) from public.create_card('a6300000-0000-4000-8000-000000000001', 'learn one', null, 'evening', null, null, null, true)$$, $$values (1, true, true)$$, '(AC-T63-4) (TC-12) (4) a learning card is returned as already collected');
select is((select jsonb_agg(to_jsonb(c)) from public.card c where c.id = 'a6300000-0000-4000-8000-0000000000d1'), current_setting('t063.s4a')::jsonb, '(AC-T63-4) (TC-12) (4) the learning card is unchanged (priority_new included)');
do $do$ begin perform set_config('t063.s4b', (select jsonb_agg(to_jsonb(c))::text from public.card c where c.id = 'a6300000-0000-4000-8000-0000000000d2'), true); end $do$;
select results_eq($$select count(*)::int, bool_and(r_already_collected), bool_and(not (r_card).priority_new) from public.create_card('a6300000-0000-4000-8000-000000000001', 'review one', null, 'evening', null, null, null, true)$$, $$values (1, true, true)$$, '(AC-T63-4) (TC-12) (4) a reviewing card is returned as already collected');
select is((select jsonb_agg(to_jsonb(c)) from public.card c where c.id = 'a6300000-0000-4000-8000-0000000000d2'), current_setting('t063.s4b')::jsonb, '(AC-T63-4) (TC-12) (4) the reviewing card is unchanged (priority_new included)');
do $do$ begin perform set_config('t063.s4c', (select jsonb_agg(to_jsonb(c))::text from public.card c where c.id = 'a6300000-0000-4000-8000-0000000000d3'), true); end $do$;
select results_eq($$select count(*)::int, bool_and(r_already_collected), bool_and(not (r_card).priority_new) from public.create_card('a6300000-0000-4000-8000-000000000001', 'master one', null, 'evening', null, null, null, true)$$, $$values (1, true, true)$$, '(AC-T63-4) (TC-12) (4) a mastered card is returned as already collected');
select is((select jsonb_agg(to_jsonb(c)) from public.card c where c.id = 'a6300000-0000-4000-8000-0000000000d3'), current_setting('t063.s4c')::jsonb, '(AC-T63-4) (TC-12) (4) the mastered card is unchanged (priority_new included)');

-- (5) priority_new never goes back to false (gamma delta is true now)
select results_eq($$select count(*)::int, bool_and(r_already_collected), bool_and((r_card).priority_new) from public.create_card('a6300000-0000-4000-8000-000000000001', 'Gamma Delta', null, 'manual', null, null, null, false)$$, $$values (1, true, true)$$, '(AC-T63-4) (TC-11) (5) a false call leaves priority_new true');
select is((select (to_jsonb(c) ->> 'priority_new')::boolean from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key = 'gamma delta'), true, '(AC-T63-4) (TC-11) (5) the stored priority_new is still true');

-- (6) Collected but already shown at noon (due_date set): nothing is updated
do $do$ begin perform set_config('t063.s6', (select jsonb_agg(to_jsonb(c))::text from public.card c where c.id = 'a6300000-0000-4000-8000-0000000000d4'), true); end $do$;
select results_eq($$select count(*)::int, bool_and(r_already_collected), bool_and(not (r_card).priority_new) from public.create_card('a6300000-0000-4000-8000-000000000001', 'due one', null, 'evening', null, null, null, true)$$, $$values (1, true, true)$$, '(AC-T63-4) (TC-12) (6) a collected card with a due_date keeps priority_new false');
select is((select jsonb_agg(to_jsonb(c)) from public.card c where c.id = 'a6300000-0000-4000-8000-0000000000d4'), current_setting('t063.s6')::jsonb, '(AC-T63-4) (TC-12) (6) the card with a due_date is unchanged');

-- (7) new with priority_new true (upgrade path)
select results_eq($$select count(*)::int, bool_and(not r_already_collected), bool_and((r_card).priority_new) from public.create_card('a6300000-0000-4000-8000-000000000001', 'Seven New', null, 'evening', null, null, null, true)$$, $$values (1, true, true)$$, '(AC-T63-4) (TC-12) (7) a new upgrade card has priority_new true');

-- (8) null priority_new
select throws_ok($$select * from public.create_card('a6300000-0000-4000-8000-000000000001', 'Eight Null', null, 'manual', null, null, null, null)$$, '22004', 'create_card: p_priority_new must not be null', '(AC-T63-4) (TC-13) (8) p_priority_new null is refused');
select is_empty($$select id from public.card where chunk_key = 'eight null'$$, '(AC-T63-4) (TC-13) (8) nothing was inserted');

-- (9) null synonyms
select results_eq($$select (r_card).synonyms from public.create_card('a6300000-0000-4000-8000-000000000001', 'Nine Syn', null, 'manual', null, null, null, false)$$, $$values ('{}'::text[])$$, '(AC-T63-4) (TC-11) (9) null synonyms are stored as an empty array');

-- RLS: another user's p_user_id
select throws_ok($$select * from public.create_card('b6300000-0000-4000-8000-000000000002', 'Not Mine', null, 'manual', null, null, null, false)$$, '42501', null, '(AC-T63-4) (TC-13) RLS refuses create_card for another user_id');

-- (11)-(12) news without an original sentence
select throws_ok($$select * from public.create_card('a6300000-0000-4000-8000-000000000001', 'News Null', null, 'news', null, null, null, false)$$, '22023', 'create_card: source_sentence is required when source_type is news', '(AC-T63-5) (TC-14) (11) news with a null sentence is refused');
select is_empty($$select id from public.card where chunk_key = 'news null'$$, '(AC-T63-5) (TC-14) (11) nothing was inserted');
select throws_ok($$select * from public.create_card('a6300000-0000-4000-8000-000000000001', 'News Empty', '', 'news', null, null, null, false)$$, '22023', 'create_card: source_sentence is required when source_type is news', '(AC-T63-5) (TC-14) (12) news with an empty sentence is refused');
select is_empty($$select id from public.card where chunk_key = 'news empty'$$, '(AC-T63-5) (TC-14) (12) nothing was inserted');

-- (13)-(14) news with a sentence, manual without one
select results_eq($$select (r_card).source_sentence, r_already_collected from public.create_card('a6300000-0000-4000-8000-000000000001', 'News Ok', 'The team will take ownership.', 'news', null, null, null, false)$$, $$values ('The team will take ownership.'::text, false)$$, '(AC-T63-5) (TC-15) (13) news with a sentence is stored verbatim');
select results_eq($$select (r_card).source_sentence is null, r_already_collected from public.create_card('a6300000-0000-4000-8000-000000000001', 'Manual No Sentence', null, 'manual', null, null, null, false)$$, $$values (true, false)$$, '(AC-T63-5) (TC-15) (14) manual without a sentence succeeds');

-- (15) the check runs before the conflict handling
do $do$ begin perform set_config('t063.s15', (select jsonb_agg(to_jsonb(c))::text from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key = 'fifteen key'), true); end $do$;
select throws_ok($$select * from public.create_card('a6300000-0000-4000-8000-000000000001', 'Fifteen Key', null, 'news', null, null, null, true)$$, '22023', 'create_card: source_sentence is required when source_type is news', '(AC-T63-5) (TC-14) (15) news with a null sentence on an existing key is refused');
select is((select jsonb_agg(to_jsonb(c)) from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key = 'fifteen key'), current_setting('t063.s15')::jsonb, '(AC-T63-5) (TC-14) (15) the existing row is unchanged (priority_new not promoted)');

-- (16) a sentence of spaces counts as a value and is not trimmed
select results_eq($$select (r_card).source_sentence, r_already_collected from public.create_card('a6300000-0000-4000-8000-000000000001', 'News Spaces', '   ', 'news', null, null, null, false)$$, $$values ('   '::text, false)$$, '(AC-T63-5) (TC-15) (16) a three-space sentence is stored as is');

reset role;

-- (TC-16) seed slot contract (ARCHITECTURE §4.4, §4.13.1, §4.22.6)
select results_eq($$select s.chunk from public.seed_chunk s where s.id in ('e6300000-0000-4000-8000-000000000001', 'e6300000-0000-4000-8000-000000000002', 'e6300000-0000-4000-8000-000000000003') and not exists (select 1 from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key = s.chunk_key)$$, $$values ('T063 Collab Three'::text)$$, '(AC-T63-6) (TC-16) seeds taken by a manual card or a seed card are excluded');
select is((select count(*)::int from public.seed_chunk s where not exists (select 1 from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key = s.chunk_key)), (select count(*)::int from public.seed_chunk) - (select count(distinct c.chunk_key)::int from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key in (select chunk_key from public.seed_chunk)), '(AC-T63-6) (TC-16) seed_remaining equals the seed total minus the distinct occupied keys');
select is((select count(*)::int from public.seed_chunk s where s.id in ('e6300000-0000-4000-8000-000000000001', 'e6300000-0000-4000-8000-000000000002', 'e6300000-0000-4000-8000-000000000003') and not exists (select 1 from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.seed_chunk_id = s.id)) - (select count(*)::int from public.seed_chunk s where s.id in ('e6300000-0000-4000-8000-000000000001', 'e6300000-0000-4000-8000-000000000002', 'e6300000-0000-4000-8000-000000000003') and not exists (select 1 from public.card c where c.user_id = 'a6300000-0000-4000-8000-000000000001' and c.chunk_key = s.chunk_key)), 1, '(AC-T63-6) (TC-16) over the three fixture seeds the key-based count is one lower than the seed_chunk_id-only formula');

select * from finish();
rollback;
