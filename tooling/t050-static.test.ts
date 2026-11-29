import { describe, expect, it } from 'vitest';
import t004 from '../supabase/tests/t004_rls_test.sql?raw';
import batch1Migration from '../supabase/migrations/20261129010001_t050_seed_chunk_batch_1.sql?raw';

const ID_ONE = 'e0000000-0000-4000-8000-000000000051';
const ID_TWO = 'e0000000-0000-4000-8000-000000000052';

/** 改名前舊檔的 git blob id（`git rev-parse a378647:<舊路徑>`）；內容沒變就會算出同一個值。 */
const OLD_BLOB_ID = '5f94018af0f35bb40e93a74237b93e2a06d4b298';
const OLD_MIGRATION_PATH = '../supabase/migrations/20261129000201_t050_seed_chunk_batch_1.sql?raw';

function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}

function rotl(x: number, n: number): number {
  return (x << n) | (x >>> (32 - n));
}

function sha1Hex(bytes: readonly number[]): string {
  const padded = [...bytes, 0x80];
  while (padded.length % 64 !== 56) padded.push(0);
  const bitLen = bytes.length * 8;
  for (let shift = 56; shift >= 0; shift -= 8) padded.push(Math.floor(bitLen / 2 ** shift) & 0xff);
  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  for (let off = 0; off < padded.length; off += 64) {
    const w: number[] = [];
    for (let i = 0; i < 16; i += 1) {
      const at = off + i * 4;
      w.push(((padded[at] ?? 0) << 24) | ((padded[at + 1] ?? 0) << 16) | ((padded[at + 2] ?? 0) << 8) | (padded[at + 3] ?? 0));
    }
    for (let i = 16; i < 80; i += 1) w.push(rotl((w[i - 3] ?? 0) ^ (w[i - 8] ?? 0) ^ (w[i - 14] ?? 0) ^ (w[i - 16] ?? 0), 1));
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i += 1) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const tmp = (rotl(a, 5) + f + e + k + (w[i] ?? 0)) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = tmp;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }
  return [h0, h1, h2, h3, h4].map((h) => (h >>> 0).toString(16).padStart(8, '0')).join('');
}

function gitBlobId(text: string): string {
  const body = utf8Bytes(text);
  return sha1Hex([...utf8Bytes(`blob ${String(body.length)}\0`), ...body]);
}

describe('T-050 t004 pgTAP compatibility', () => {
  it('(AC-T50-11) (TC-16) t004 fixtures no longer collide with seed data and the file keeps its shape', () => {
    expect(t004).not.toContain('circle back');
    expect(t004).not.toContain('touch base');
    const lines = t004.split('\n');
    const rowOne = lines.find((l) => l.includes(`'${ID_ONE}', 't004 fixture`)) ?? '';
    const rowTwo = lines.find((l) => l.includes(`'${ID_TWO}', 't004 fixture`)) ?? '';
    expect(rowOne).toContain("'t004 fixture one', '測試資料一', 'This is t004 fixture one.'");
    expect(rowTwo).toContain("'t004 fixture two', '測試資料二', 'This is t004 fixture two.'");
    const cardInserts = lines.filter((l) => l.includes('insert into public.card') && l.includes(`'${ID_ONE}'`));
    expect(cardInserts).toHaveLength(2);
    for (const line of cardInserts) expect(line).toContain("'t004 fixture one', 'seed'");
    const count = lines.find((l) => l.includes('(AC-T4-5) authenticated can read seed_chunk')) ?? '';
    expect(count).toContain(ID_ONE);
    expect(count).toContain(ID_TWO);
    expect(count).toContain('array[2]');
    expect(t004.split('\n')).toHaveLength(100);
    expect(t004.split('select plan(47);')).toHaveLength(2);
  });
});

describe('T-050-fix1 migration rename', () => {
  it('(AC-T50-12) (TC-17) batch 1 migration is under the new name with unchanged content', async () => {
    await expect(import(/* @vite-ignore */ OLD_MIGRATION_PATH)).rejects.toThrow();
    expect(gitBlobId(batch1Migration)).toBe(OLD_BLOB_ID);
  });
});
