-- T-056: daily_plan.provider_meta and daily_plan.fallback_reason (ARCHITECTURE §4.8.5).
-- Both are nullable jsonb, written by the same update that completes a plan (§4.13.2). Existing rows are not backfilled.
-- No new grant: daily_plan already has a table-wide grant select, insert, update (T-005).

alter table public.daily_plan
  add column provider_meta jsonb,
  add column fallback_reason jsonb;

alter table public.daily_plan
  add constraint daily_plan_provider_meta_check
    check (provider_meta is null or jsonb_typeof(provider_meta) = 'object'),
  add constraint daily_plan_fallback_reason_check
    check (fallback_reason is null or jsonb_typeof(fallback_reason) = 'object'),
  add constraint daily_plan_meta_status_check
    check (status = 'ready' or (provider_meta is null and fallback_reason is null)),
  add constraint daily_plan_fallback_reason_article_check
    check (fallback_reason is null or is_fallback_article);
