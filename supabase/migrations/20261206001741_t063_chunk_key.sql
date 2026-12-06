-- T-063 (ARCHITECTURE §4.22, ADR-022): duplicate collection guard.
-- Order: function -> card column -> seed_chunk column -> four constraints -> create_card.
-- No card de-duplication step (TechLead decision 1, §4.22.9 case A): SRE checks both tables for duplicates before applying.

-- 1. Authoritative normalisation (§4.22.3). Whitespace set W and in-word set K are spelled out by code point;
--    no \s, no [[:space:]], no lower() (they depend on locale / collation).
create function public.card_chunk_key(p_chunk text) returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $$
  select coalesce(string_agg(t.w, ' ' order by t.n), '')
  from (
    select
      regexp_replace(regexp_replace(s.w, '^[^a-z0-9'']+', ''), '[^a-z0-9'']+$', '') as w,
      s.n
    from regexp_split_to_table(
      translate(replace(p_chunk, '-', ' '), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'),
      '[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
    ) with ordinality as s(w, n)
  ) t
  where t.w <> ''
$$;
revoke all on function public.card_chunk_key(text) from public, anon;
grant execute on function public.card_chunk_key(text) to authenticated, service_role;

-- 2. card.chunk_key (database generated; never written by a client or server).
alter table public.card
  add column chunk_key text generated always as (public.card_chunk_key(chunk)) stored not null;

-- 3. seed_chunk.chunk_key (existing seed rows get their key computed automatically; no backfill).
alter table public.seed_chunk
  add column chunk_key text generated always as (public.card_chunk_key(chunk)) stored not null;

-- 5. Constraints (seed_chunk_chunk_key is the older unique on seed_chunk.chunk and stays untouched).
alter table public.card
  add constraint card_user_id_chunk_key_key unique (user_id, chunk_key),
  add constraint card_chunk_key_nonempty_check check (chunk_key <> '');
alter table public.seed_chunk
  add constraint seed_chunk_norm_chunk_key_key unique (chunk_key),
  add constraint seed_chunk_chunk_key_nonempty_check check (chunk_key <> '');

-- 6. create_card: insert, or return the existing card (optionally promoting a still-new card to priority_new).
create function public.create_card(
  p_user_id uuid,
  p_chunk text,
  p_source_sentence text,
  p_source_type text,
  p_meaning_zh text,
  p_example_en text,
  p_synonyms text[],
  p_priority_new boolean
) returns table (r_card public.card, r_already_collected boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_card public.card;
  v_attempt integer;
begin
  if p_priority_new is null then
    raise exception 'create_card: p_priority_new must not be null' using errcode = '22004';
  end if;
  if p_source_type = 'news' and (p_source_sentence is null or p_source_sentence = '') then
    raise exception 'create_card: source_sentence is required when source_type is news' using errcode = '22023';
  end if;

  for v_attempt in 1..2 loop
    insert into public.card (user_id, chunk, source_sentence, source_type, meaning_zh, example_en, synonyms, priority_new)
    values (p_user_id, p_chunk, p_source_sentence, p_source_type, p_meaning_zh, p_example_en, coalesce(p_synonyms, '{}'), p_priority_new)
    on conflict (user_id, chunk_key) do nothing
    returning * into v_card;
    if found then
      return query select v_card, false;
      return;
    end if;

    if p_priority_new then
      update public.card c
      set priority_new = true
      where c.user_id = p_user_id
        and c.chunk_key = public.card_chunk_key(p_chunk)
        and c.state = 'collected'
        and c.due_date is null;
    end if;

    select * into v_card
    from public.card c
    where c.user_id = p_user_id
      and c.chunk_key = public.card_chunk_key(p_chunk);
    if found then
      return query select v_card, true;
      return;
    end if;
  end loop;

  raise exception 'create_card: could not insert or read back the card';
end;
$$;
revoke all on function public.create_card(uuid, text, text, text, text, text, text[], boolean) from public, anon;
grant execute on function public.create_card(uuid, text, text, text, text, text, text[], boolean) to authenticated, service_role;
