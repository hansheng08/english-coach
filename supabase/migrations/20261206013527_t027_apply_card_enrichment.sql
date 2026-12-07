-- T-027a: apply_card_enrichment (ARCHITECTURE §4.17). Fills only the empty fields of one card; never overwrites.
-- Callers: POST /cards/:id/enrich (authenticated) and daily-prep (service_role, T-025b).
-- security invoker: authenticated callers stay under card RLS; the where clause is the only guard for service_role.
create function public.apply_card_enrichment(
  p_user_id uuid,
  p_card_id uuid,
  p_example_en text,
  p_meaning_zh text,
  p_synonyms text[],
  p_generated_by text
) returns public.card
language sql
security invoker
set search_path = ''
as $$
  update public.card c
  set example_en = coalesce(c.example_en, p_example_en),
      meaning_zh = coalesce(c.meaning_zh, p_meaning_zh),
      synonyms = case when cardinality(c.synonyms) = 0 then coalesce(p_synonyms, '{}') else c.synonyms end,
      generated_by = coalesce(c.generated_by, p_generated_by)
  where c.id = p_card_id and c.user_id = p_user_id
  returning c.*;
$$;

revoke all on function public.apply_card_enrichment(uuid, uuid, text, text, text[], text) from public, anon;
grant execute on function public.apply_card_enrichment(uuid, uuid, text, text, text[], text) to authenticated, service_role;
