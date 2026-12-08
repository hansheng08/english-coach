-- T-025b：種子補位與剩餘張數（ARCHITECTURE §4.22.6、§4.4、§4.13.1）。只新增兩支函式，不改表、欄位、約束。
-- top_up_seed_cards：依 chunk_key 的 not exists 挑種子（batch 小的優先 → id）、不指定衝突目標的 on conflict do nothing、
--   讀不到（被併發搶先）就略過並往下一顆；一直補到插入成功 p_limit 張或沒有下一顆。
-- count_unused_seeds：同一個 not exists 公式的 count（seed_remaining）。

create or replace function public.top_up_seed_cards(p_user_id uuid, p_limit integer)
returns setof public.card
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_seed record;
  v_card public.card;
  v_done integer := 0;
begin
  if p_user_id is null then
    raise exception 'top_up_seed_cards: p_user_id must not be null' using errcode = '22004';
  end if;
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'top_up_seed_cards: p_user_id must equal auth.uid()' using errcode = '42501';
  end if;
  if p_limit is null then
    raise exception 'top_up_seed_cards: p_limit must not be null' using errcode = '22004';
  end if;
  if p_limit < 0 or p_limit > 25 then
    raise exception 'top_up_seed_cards: p_limit must be between 0 and 25' using errcode = '22023';
  end if;

  for v_seed in
    select s.id
    from public.seed_chunk s
    where not exists (
      select 1 from public.card c where c.user_id = p_user_id and c.chunk_key = s.chunk_key
    )
    order by s.batch, s.id
  loop
    exit when v_done >= p_limit;
    insert into public.card (user_id, chunk, meaning_zh, example_en, synonyms, source_type, state, seed_chunk_id)
    select p_user_id, s.chunk, s.meaning_zh, s.example_en, '{}'::text[], 'seed', 'collected', s.id
    from public.seed_chunk s
    where s.id = v_seed.id
    on conflict do nothing;

    select c.* into v_card
    from public.card c
    where c.user_id = p_user_id and c.seed_chunk_id = v_seed.id;
    if found then
      v_done := v_done + 1;
      return next v_card;
    end if;
  end loop;
  return;
end;
$$;

create or replace function public.count_unused_seeds(p_user_id uuid)
returns integer
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_user_id is null then
    raise exception 'count_unused_seeds: p_user_id must not be null' using errcode = '22004';
  end if;
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'count_unused_seeds: p_user_id must equal auth.uid()' using errcode = '42501';
  end if;
  select count(*)::integer into v_count
  from public.seed_chunk s
  where not exists (
    select 1 from public.card c where c.user_id = p_user_id and c.chunk_key = s.chunk_key
  );
  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.top_up_seed_cards(uuid, integer) from public, anon;
revoke all on function public.count_unused_seeds(uuid) from public, anon;
grant execute on function public.top_up_seed_cards(uuid, integer) to authenticated, service_role;
grant execute on function public.count_unused_seeds(uuid) to authenticated, service_role;
