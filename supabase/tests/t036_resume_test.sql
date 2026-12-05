-- T-036 pgTAP: `resume` bucket and Storage RLS (ARCHITECTURE §4.12.1), resume.file_name / pii_removed (§4.21), replace_resume() (§4.9 point 4).
-- Run by the CI db job (`supabase test db`); each file is one transaction.
begin;
select plan(27);

insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-000000000036', 't036-user-a@example.com'),
  ('b0000000-0000-4000-8000-000000000037', 't036-user-b@example.com');
insert into public.profile (user_id) values
  ('a0000000-0000-4000-8000-000000000036'),
  ('b0000000-0000-4000-8000-000000000037');

-- fixture: user A already has a resume (a.pdf, all-zero counts) and 16 questions; user B has an object in its own folder.
insert into public.resume (user_id, storage_path, file_name, pii_removed, redacted_text) values
  ('a0000000-0000-4000-8000-000000000036', 'a0000000-0000-4000-8000-000000000036/resume/old.pdf', 'a.pdf',
   '{"phone":0,"email":0,"address":0}', 'old redacted text');
insert into public.question (user_id, resume_id, source, category, text, cited_experience)
  select 'a0000000-0000-4000-8000-000000000036', 'a0000000-0000-4000-8000-000000000036', 'resume', 'intro',
         'Old question number ' || g, 'Old experience'
  from generate_series(1, 16) as g;
insert into storage.objects (bucket_id, name) values
  ('resume', 'b0000000-0000-4000-8000-000000000037/resume/theirs.pdf');

-- Static (AC-T36-6): bucket, columns, function.
select is((select count(*)::int from storage.buckets where id = 'resume'), 1, '(AC-T36-6) (TC-8) resume bucket exists');
select is((select public from storage.buckets where id = 'resume'), false, '(AC-T36-6) (TC-8) resume bucket is private');
select is((select file_size_limit from storage.buckets where id = 'resume'), 10485760::bigint, '(AC-T36-6) (TC-8) resume bucket limit is 10 MB');
select has_column('public', 'resume', 'file_name', '(AC-T36-4) (TC-5) resume.file_name exists');
select has_column('public', 'resume', 'pii_removed', '(AC-T36-4) (TC-5) resume.pii_removed exists');
select has_function('public', 'replace_resume', '(AC-T36-4) (TC-5) replace_resume exists');
select is(
  (select prosecdef from pg_proc where proname = 'replace_resume' and pronamespace = 'public'::regnamespace),
  false, '(AC-T36-4) (TC-5) replace_resume is security invoker');
select ok(
  not has_function_privilege('anon', 'public.replace_resume(text, text, jsonb, text, jsonb)', 'execute'),
  '(AC-T36-4) (TC-5) anon cannot execute replace_resume');
select ok(
  has_function_privilege('authenticated', 'public.replace_resume(text, text, jsonb, text, jsonb)', 'execute'),
  '(AC-T36-4) (TC-5) authenticated can execute replace_resume');

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-8000-000000000036","role":"authenticated"}';

-- TC-5: first call replaces everything.
select lives_ok(
  $$select public.replace_resume(
      'a0000000-0000-4000-8000-000000000036/resume/new.docx', 'b.docx', '{"phone":2,"email":1,"address":0}', 'new redacted text',
      (select jsonb_agg(jsonb_build_object('category', case when g <= 5 then 'intro' when g <= 10 then 'behavioral' else 'technical' end,
                                           'text', 'New question number ' || g, 'cited_experience', 'New experience ' || g))
         from generate_series(1, 15) as g))$$,
  '(AC-T36-4) (TC-5) first replace_resume succeeds');
select results_eq(
  $$select count(*)::int from public.question where user_id = 'a0000000-0000-4000-8000-000000000036' and source = 'resume' and retired and text like 'Old %'$$,
  array[16], '(AC-T36-4) (TC-5) all 16 old questions are retired');
select results_eq(
  $$select count(*)::int from public.question where user_id = 'a0000000-0000-4000-8000-000000000036' and source = 'resume' and not retired$$,
  array[15], '(AC-T36-4) (TC-5) 15 new questions are active');
select results_eq(
  $$select file_name, pii_removed, storage_path from public.resume where user_id = 'a0000000-0000-4000-8000-000000000036'$$,
  $$values ('b.docx'::text, '{"phone":2,"email":1,"address":0}'::jsonb, 'a0000000-0000-4000-8000-000000000036/resume/new.docx'::text)$$,
  '(AC-T36-4) (TC-5) the resume row holds the new file name, counts and path');
select results_eq(
  $$select cardinality(public.replace_resume(
      'a0000000-0000-4000-8000-000000000036/resume/third.pdf', 'c.pdf', '{"phone":0,"email":0,"address":0}', 'third text',
      (select jsonb_agg(jsonb_build_object('category', 'intro', 'text', 'Third question number ' || g, 'cited_experience', 'x'))
         from generate_series(1, 3) as g)))$$,
  array[3], '(AC-T36-4) (TC-5) replace_resume returns one id per question');

-- Second call with a bad category on the 3rd question: the whole call rolls back, state equals the state after the previous call.
select throws_ok(
  $$select public.replace_resume(
      'a0000000-0000-4000-8000-000000000036/resume/fail.pdf', 'd.pdf', '{"phone":9,"email":9,"address":9}', 'failing text',
      jsonb_build_array(
        jsonb_build_object('category', 'intro', 'text', 'Fail question one', 'cited_experience', 'x'),
        jsonb_build_object('category', 'intro', 'text', 'Fail question two', 'cited_experience', 'x'),
        jsonb_build_object('category', 'nonsense', 'text', 'Fail question three', 'cited_experience', 'x')))$$,
  '23514', null, '(AC-T36-4) (TC-5) an invalid category fails the whole call');
select results_eq(
  $$select file_name, storage_path from public.resume where user_id = 'a0000000-0000-4000-8000-000000000036'$$,
  $$values ('c.pdf'::text, 'a0000000-0000-4000-8000-000000000036/resume/third.pdf'::text)$$,
  '(AC-T36-4) (TC-5) the resume row is unchanged after the failed call');
select results_eq(
  $$select count(*)::int from public.question where user_id = 'a0000000-0000-4000-8000-000000000036' and source = 'resume' and not retired$$,
  array[3], '(AC-T36-4) (TC-5) the active questions are unchanged after the failed call');
select results_eq(
  $$select count(*)::int from public.question where user_id = 'a0000000-0000-4000-8000-000000000036' and text like 'Fail %'$$,
  array[0], '(AC-T36-4) (TC-5) no question of the failed call was written');

-- TC-8: Storage RLS.
select lives_ok(
  $$insert into storage.objects (bucket_id, name) values ('resume', 'a0000000-0000-4000-8000-000000000036/resume/mine.pdf')$$,
  '(AC-T36-6) (TC-8) the owner can insert into own folder');
select results_eq(
  $$select count(*)::int from storage.objects where bucket_id = 'resume' and name = 'a0000000-0000-4000-8000-000000000036/resume/mine.pdf'$$,
  array[1], '(AC-T36-6) (TC-8) the owner can read own object');
select results_eq(
  $$select count(*)::int from storage.objects where bucket_id = 'resume' and name like 'b0000000-%'$$,
  array[0], '(AC-T36-6) (TC-8) the owner cannot read another user''s object');
select throws_ok(
  $$insert into storage.objects (bucket_id, name) values ('resume', 'b0000000-0000-4000-8000-000000000037/resume/planted.pdf')$$,
  '42501', null, '(AC-T36-6) (TC-8) the owner cannot insert into another user''s folder');
update storage.objects set name = 'a0000000-0000-4000-8000-000000000036/resume/renamed.pdf'
  where bucket_id = 'resume' and name = 'a0000000-0000-4000-8000-000000000036/resume/mine.pdf';
select results_eq(
  $$select count(*)::int from storage.objects where bucket_id = 'resume' and name = 'a0000000-0000-4000-8000-000000000036/resume/mine.pdf'$$,
  array[1], '(AC-T36-6) (TC-8) the owner cannot update own object');

-- Storage blocks direct DELETE on storage.objects (the Storage API does the deleting), so the delete rule is checked in the catalog.
select is(
  (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'resume_delete_own' and cmd = 'DELETE' and roles = '{authenticated}'),
  1, '(AC-T36-6) (TC-8) the owner may delete: resume_delete_own exists for authenticated');
select ok(
  (select qual like '%resume%' and qual like '%foldername%' and qual like '%auth.uid%' from pg_policies where schemaname = 'storage' and policyname = 'resume_delete_own'),
  '(AC-T36-6) (TC-8) resume_delete_own is limited to the resume bucket and the user''s own folder');
select is(
  (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd in ('UPDATE', 'ALL') and (policyname like 'resume%' or qual like '%''resume''%')),
  0, '(AC-T36-6) (TC-8) no policy lets anyone update or do everything on resume objects');

reset role;
select results_eq(
  $$select count(*)::int from storage.objects where bucket_id = 'resume' and name = 'b0000000-0000-4000-8000-000000000037/resume/theirs.pdf'$$,
  array[1], '(AC-T36-6) (TC-8) another user''s object was never touched');

select * from finish();
rollback;
