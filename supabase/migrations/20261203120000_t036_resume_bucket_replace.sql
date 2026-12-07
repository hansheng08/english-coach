-- T-036: resume.file_name / resume.pii_removed (ARCHITECTURE §4.21), `resume` bucket and Storage policies (§4.12.1),
-- replace_resume() (§4.9 point 4: retire old resume questions, replace the resume row, write the new questions, one transaction).

-- 1. columns. Nothing writes `resume` before this task, so there is nothing to backfill: stop if a row exists.
do $$
begin
  if exists (select 1 from public.resume) then
    raise exception 't036: public.resume already has rows; decide how to backfill file_name and pii_removed first';
  end if;
end
$$;

-- The defaults only keep older inserts that do not know these columns (T-005, T-006 fixtures) working; the API always sends both
-- (POST /resume validates a non-empty, cleaned file name), and replace_resume writes the values of the upload.
alter table public.resume add column file_name text not null default '';
alter table public.resume add column pii_removed jsonb not null default '{"phone": 0, "email": 0, "address": 0}';
alter table public.resume add constraint resume_file_name_check check (char_length(file_name) <= 200);
alter table public.resume add constraint resume_pii_removed_check check (
  jsonb_typeof(pii_removed) = 'object'
  and (pii_removed ?& array['phone', 'email', 'address'])
  and jsonb_typeof(pii_removed -> 'phone') = 'number'
  and jsonb_typeof(pii_removed -> 'email') = 'number'
  and jsonb_typeof(pii_removed -> 'address') = 'number'
);

-- 2. bucket (private, 10 MB, no allowed_mime_types)
insert into storage.buckets (id, name, public, file_size_limit)
values ('resume', 'resume', false, 10485760)
on conflict (id) do nothing;

-- 3. Storage policies: authenticated may select/insert/delete in its own folder. No update: a new resume is a new object (§4.9 point 4).
create policy resume_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'resume' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy resume_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'resume' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy resume_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'resume' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 4. replace_resume: steps 1 and 2 of §4.9 point 4, then the new row and questions. SECURITY INVOKER: RLS applies.
-- Any failing step raises and the whole call rolls back. Returns the new question ids in the order of p_questions.
create function public.replace_resume(
  p_storage_path text, p_file_name text, p_pii_removed jsonb, p_redacted_text text, p_questions jsonb
) returns uuid[]
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_ids uuid[] := '{}';
  v_id uuid;
  v_q jsonb;
begin
  if v_user is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if p_questions is null or jsonb_typeof(p_questions) <> 'array' then
    raise exception 'p_questions must be a json array' using errcode = '22023';
  end if;

  -- 1. retire the old resume questions, 2. delete the old resume row (order matters: question_retired_check).
  update public.question set retired = true where user_id = v_user and source = 'resume' and not retired;
  delete from public.resume where user_id = v_user;

  insert into public.resume (user_id, storage_path, file_name, pii_removed, redacted_text)
    values (v_user, p_storage_path, p_file_name, p_pii_removed, p_redacted_text);

  for v_q in select e.value from jsonb_array_elements(p_questions) with ordinality as e(value, ord) order by e.ord loop
    insert into public.question (user_id, resume_id, source, category, text, cited_experience)
      values (v_user, v_user, 'resume', v_q ->> 'category', v_q ->> 'text', v_q ->> 'cited_experience')
      returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;

  return v_ids;
end;
$$;

revoke all on function public.replace_resume(text, text, jsonb, text, jsonb) from public, anon;
grant execute on function public.replace_resume(text, text, jsonb, text, jsonb) to authenticated;
