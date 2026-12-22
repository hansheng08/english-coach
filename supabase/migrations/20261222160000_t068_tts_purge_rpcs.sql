-- T-068: 30-day purge of the `tts` cache bucket. ARCHITECTURE §4.12.7, §4.12.6 migration spec items 2 and 3.
-- Two service_role-only RPCs used by purge-audio. No policy, bucket or schedule changes
-- (purge-audio-daily is reused; users still cannot delete `tts` objects).

-- 1. list expired tts objects (tts bucket only, created_at strictly before the cutoff)
create function public.list_expired_tts_objects(p_cutoff timestamptz, p_limit integer)
returns table(object_name text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name, o.created_at
  from storage.objects as o
  where o.bucket_id = 'tts'
    and o.created_at < p_cutoff
  order by o.created_at asc, o.name asc
  limit p_limit;
$$;

-- 2. clear shortcuts that point at objects about to be deleted.
-- daily_plan.shadow_items[*].tts_path -> null (other keys, other elements and order unchanged);
-- card.tts_path -> null. Returns the number of changed elements plus changed card rows.
create function public.clear_tts_path_refs(p_paths text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan_total integer := 0;
  v_card_count integer := 0;
begin
  with hit as (
    select d.user_id, d.plan_date,
           count(*) filter (where (e.elem ->> 'tts_path') = any(p_paths)) as n
    from public.daily_plan as d,
         jsonb_array_elements(d.shadow_items) with ordinality as e(elem, ord)
    where jsonb_typeof(d.shadow_items) = 'array'
    group by d.user_id, d.plan_date
    having count(*) filter (where (e.elem ->> 'tts_path') = any(p_paths)) > 0
  ),
  upd as (
    update public.daily_plan as d
    set shadow_items = (
      select jsonb_agg(
               case when (e.elem ->> 'tts_path') = any(p_paths)
                    then jsonb_set(e.elem, '{tts_path}', 'null'::jsonb)
                    else e.elem end
               order by e.ord)
      from jsonb_array_elements(d.shadow_items) with ordinality as e(elem, ord)
    )
    from hit
    where d.user_id = hit.user_id and d.plan_date = hit.plan_date
    returning hit.n
  )
  select coalesce(sum(n), 0)::integer into v_plan_total from upd;

  update public.card as c
  set tts_path = null
  where c.tts_path = any(p_paths);
  get diagnostics v_card_count = row_count;

  return v_plan_total + v_card_count;
end;
$$;

revoke all on function public.list_expired_tts_objects(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.list_expired_tts_objects(timestamptz, integer) to service_role;
revoke all on function public.clear_tts_path_refs(text[]) from public, anon, authenticated;
grant execute on function public.clear_tts_path_refs(text[]) to service_role;
