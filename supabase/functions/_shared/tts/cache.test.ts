import { StoragePathSchema, UserIdSchema, VOICE_IDS, normalizeTtsText } from '@english-coach/contracts';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isTtsObjectDamaged, mp3DurationMs, ttsObjectPath, ttsRepairPath } from './cache.ts';

const USER = UserIdSchema.parse('00000000-0000-4000-8000-0000000000aa');
const VOICE = VOICE_IDS[0];
const pathOf = (text: string, voice: (typeof VOICE_IDS)[number] = VOICE): Promise<string> =>
  ttsObjectPath(USER, voice, normalizeTtsText(text));

describe('ttsObjectPath (AC-T21-2)', () => {
  it('(AC-T21-2) (TC-3) the same sentence with or without "/", extra spaces, or NFD maps to one path', async () => {
    expect(await pathOf('Hello / world')).toBe(await pathOf('Hello world'));
    expect(await pathOf('Hello   world\n')).toBe(await pathOf('Hello world'));
    expect(await pathOf('café time')).toBe(await pathOf('café time'));
  });

  it('(AC-T21-2) (TC-3) another voice gives another path, and the format is <uuid>/<64 lowercase hex>.mp3', async () => {
    const a = await pathOf('Hello world');
    expect(await pathOf('Hello world', VOICE_IDS[1])).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{64}\.mp3$/);
    expect(a.startsWith(`${USER}/`)).toBe(true);
  });

  it('(AC-T21-2) (TC-3) the hash input is voice + newline + text', async () => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${VOICE}\nHello world`));
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    expect(await pathOf('Hello world')).toBe(`${USER}/${hex}.mp3`);
  });
});

describe('ttsRepairPath and isTtsObjectDamaged (AC-T64-1)', () => {
  it('(AC-T64-1) (TC-1) the repair path swaps .mp3 for .r1.mp3 in the same user folder and passes StoragePathSchema', async () => {
    for (const text of ['Hello world', 'Another sentence', 'x']) {
      const main = StoragePathSchema.parse(await pathOf(text));
      const repair = ttsRepairPath(main);
      expect(repair).toBe(main.replace(/\.mp3$/, '.r1.mp3'));
      expect(repair.startsWith(`${USER}/`)).toBe(true);
      expect(repair.endsWith('.r1.mp3')).toBe(true);
      expect(repair.split('/')).toHaveLength(2);
      expect(StoragePathSchema.safeParse(repair).success).toBe(true);
    }
  });

  it('(AC-T64-1) (TC-1) 0, 1 and 2 bytes are damaged; 30000 bytes is not', () => {
    expect([0, 1, 2].map(isTtsObjectDamaged)).toEqual([true, true, true]);
    expect(isTtsObjectDamaged(3)).toBe(false);
    expect(isTtsObjectDamaged(30_000)).toBe(false);
  });
});

describe('no storage policy or store change (AC-T64-8)', () => {
  it('(AC-T64-8) (TC-8) TtsStore never uploads with upsert true and has no update/remove call; no migration adds an update policy on the tts bucket', () => {
    const store = readFileSync(new URL('../db/tts-store.ts', import.meta.url), 'utf8');
    expect(store).toContain('upsert: false');
    expect(store).not.toMatch(/upsert:\s*true|\.update\(|\.remove\(/);
    const dir = new URL('../../../migrations/', import.meta.url);
    const sql = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .map((f) => readFileSync(new URL(f, dir), 'utf8'))
      .join('\n');
    const ttsPolicies = sql.match(/create policy[^;]*storage\.objects[^;]*;/gi)?.filter((p) => /bucket_id\s*=\s*'tts'/.test(p)) ?? [];
    expect(ttsPolicies.length).toBeGreaterThan(0);
    expect(ttsPolicies.every((p) => /for\s+(select|insert)\b/i.test(p))).toBe(true);
  });
});

describe('mp3DurationMs (AC-T21-5)', () => {
  it('(AC-T21-5) (TC-6) 30,000 bytes at 48 kbps is 5,000 ms', () => {
    expect(mp3DurationMs(30000)).toBe(5000);
  });
});
