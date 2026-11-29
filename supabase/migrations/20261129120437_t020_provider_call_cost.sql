-- T-020 migration: provider_call cost columns (ARCHITECTURE §4.15.6) and write_profile_settings() (§4.15.2 rule 7).

alter table public.provider_call
  add column cost_ntd integer not null default 0 constraint provider_call_cost_ntd_check check (cost_ntd >= 0),
  add column input_tokens integer constraint provider_call_input_tokens_check check (input_tokens is null or input_tokens >= 0),
  add column output_tokens integer constraint provider_call_output_tokens_check check (output_tokens is null or output_tokens >= 0);

-- Column-level INSERT grants are additive; the list below mirrors PROVIDER_CALL_COLUMNS in _shared/db/provider-call.ts.
grant insert (cost_ntd, input_tokens, output_tokens) on table public.provider_call to authenticated;

-- POST /settings write: `settings || p_settings` keeps paid_consent_at / monthly_paid_cap_ntd (the caller never sends them),
-- so profile_paid_consent_guard() sees them unchanged. security invoker: RLS and the guard apply as the signed-in user.
create function public.write_profile_settings(p_settings jsonb, p_slot_start jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.profile
     set settings = settings || (p_settings - 'paid_consent_at' - 'monthly_paid_cap_ntd'),
         slot_start = coalesce(p_slot_start, slot_start)
   where user_id = (select auth.uid());
$$;
revoke all on function public.write_profile_settings(jsonb, jsonb) from public, anon;
grant execute on function public.write_profile_settings(jsonb, jsonb) to authenticated;
