-- T-027a pgTAP: public.apply_card_enrichment (ARCHITECTURE §4.17).
-- Run by the CI db job (`supabase test db`); each file is one transaction.
begin;
select plan(18);

insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-000000000027', 't027-user-a@example.com'),
  ('b0000000-0000-4000-8000-000000000028', 't027-user-b@example.com');
insert into public.profile (user_id) values
  ('a0000000-0000-4000-8000-000000000027'),
  ('b0000000-0000-4000-8000-000000000028');
insert into public.card (id, user_id, chunk, source_type, meaning_zh, example_en, synonyms, generated_by) values
  ('a0000000-0000-4000-8000-0000000027c1', 'a0000000-0000-4000-8000-000000000027', 'chunk one', 'manual', null, null, '{}', null),
  ('a0000000-0000-4000-8000-0000000027c2', 'a0000000-0000-4000-8000-000000000027', 'chunk two', 'manual', 'kept meaning', null, '{}', null),
  ('a0000000-0000-4000-8000-0000000027c3', 'a0000000-0000-4000-8000-000000000027', 'chunk three', 'manual', 'full meaning', 'full example', '{x}', 'old-model'),
  ('a0000000-0000-4000-8000-0000000027c4', 'a0000000-0000-4000-8000-000000000027', 'chunk four', 'manual', '', '', '{}', null),
  ('a0000000-0000-4000-8000-0000000027c5', 'a0000000-0000-4000-8000-000000000027', 'chunk five', 'manual', null, null, '{}', null),
  ('a0000000-0000-4000-8000-0000000027c7', 'a0000000-0000-4000-8000-000000000027', 'chunk seven', 'manual', null, null, '{}', null),
  ('b0000000-0000-4000-8000-0000000027c6', 'b0000000-0000-4000-8000-000000000028', 'chunk six', 'manual', null, null, '{}', null);

-- (AC-T27-8) (TC-10) privileges: anon has none, authenticated and service_role may execute, PUBLIC has none.
select function_privs_are('public', 'apply_card_enrichment', array['uuid', 'uuid', 'text', 'text', 'text[]', 'text'], 'anon', array[]::text[],
  '(AC-T27-8) (TC-10) anon has no EXECUTE on apply_card_enrichment');
select function_privs_are('public', 'apply_card_enrichment', array['uuid', 'uuid', 'text', 'text', 'text[]', 'text'], 'authenticated', array['EXECUTE'],
  '(AC-T27-8) (TC-10) authenticated has EXECUTE on apply_card_enrichment');
select function_privs_are('public', 'apply_card_enrichment', array['uuid', 'uuid', 'text', 'text', 'text[]', 'text'], 'service_role', array['EXECUTE'],
  '(AC-T27-8) (TC-10) service_role has EXECUTE on apply_card_enrichment');
select ok(
  not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = 'public.apply_card_enrichment(uuid, uuid, text, text, text[], text)'::regprocedure and a.grantee = 0
  ),
  '(AC-T27-8) (TC-10) PUBLIC has no EXECUTE on apply_card_enrichment');
select is(
  (select prosecdef from pg_proc where oid = 'public.apply_card_enrichment(uuid, uuid, text, text, text[], text)'::regprocedure),
  false, '(AC-T27-8) (TC-10) apply_card_enrichment is security invoker');

-- authenticated: own cards.
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-8000-000000000027","role":"authenticated"}';

select results_eq(
  $$select example_en, meaning_zh, synonyms, generated_by from public.apply_card_enrichment(
      'a0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-0000000027c1', 'Ex one', 'zh one', array['a', 'b'], 'model-1')$$,
  $$values ('Ex one'::text, 'zh one'::text, array['a', 'b'], 'model-1'::text)$$,
  '(AC-T27-8) (TC-10) authenticated: an all-empty own card gets every field');
select results_eq(
  $$select example_en, meaning_zh, synonyms, generated_by from public.apply_card_enrichment(
      'a0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-0000000027c2', 'Ex two', 'zh two', array['s1', 's2'], 'model-2')$$,
  $$values ('Ex two'::text, 'kept meaning'::text, array['s1', 's2'], 'model-2'::text)$$,
  '(AC-T27-8) (TC-10) authenticated: a partly filled card only gets its empty fields');
select results_eq(
  $$select example_en, meaning_zh, synonyms, generated_by from public.apply_card_enrichment(
      'a0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-0000000027c3', 'new', 'new', array['n1', 'n2'], 'new-model')$$,
  $$values ('full example'::text, 'full meaning'::text, array['x'], 'old-model'::text)$$,
  '(AC-T27-8) (TC-10) authenticated: a full card is not overwritten (generated_by too)');
select results_eq(
  $$select example_en, meaning_zh from public.apply_card_enrichment(
      'a0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-0000000027c4', 'new', 'new', array['n1', 'n2'], 'm')$$,
  $$values (''::text, ''::text)$$,
  '(AC-T27-8) (TC-10) authenticated: an existing empty string is not empty, so it is not filled');
select results_eq(
  $$select example_en, synonyms from public.apply_card_enrichment(
      'a0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-0000000027c5', 'Ex five', null, null, null)$$,
  $$values ('Ex five'::text, '{}'::text[])$$,
  '(AC-T27-8) (TC-10) authenticated: p_synonyms null keeps synonyms as the empty array');
select results_eq(
  $$select example_en, generated_by from public.apply_card_enrichment(
      'a0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-0000000027c5', null, null, null, null)$$,
  $$values ('Ex five'::text, null::text)$$,
  '(AC-T27-8) (TC-10) authenticated: all-null parameters leave the card unchanged');

-- authenticated cannot reach another user's card (RLS plus the where clause): the result is null.
select is(
  (public.apply_card_enrichment('b0000000-0000-4000-8000-000000000028', 'b0000000-0000-4000-8000-0000000027c6', 'x', 'x', array['x1', 'x2'], 'x')).id,
  null, '(AC-T27-8) (TC-10) authenticated: another user''s card returns null');
reset role;
select results_eq(
  $$select example_en, meaning_zh, generated_by from public.card where id = 'b0000000-0000-4000-8000-0000000027c6'$$,
  $$values (null::text, null::text, null::text)$$,
  '(AC-T27-8) (TC-10) the other user''s card is unchanged');

-- service_role bypasses RLS: the function's own user_id condition is the only guard.
set local role service_role;
select results_eq(
  $$select example_en, meaning_zh, synonyms from public.apply_card_enrichment(
      'a0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-0000000027c7', 'Ex seven', 'zh seven', array['q1', 'q2'], 'model-7')$$,
  $$values ('Ex seven'::text, 'zh seven'::text, array['q1', 'q2'])$$,
  '(AC-T27-8) (TC-10) service_role: an own card gets its empty fields');
select is(
  (public.apply_card_enrichment('b0000000-0000-4000-8000-000000000028', 'a0000000-0000-4000-8000-0000000027c1', 'hijack', 'hijack', array['h1', 'h2'], 'hijack')).id,
  null, '(AC-T27-8) (TC-10) service_role: another user''s p_user_id with this card returns null');
select is(
  (public.apply_card_enrichment('a0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-0000000027ff', 'x', 'x', array['x1', 'x2'], 'x')).id,
  null, '(AC-T27-8) (TC-10) service_role: a card that does not exist returns null');
reset role;
select results_eq(
  $$select example_en, generated_by from public.card where id = 'a0000000-0000-4000-8000-0000000027c1'$$,
  $$values ('Ex one'::text, 'model-1'::text)$$,
  '(AC-T27-8) (TC-10) the card touched with the wrong p_user_id is unchanged');

-- anon may not execute.
set local role anon;
select throws_ok(
  $$select public.apply_card_enrichment('a0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-0000000027c1', 'x', 'x', array['x1', 'x2'], 'x')$$,
  '42501', null, '(AC-T27-8) (TC-10) anon cannot execute apply_card_enrichment');
reset role;

select * from finish();
rollback;
