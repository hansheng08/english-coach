-- T-069: a new auth.users account has no public.profile row, so the two profile writers updated 0 rows and still succeeded.
-- Both functions now create the row when it is missing; existing-row behaviour, grants and security invoker are unchanged.

-- write_profile_settings: insert own row (RLS profile_insert_own), or merge exactly as before when it exists.
-- No row is created when auth.uid() is null. The insert never carries the paid keys, so profile_paid_consent_guard() passes.
create or replace function public.write_profile_settings(p_settings jsonb, p_slot_start jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.profile as p (user_id, settings, slot_start)
  select (select auth.uid()),
         p_settings - 'paid_consent_at' - 'monthly_paid_cap_ntd',
         coalesce(p_slot_start, '{}'::jsonb)
   where (select auth.uid()) is not null
  on conflict (user_id) do update
     set settings = p.settings || (p_settings - 'paid_consent_at' - 'monthly_paid_cap_ntd'),
         slot_start = coalesce(p_slot_start, p.slot_start);
$$;
revoke all on function public.write_profile_settings(jsonb, jsonb) from public, anon;
grant execute on function public.write_profile_settings(jsonb, jsonb) to authenticated;

-- set_paid_consent: service_role (guard allows it) creates the row when missing; withdrawal creates a row without the two keys.
-- A user_id that is not in auth.users still returns null and inserts nothing (existing T-006 test): only the FK error is caught.
create or replace function public.set_paid_consent(p_user_id uuid, p_granted boolean, p_monthly_cap_ntd integer)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_settings jsonb;
begin
  insert into public.profile as p (user_id, settings)
  values (
    p_user_id,
    case when p_granted
      then jsonb_build_object('paid_consent_at', to_jsonb(now()), 'monthly_paid_cap_ntd', p_monthly_cap_ntd)
      else '{}'::jsonb end
  )
  on conflict (user_id) do update
     set settings = case when p_granted
       then p.settings || jsonb_build_object('paid_consent_at', to_jsonb(now()), 'monthly_paid_cap_ntd', p_monthly_cap_ntd)
       else p.settings - 'paid_consent_at' - 'monthly_paid_cap_ntd' end
  returning p.settings into v_settings;
  return v_settings;
exception
  when foreign_key_violation then
    return null;
end;
$$;
revoke all on function public.set_paid_consent(uuid, boolean, integer) from public, anon, authenticated;
grant execute on function public.set_paid_consent(uuid, boolean, integer) to service_role;
