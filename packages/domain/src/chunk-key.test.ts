import { describe, expect, it } from 'vitest';
import vectors from './chunk-key-vectors.json';
import { chunkKey } from './chunk-key.ts';

interface Vector {
  readonly input: string;
  readonly key: string;
}

function isVector(v: unknown): v is Vector {
  if (typeof v !== 'object' || v === null) return false;
  const keys = Object.keys(v).sort();
  if (keys.length !== 2 || keys[0] !== 'input' || keys[1] !== 'key') return false;
  const rec = v as Record<string, unknown>;
  return typeof rec['input'] === 'string' && typeof rec['key'] === 'string';
}

function parseVectors(raw: unknown): readonly Vector[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Vector[] = [];
  for (const item of raw as unknown[]) {
    if (!isVector(item)) return null;
    out.push(item);
  }
  return out;
}

describe('chunkKey vectors (ARCHITECTURE §4.22.4)', () => {
  const list = parseVectors(vectors);

  it('(AC-T63-8) (TC-2) the vector file has the {input, key} shape, at least 30 entries and unique inputs', () => {
    expect(list).not.toBeNull();
    const entries = list ?? [];
    expect(entries.length).toBeGreaterThanOrEqual(30);
    expect(new Set(entries.map((v) => v.input)).size).toBe(entries.length);
  });

  it('(AC-T63-8) (TC-2) chunkKey(input) equals the hard-coded key for every vector', () => {
    const entries = list ?? [];
    const mismatches = entries.filter((v) => chunkKey(v.input) !== v.key).map((v) => v.input);
    expect(mismatches).toEqual([]);
  });

  it('(AC-T63-8) (TC-2) the shape guard rejects bad entries', () => {
    expect(parseVectors([{ input: 'a', key: 'a', extra: 1 }])).toBeNull();
    expect(parseVectors([{ input: 'a' }])).toBeNull();
    expect(parseVectors({})).toBeNull();
  });
});
