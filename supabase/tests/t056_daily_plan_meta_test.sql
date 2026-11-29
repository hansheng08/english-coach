-- T-056 pgTAP: daily_plan.provider_meta / fallback_reason and their four checks (ARCHITECTURE §4.8.5).
-- Run by the CI db job (`supabase test db`); each file is one transaction. Not runnable locally (no database).
begin;
select plan(12);

insert into auth.users (id, email) values ('a0000000-0000-4000-8000-0000000000f6', 't056-user@example.com');
delete from public.news_source;
insert into public.news_source (id, name, feed_url, category, priority, fetch_mode) values
  ('e0000000-0000-4000-8000-0000000000f6', 'Example AI', 'https://news.example.com/t056/feed/', 'ai', 1, 'rss_full');
insert into public.news_article (id, user_id, source_id, category, original_url, original_sha256, title, published_at, rewritten_text, chunks, sentences) values
  ('a0000000-0000-4000-8000-0000000000f7', 'a0000000-0000-4000-8000-0000000000f6', 'e0000000-0000-4000-8000-0000000000f6', 'ai', 'https://news.example.com/t056/1', repeat('d', 64), 'Article', '2026-11-28 05:00+08', 'Rewritten.', '[{},{},{},{},{}]', '[]');

-- (TC-3) accepted rows
select lives_ok(
  $$insert into public.daily_plan (user_id, plan_date, planned_category, actual_category, article_id, status)
    values ('a0000000-0000-4000-8000-0000000000f6', '2026-12-01', 'ai', 'ai', 'a0000000-0000-4000-8000-0000000000f7', 'ready')$$,
  '(AC-T56-2) (TC-3) a ready row with both columns null is accepted');
select lives_ok(
  $$insert into public.daily_plan (user_id, plan_date, planned_category, actual_category, article_id, status, is_fallback_article, provider_meta, fallback_reason)
    values ('a0000000-0000-4000-8000-0000000000f6', '2026-12-02', 'ai', 'ai', 'a0000000-0000-4000-8000-0000000000f7', 'ready', true,
      '{"llm_provider":"gemini","llm_model":"gemini-2.5-flash","tts_provider":null,"tts_voice":null}'::jsonb,
      '{"step":"news","error":{"kind":"unavailable","message":"x","retryable":true},"timeout_sec":null,"failed_at":"2026-12-02T05:00:00+08:00"}'::jsonb)$$,
  '(AC-T56-2) (TC-3) a ready fallback row with both columns as objects is accepted');
select lives_ok(
  $$insert into public.daily_plan (user_id, plan_date, planned_category, status)
    values ('a0000000-0000-4000-8000-0000000000f6', '2026-12-03', 'ai', 'pending')$$,
  '(AC-T56-2) (TC-3) a pending row with both columns null is accepted');
select lives_ok(
  $$insert into public.daily_plan (user_id, plan_date, planned_category, status, error, failure)
    values ('a0000000-0000-4000-8000-0000000000f6', '2026-12-04', 'ai', 'failed', 'news_unavailable', '{"step":"news"}'::jsonb)$$,
  '(AC-T56-2) (TC-3) a failed row with both columns null is accepted');

-- (TC-4) check 1: provider_meta must be an object
select throws_ok(
  $$update public.daily_plan set provider_meta = '[]'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f6' and plan_date = '2026-12-01'$$,
  '23514', null, '(AC-T56-2) (TC-4) provider_meta as an array is rejected');
select throws_ok(
  $$update public.daily_plan set provider_meta = '"x"'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f6' and plan_date = '2026-12-01'$$,
  '23514', null, '(AC-T56-2) (TC-4) provider_meta as a string is rejected');

-- (TC-4) check 2: fallback_reason must be an object (the row is a fallback article, so check 4 passes)
select throws_ok(
  $$update public.daily_plan set fallback_reason = '[]'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f6' and plan_date = '2026-12-02'$$,
  '23514', null, '(AC-T56-2) (TC-4) fallback_reason as an array is rejected');

-- (TC-4) check 3: only a ready row may carry values
select throws_ok(
  $$update public.daily_plan set provider_meta = '{}'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f6' and plan_date = '2026-12-03'$$,
  '23514', null, '(AC-T56-2) (TC-4) a pending row with provider_meta is rejected');
select throws_ok(
  $$update public.daily_plan set is_fallback_article = true, fallback_reason = '{}'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f6' and plan_date = '2026-12-03'$$,
  '23514', null, '(AC-T56-2) (TC-4) a pending row with fallback_reason is rejected');
select throws_ok(
  $$update public.daily_plan set provider_meta = '{}'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f6' and plan_date = '2026-12-04'$$,
  '23514', null, '(AC-T56-2) (TC-4) a failed row with provider_meta is rejected');
select throws_ok(
  $$update public.daily_plan set is_fallback_article = true, fallback_reason = '{}'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f6' and plan_date = '2026-12-04'$$,
  '23514', null, '(AC-T56-2) (TC-4) a failed row with fallback_reason is rejected');

-- (TC-4) check 4: fallback_reason needs is_fallback_article
select throws_ok(
  $$update public.daily_plan set fallback_reason = '{}'::jsonb
    where user_id = 'a0000000-0000-4000-8000-0000000000f6' and plan_date = '2026-12-01'$$,
  '23514', null, '(AC-T56-2) (TC-4) fallback_reason with is_fallback_article false is rejected');

select * from finish();
rollback;
