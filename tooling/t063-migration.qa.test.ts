import { describe, expect, it } from 'vitest';
import migration from '../supabase/migrations/20261206001741_t063_chunk_key.sql?raw';

// QA probes for T-063 (docs/tasks/T-063.md v1.0, ARCHITECTURE §4.22). Text-level checks of the migration, written from the AC wording.
// Behaviour is checked by pgTAP (t063_chunk_key_test.sql, qa_t063_chunk_key.sql) in the CI db job; these probes make the SQL text mutation-testable.

const sql = migration.replace(/--[^\n]*/g, '');
const flat = sql.replace(/\s+/g, ' ');

function between(from: string, to: string): string {
  const a = flat.indexOf(from);
  const b = flat.indexOf(to, a + from.length);
  return a >= 0 && b > a ? flat.slice(a, b) : '';
}

const keyFn = between('create function public.card_chunk_key(', 'revoke all on function public.card_chunk_key');
const createCard = between('create function public.create_card(', 'revoke all on function public.create_card');

describe('T-063 QA migration text', () => {
  it('(QA-T63-11) card_chunk_key is language sql, immutable, strict, parallel safe, with an empty search_path', () => {
    expect(keyFn).toContain('create function public.card_chunk_key(p_chunk text) returns text language sql immutable strict parallel safe set search_path = \'\' as');
  });

  it('(QA-T63-12) both functions revoke from public and anon first, then grant execute to authenticated and service_role', () => {
    expect(flat).toContain('revoke all on function public.card_chunk_key(text) from public, anon; grant execute on function public.card_chunk_key(text) to authenticated, service_role;');
    expect(flat).toContain(
      'revoke all on function public.create_card(uuid, text, text, text, text, text, text[], boolean) from public, anon; grant execute on function public.create_card(uuid, text, text, text, text, text, text[], boolean) to authenticated, service_role;',
    );
  });

  it('(QA-T63-13) the algorithm spells out code points and does not use locale-dependent classes or lower()', () => {
    expect(keyFn).not.toMatch(/\\s|\[\[:|lower\s*\(|upper\s*\(|normalize\s*\(/i);
    expect(keyFn).toContain("translate(replace(p_chunk, '-', ' '), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')");
    expect(keyFn).toContain('[\\u0009-\\u000d\\u0020\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+');
    expect(keyFn).toContain("'^[^a-z0-9'']+'");
    expect(keyFn).toContain("'[^a-z0-9'']+$'");
    expect(keyFn).toContain("string_agg(t.w, ' ' order by t.n)");
  });

  it('(QA-T63-14) both chunk_key columns are stored generated columns over card_chunk_key(chunk), not null', () => {
    expect(flat).toContain('alter table public.card add column chunk_key text generated always as (public.card_chunk_key(chunk)) stored not null;');
    expect(flat).toContain('alter table public.seed_chunk add column chunk_key text generated always as (public.card_chunk_key(chunk)) stored not null;');
  });

  it('(QA-T63-15) the four constraints have the specified names and definitions', () => {
    expect(flat).toContain('add constraint card_user_id_chunk_key_key unique (user_id, chunk_key)');
    expect(flat).toContain("add constraint card_chunk_key_nonempty_check check (chunk_key <> '')");
    expect(flat).toContain('add constraint seed_chunk_norm_chunk_key_key unique (chunk_key)');
    expect(flat).toContain("add constraint seed_chunk_chunk_key_nonempty_check check (chunk_key <> '')");
  });

  it('(QA-T63-16) create_card is plpgsql, security invoker, not strict, returns table (r_card, r_already_collected), empty search_path', () => {
    expect(createCard).toContain('returns table (r_card public.card, r_already_collected boolean) language plpgsql security invoker set search_path = \'\' as');
    expect(createCard).not.toMatch(/\bstrict\b/);
    expect(createCard).toContain('p_user_id uuid, p_chunk text, p_source_sentence text, p_source_type text, p_meaning_zh text, p_example_en text, p_synonyms text[], p_priority_new boolean');
  });

  it('(QA-T63-17) create_card checks null priority first (22004), then the news sentence (22023), then inserts', () => {
    const iNull = createCard.indexOf('if p_priority_new is null then');
    const iNews = createCard.indexOf("if p_source_type = 'news' and (p_source_sentence is null or p_source_sentence = '') then");
    const iInsert = createCard.indexOf('insert into public.card');
    expect(iNull).toBeGreaterThanOrEqual(0);
    expect(iNews).toBeGreaterThan(iNull);
    expect(iInsert).toBeGreaterThan(iNews);
    expect(createCard).toContain("raise exception 'create_card: p_priority_new must not be null' using errcode = '22004'");
    expect(createCard).toContain("raise exception 'create_card: source_sentence is required when source_type is news' using errcode = '22023'");
  });

  it('(QA-T63-18) create_card inserts with on conflict do nothing, coalesces synonyms and writes text as given', () => {
    expect(createCard).toContain('on conflict (user_id, chunk_key) do nothing');
    expect(createCard).toContain("coalesce(p_synonyms, '{}')");
    expect(createCard).toContain('values (p_user_id, p_chunk, p_source_sentence, p_source_type, p_meaning_zh, p_example_en, coalesce(p_synonyms, \'{}\'), p_priority_new)');
    expect(createCard).not.toMatch(/trim\s*\(|nullif\s*\(/i);
  });

  it('(QA-T63-19) the only update promotes still-new cards: priority_new = true where state is collected and due_date is null', () => {
    const updates = createCard.match(/update public\.card[^;]*;/g) ?? [];
    expect(updates).toHaveLength(1);
    expect(updates[0]).toContain('set priority_new = true where c.user_id = p_user_id and c.chunk_key = public.card_chunk_key(p_chunk) and c.state = \'collected\' and c.due_date is null');
    expect(createCard).toContain('if p_priority_new then update public.card c');
    expect(createCard.match(/\bset\b/g) ?? []).toHaveLength(2);
  });

  it('(QA-T63-20) the read-back is by user and key; already collected is true; insert is retried at most twice; then it raises', () => {
    expect(createCard).toContain('for v_attempt in 1..2 loop');
    expect(createCard).toContain('return query select v_card, false;');
    expect(createCard).toContain('return query select v_card, true;');
    expect(createCard).toContain('where c.user_id = p_user_id and c.chunk_key = public.card_chunk_key(p_chunk); if found then');
    expect(createCard).toContain("raise exception 'create_card: could not insert or read back the card'");
  });

  it('(QA-T63-21) no de-duplication, backfill, index, trigger, policy, grant on tables or drop in this migration', () => {
    expect(flat).not.toMatch(/\bdelete\b|\bupdate public\.seed_chunk|create (unique )?index|create trigger|create policy|alter policy|row level security|grant [a-z, ]+ on table|drop constraint|drop column|default/i);
  });
});
