-- QA probes for T-063 (docs/tasks/T-063.md v1.0, ARCHITECTURE §4.22). Written from the ticket and ARCH text, not from the implementation.
-- Expected keys were recomputed by an independent script from §4.22.3 (none of these inputs are in the shared vector file).
begin;
select plan(37);

insert into auth.users (id, email) values
  ('a7300000-0000-4000-8000-000000000001', 'qa-t063-a@example.com'),
  ('b7300000-0000-4000-8000-000000000002', 'qa-t063-b@example.com');
insert into public.profile (user_id) values ('a7300000-0000-4000-8000-000000000001'), ('b7300000-0000-4000-8000-000000000002');
insert into public.card (user_id, chunk, source_type, due_date) values ('a7300000-0000-4000-8000-000000000001', 'qa due card', 'manual', '2026-12-20');
insert into public.card (user_id, chunk, source_type, state, correct_count, interval_step, due_date) values ('a7300000-0000-4000-8000-000000000001', 'qa learning card', 'manual', 'learning', 1, 0, '2026-12-20');
insert into public.card (user_id, chunk, source_type, state, correct_count, interval_step, due_date) values ('a7300000-0000-4000-8000-000000000001', 'qa master card', 'manual', 'reviewing', 2, 1, '2026-12-20');
update public.card set state = 'mastered', due_date = null where user_id = 'a7300000-0000-4000-8000-000000000001' and chunk = 'qa master card';

-- Boundary inputs: hard-coded expected keys.
create temp table qa_t063_bound as select * from (values
  (E'A-B_c', E'a b_c'),
  (E'tab\u0009here', E'tab here'),
  (E'\u2000\u2001\u2002 x \u200a', E'x'),
  (E'x\u2007y', E'x y'),
  (E'x\u2008y', E'x y'),
  (E'x\u2009y', E'x y'),
  (E'p\u2004q\u2005r\u2006s\u200at', E'p q r s t'),
  (E'\u000bx\u000c', E'x'),
  (E'x\u200cy', E'x\u200cy'),
  (E'x\u001cy', E'x\u001cy'),
  (E'x\u001fy', E'x\u001fy'),
  (E'''', E''''),
  (E'''''', E''''''),
  (E'''-''', E''' '''),
  (E'007 bond', E'007 bond'),
  (E'9 to 5', E'9 to 5'),
  (E'AZaz09@[`{', E'azaz09'),
  (E'a@b', E'a@b'),
  (E'a{b', E'a{b'),
  (E'a`b', E'a`b'),
  (E'a[b', E'a[b'),
  (E':9/', E'9'),
  (E'/a:', E'a'),
  (E'na\u00efve', E'na\u00efve'),
  (E'Zo\u00eb', E'zo'),
  (E'e\u0301', E'e'),
  (E'a\u2010b', E'a\u2010b'),
  (E'a - b', E'a b'),
  (E'\u000d\u000a\u0009', E''),
  (E'x\u00a0\u00a0y', E'x y'),
  (E'  ', E''),
  (E'it\u2019s', E'it\u2019s'),
  (E'a\u2013b', E'a\u2013b'),
  (E'\u2022 bullet point \u2022', E'bullet point'),
  (E'C++ code', E'c code'),
  (E'wi-fi: on/off', E'wi fi on/off'),
  (E'a.b.c', E'a.b.c'),
  (E'...ellipsis...', E'ellipsis'),
  (E'Hello, World! How''s it going?', E'hello world how''s it going'),
  (E'\U0001f600', E''),
  (E'x\U0001f600y', E'x\U0001f600y'),
  (E'\U0001f600x\U0001f600 y', E'x y'),
  (E'a\u200bb c', E'a\u200bb c'),
  (E'\u200b', E''),
  (E'\ufeffx\ufeff', E'x'),
  (E'A\u3000B\u2028C\u2029D', E'a b c d'),
  (E'-', E''),
  (E'Buy-in', E'buy in'),
  (E'BUY  IN', E'buy in'),
  (E'don''t-stop', E'don''t stop')
) as b(input, key);

select ok((select count(*) from qa_t063_bound) >= 10, '(QA-T63-1) at least 10 boundary inputs');
select is_empty($q$select input from qa_t063_bound where public.card_chunk_key(input) is distinct from key$q$, '(QA-T63-1) card_chunk_key returns the hard-coded key for every boundary input');

-- Properties over deterministic generated strings: idempotent, no outer or doubled space, no ASCII upper case.
create temp table qa_t063_gen as
select g, (select coalesce(string_agg(alpha[1 + ((g * 7 + j * 13 + (g / 5) * j) % array_length(alpha, 1))], ''), '')
           from generate_series(1, g % 13) as j) as s
from generate_series(1, 3000) as g,
  lateral (select array[E'a', E'B', E'z', E'Z', E'0', E'9', E'''', E'-', E'.', E',', E'!', E' ', E' ', E'\u0009', E'\u000a', E'\u000d', E'\u000b', E'\u000c',
    E'\u00a0', E'\u0085', E'\u180e', E'\u200b', E'\u200a', E'\u2009', E'\u2000', E'\u2028', E'\u2029', E'\u202f', E'\u205f', E'\u3000', E'\ufeff', E'\u1680',
    E'\u2010', E'\u2014', E'\u2212', E'\u2019', E'\U0001F600', E'\u2060', E'\u200c', E'\uff41', E'\u001f', E'\u001c', E'\u0001', E'\u007f', E'\u0080', E'\u00e9',
    E'\u0301', E'\u2007', E'\u2008', E'x', E'Q', E'_', E'(', E')', E'"', E'`', E'~', E'/', E'\u4e2d']) as a(alpha);
select cmp_ok((select count(distinct s)::int from qa_t063_gen), '>=', 500, '(QA-T63-2) the generated set has at least 500 distinct strings');
select is_empty($q$select s from qa_t063_gen where public.card_chunk_key(public.card_chunk_key(s)) is distinct from public.card_chunk_key(s)$q$, '(QA-T63-2) card_chunk_key is idempotent');
select is_empty($q$select s from qa_t063_gen where public.card_chunk_key(s) ~ '^ | $|  '$q$, '(QA-T63-2) a key never has a leading, trailing or doubled space');
select is_empty($q$select s from qa_t063_gen where public.card_chunk_key(s) ~ '[A-Z]'$q$, '(QA-T63-2) a key never has ASCII upper case');
select is_empty($q$select s from qa_t063_gen where public.card_chunk_key(s) ~ '[\u0009-\u000d\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'$q$, '(QA-T63-2) a key has no whitespace other than a single U+0020');
select is((select public.card_chunk_key(repeat('ab-', 5000))), rtrim(repeat('ab ', 5000)), '(QA-T63-2) a 15000-character input is normalised');

-- create_card as service_role.
set local role service_role;
select results_eq($$select (r_card).chunk_key, r_already_collected from public.create_card('a7300000-0000-4000-8000-000000000001', 'QA-Svc  Path!', null, 'manual', null, null, null, false)$$, $$values ('qa svc path'::text, false)$$, '(QA-T63-3) service_role creates a card with the generated key');
select results_eq($$select (r_card).chunk, r_already_collected from public.create_card('a7300000-0000-4000-8000-000000000001', 'qa svc PATH', null, 'manual', null, null, null, false)$$, $$values ('QA-Svc  Path!'::text, true)$$, '(QA-T63-3) a spelling variant returns the first row with its original text');
reset role;
select is((select count(*)::int from public.card where user_id = 'a7300000-0000-4000-8000-000000000001' and chunk_key = 'qa svc path'), 1, '(QA-T63-3) still exactly one row for that key');

-- create_card as authenticated A.
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7300000-0000-4000-8000-000000000001","role":"authenticated"}';
select results_eq($$select (r_card).chunk, (r_card).chunk_key, r_already_collected from public.create_card('a7300000-0000-4000-8000-000000000001', 'Variant-Key One', null, 'manual', null, null, null, false)$$, $$values ('Variant-Key One'::text, 'variant key one'::text, false)$$, '(QA-T63-4) new card keeps the text as sent');
select results_eq($$select (r_card).chunk, (r_card).priority_new, r_already_collected from public.create_card('a7300000-0000-4000-8000-000000000001', '  variant   KEY one!! ', null, 'manual', null, null, null, true)$$, $$values ('Variant-Key One'::text, true, true)$$, '(QA-T63-4) a spelling variant with priority_new true promotes the still-new card and returns the original text');
select is((select count(*)::int from public.create_card('a7300000-0000-4000-8000-000000000001', 'variant key one', null, 'manual', null, null, null, false)), 1, '(QA-T63-4) every call returns exactly one row');
select results_eq($$select (r_card).priority_new from public.create_card('a7300000-0000-4000-8000-000000000001', 'variant key one', null, 'manual', null, null, null, false)$$, $$values (true)$$, '(QA-T63-4) a false call after a true call keeps priority_new true');

select results_eq($$select (r_card).priority_new, r_already_collected from public.create_card('a7300000-0000-4000-8000-000000000001', 'QA Due Card', null, 'manual', null, null, null, true)$$, $$values (false, true)$$, '(QA-T63-4) a collected card that already has a due_date is not promoted');
select results_eq($$select (r_card).priority_new, r_already_collected from public.create_card('a7300000-0000-4000-8000-000000000001', 'qa-learning  card', null, 'manual', null, null, null, true)$$, $$values (false, true)$$, '(QA-T63-4) a learning card is not promoted');

select results_eq($$select (r_card).priority_new, r_already_collected from public.create_card('a7300000-0000-4000-8000-000000000001', 'QA master  card', null, 'manual', null, null, null, true)$$, $$values (false, true)$$, '(QA-T63-4) a mastered card (due_date null) is not promoted');

-- Order of the checks: p_priority_new null (22004) comes before the news sentence check (22023).
select throws_ok($$select * from public.create_card('a7300000-0000-4000-8000-000000000001', 'qa order one', null, 'news', null, null, null, null)$$, '22004', 'create_card: p_priority_new must not be null', '(QA-T63-5) null priority_new wins over a missing news sentence');
select throws_ok($$select * from public.create_card('a7300000-0000-4000-8000-000000000001', 'qa order one', null, 'news', null, null, null, false)$$, '22023', 'create_card: source_sentence is required when source_type is news', '(QA-T63-5) a missing news sentence is refused');
select is((select count(*)::int from public.card where user_id = 'a7300000-0000-4000-8000-000000000001' and chunk_key = 'qa order one'), 0, '(QA-T63-5) neither call inserted a row');

-- Bad inputs reach the table constraints; nothing is inserted.
select throws_ok($$select * from public.create_card('a7300000-0000-4000-8000-000000000001', '!!! ---', null, 'manual', null, null, null, false)$$, '23514', null, '(QA-T63-6) an all-symbol chunk is refused by the empty-key check');
select throws_ok($$select * from public.create_card('a7300000-0000-4000-8000-000000000001', null, null, 'manual', null, null, null, false)$$, '23502', null, '(QA-T63-6) a null chunk is a not-null violation');
select throws_ok($$select * from public.create_card('a7300000-0000-4000-8000-000000000001', 'qa bad type', null, 'bogus', null, null, null, false)$$, '23514', null, '(QA-T63-6) an unknown source_type is refused');
select is((select count(*)::int from public.card where user_id = 'a7300000-0000-4000-8000-000000000001' and chunk_key in ('', 'qa bad type')), 0, '(QA-T63-6) none of those calls inserted a row');

-- Verbatim storage of sentences.
select results_eq($$select (r_card).source_sentence from public.create_card('a7300000-0000-4000-8000-000000000001', 'qa sentence tab', E'\t\n', 'news', null, null, null, false)$$, $$values (E'\t\n'::text)$$, '(QA-T63-7) a tab and newline news sentence is stored as sent');
select results_eq($$select (r_card).source_sentence from public.create_card('a7300000-0000-4000-8000-000000000001', 'qa sentence empty', '', 'manual', null, null, null, false)$$, $$values (''::text)$$, '(QA-T63-7) an empty manual sentence stays empty, not null');

select results_eq($$select (r_card).source_sentence from public.create_card('a7300000-0000-4000-8000-000000000001', 'qa sentence spaces', '   ', 'news', null, null, null, false)$$, $$values ('   '::text)$$, '(QA-T63-7) a whitespace-only news sentence counts as a value and is stored as sent');

-- Direct writes to the generated column and to chunk.
select throws_ok($$update public.card set chunk_key = 'zzz' where user_id = 'a7300000-0000-4000-8000-000000000001'$$, '428C9', null, '(QA-T63-8) chunk_key cannot be updated directly');
update public.card set chunk = 'Moved Here Now' where user_id = 'a7300000-0000-4000-8000-000000000001' and chunk_key = 'qa sentence empty';
select is((select chunk_key from public.card where user_id = 'a7300000-0000-4000-8000-000000000001' and chunk = 'Moved Here Now'), 'moved here now', '(QA-T63-8) updating chunk recomputes chunk_key');
select throws_ok($$update public.card set chunk = 'Variant Key ONE' where user_id = 'a7300000-0000-4000-8000-000000000001' and chunk_key = 'moved here now'$$, '23505', null, '(QA-T63-8) moving a chunk onto another key of the same user is refused');

-- RLS still applies inside create_card (security invoker): A cannot create a card for B.
select throws_ok($$select * from public.create_card('b7300000-0000-4000-8000-000000000002', 'qa steal', null, 'manual', null, null, null, false)$$, '42501', null, '(QA-T63-11) authenticated cannot create a card for another user_id');

-- Another user is independent.
set local request.jwt.claims to '{"sub":"b7300000-0000-4000-8000-000000000002","role":"authenticated"}';
select results_eq($$select (r_card).priority_new, r_already_collected from public.create_card('b7300000-0000-4000-8000-000000000002', 'variant key ONE', null, 'manual', null, null, null, false)$$, $$values (false, false)$$, '(QA-T63-9) user B can hold the same chunk, as a new card');
reset role;
select is((select priority_new from public.card where user_id = 'a7300000-0000-4000-8000-000000000001' and chunk_key = 'variant key one'), true, '(QA-T63-9) user B''s call did not touch user A''s card');
select is((select count(*)::int from public.card where chunk_key = 'qa steal'), 0, '(QA-T63-11) the refused call inserted nothing');

-- anon has no EXECUTE.
set local role anon;
select throws_ok($$select * from public.create_card('a7300000-0000-4000-8000-000000000001', 'qa anon', null, 'manual', null, null, null, false)$$, '42501', null, '(QA-T63-10) anon cannot execute create_card');
select throws_ok($$select public.card_chunk_key('qa anon')$$, '42501', null, '(QA-T63-10) anon cannot execute card_chunk_key');
reset role;

select * from finish();
rollback;
