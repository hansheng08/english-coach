import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// ARCHITECTURE §4.22.4: the vector file and the copy inside the pgTAP file must be the same text.
// Only "same vectors" is checked here; the algorithm itself is checked by vitest and pgTAP separately.

const ROOT = join(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const JSON_PATH = join(ROOT, 'packages', 'domain', 'src', 'chunk-key-vectors.json');
const SQL_PATH = join(ROOT, 'supabase', 'tests', 't063_chunk_key_test.sql');

const MIN_VECTORS = 30;
const TAG = '$json$';

/** Errors for the JSON vector file text (shape, ASCII, forbidden strings). Empty list = fine. */
function checkVectorJson(text: string): string[] {
  const errors: string[] = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 0x7f) {
      errors.push('file is not pure ASCII');
      break;
    }
  }
  if (text.includes(TAG)) errors.push('file contains $json$');
  if (/\\u0000/i.test(text)) errors.push('file contains \\u0000');
  // Escaped surrogates must come as high+low pairs.
  const high = /\\ud[89ab][0-9a-f]{2}/gi;
  const low = /\\ud[c-f][0-9a-f]{2}/gi;
  const pairs = /\\ud[89ab][0-9a-f]{2}\\ud[c-f][0-9a-f]{2}/gi;
  const nHigh = (text.match(high) ?? []).length;
  const nLow = (text.match(low) ?? []).length;
  const nPairs = (text.match(pairs) ?? []).length;
  if (nHigh !== nPairs || nLow !== nPairs) errors.push('file contains a lone surrogate escape');

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    errors.push('file is not valid JSON');
    return errors;
  }
  if (!Array.isArray(parsed)) {
    errors.push('top level is not an array');
    return errors;
  }
  const items: unknown[] = parsed;
  if (items.length < MIN_VECTORS) errors.push(`fewer than ${String(MIN_VECTORS)} vectors`);
  const seen = new Set<string>();
  for (const item of items) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      errors.push('an entry is not an object');
      continue;
    }
    const rec = item as Record<string, unknown>;
    const keys = Object.keys(rec).sort();
    if (keys.length !== 2 || keys[0] !== 'input' || keys[1] !== 'key') {
      errors.push('an entry does not have exactly input and key');
      continue;
    }
    const input = rec['input'];
    if (typeof input !== 'string' || typeof rec['key'] !== 'string') {
      errors.push('an entry has a non-string input or key');
      continue;
    }
    if (seen.has(input)) errors.push('duplicate input');
    seen.add(input);
  }
  return errors;
}

/** Errors for the pgTAP text: exactly one $json$…$json$::jsonb block, equal to the JSON text. */
function checkSqlCopy(jsonText: string, sqlText: string): string[] {
  const errors: string[] = [];
  const parts = sqlText.split(TAG);
  // One block means: before, inside, after => exactly 3 parts (two tags).
  if (parts.length !== 3) {
    errors.push(`expected exactly one $json$ block, found ${String(Math.floor((parts.length - 1) / 2))} (${String(parts.length - 1)} tags)`);
    return errors;
  }
  const inside = parts[1] ?? '';
  if (!(parts[2] ?? '').startsWith('::jsonb')) errors.push('block is not followed by ::jsonb');
  const expected = jsonText.endsWith('\n') ? jsonText.slice(0, -1) : jsonText;
  if (inside !== expected) errors.push('block text differs from the JSON file');
  return errors;
}

const jsonText = readFileSync(JSON_PATH, 'utf8');
const sqlText = readFileSync(SQL_PATH, 'utf8');

function replaceOnce(text: string, from: string, to: string): string {
  const i = text.indexOf(from);
  return i < 0 ? text : text.slice(0, i) + to + text.slice(i + from.length);
}

describe('chunk-key vector drift', () => {
  it('(AC-T63-10) (TC-4) the real JSON file and pgTAP copy have no drift errors', () => {
    expect(checkVectorJson(jsonText)).toEqual([]);
    expect(checkSqlCopy(jsonText, sqlText)).toEqual([]);
  });

  it('(AC-T63-10) (TC-5) the SQL copy differing by one character is reported', () => {
    const changed = replaceOnce(sqlText, '"key":"take ownership"', '"key":"take ownershiq"');
    expect(changed).not.toBe(sqlText);
    expect(checkSqlCopy(jsonText, changed)).not.toEqual([]);
  });

  it('(AC-T63-10) (TC-5) two $json$ blocks in the SQL file are reported', () => {
    expect(checkSqlCopy(jsonText, `${sqlText}\nselect ${TAG}[]${TAG}::jsonb;\n`)).not.toEqual([]);
  });

  it('(AC-T63-10) (TC-5) non-ASCII text in the JSON file is reported', () => {
    expect(checkVectorJson(replaceOnce(jsonText, '\\u2019hello\\u2019', '’hello’'))).not.toEqual([]);
  });

  it('(AC-T63-10) (TC-5) a duplicated input is reported', () => {
    const changed = replaceOnce(jsonText, '{"input":"!!!","key":""}', '{"input":"","key":""}');
    expect(changed).not.toBe(jsonText);
    expect(checkVectorJson(changed)).toEqual(['duplicate input']);
  });

  it('(AC-T63-10) (TC-5) a file with only 29 vectors is reported', () => {
    const entries = jsonText.trimEnd().split('\n').slice(1, -1);
    expect(entries.length).toBeGreaterThan(29);
    const changed = `[\n${entries.slice(0, 29).join('\n').replace(/,$/, '')}\n]\n`;
    expect(checkVectorJson(changed)).toEqual(['fewer than 30 vectors']);
  });

  it('(AC-T63-10) (TC-5) a \\u0000 escape in the JSON file is reported', () => {
    expect(checkVectorJson(replaceOnce(jsonText, '"input":""', '"input":"\\u0000"'))).not.toEqual([]);
  });
});
