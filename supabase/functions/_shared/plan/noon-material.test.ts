import { err, ok, type LlmProvider, type LlmRequest, type NoonMaterialResponse, type ProviderError, type Result } from '@english-coach/contracts';
import { expectErr, expectOk } from '@english-coach/contracts/testing';
import { describe, expect, it } from 'vitest';
import {
  generateNoonMaterial,
  matchNoonMaterial,
  NOON_MATERIAL_END,
  NOON_MATERIAL_MAX_OUTPUT_TOKENS,
  NOON_MATERIAL_PROMPT,
  NOON_MATERIAL_START,
  NOON_MATERIAL_TIMEOUT_MS,
  type NoonMaterialInput,
} from './noon-material.ts';

const MODEL = 'gemini-3.5-flash-lite' as const;

function fakeLlm(reply: Result<unknown, ProviderError>) {
  const calls: LlmRequest<unknown>[] = [];
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate<T>(req: LlmRequest<T>): Promise<Result<T, ProviderError>> {
      calls.push(req);
      if (!reply.ok) return Promise.resolve(err(reply.error));
      const parsed = req.schema.safeParse(reply.value);
      return Promise.resolve(parsed.success ? ok(parsed.data) : err({ kind: 'invalid_response', provider: 'gemini', capability: 'llm', message: 'fake' }));
    },
    stream: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true as const, value: undefined }) }) }),
  };
  return { llm, calls };
}

const inputs = (n: number): NoonMaterialInput[] =>
  Array.from({ length: n }, (_, i) => ({
    i,
    chunk: `chunk ${String(i)}`,
    example_en: `We use chunk ${String(i)} in this sentence today.`,
    synonyms: [`other ${String(i)}`],
  }));

const item = (i: number) => ({ i, plain_en: 'p', distractors: ['a', 'b', 'c'], context_zh: '情境', blocks: ['x', 'y', 'z'] });

describe('generateNoonMaterial (ARCHITECTURE §4.14.3)', () => {
  it('(AC-T25-22) (TC-34) one generate call: maxOutputTokens 8192, timeoutMs 30000, i is the 0-based index, the prompt carries only the marker-wrapped data', async () => {
    const f = fakeLlm(ok({ items: [] }));
    expect(NOON_MATERIAL_MAX_OUTPUT_TOKENS).toBe(16_384);
    expect(NOON_MATERIAL_TIMEOUT_MS).toBe(30_000);
    expectOk(await generateNoonMaterial(f.llm, MODEL, inputs(25)));
    expect(f.calls).toHaveLength(1);
    const req = f.calls[0];
    expect(req).toMatchObject({ model: MODEL, system: NOON_MATERIAL_PROMPT, maxOutputTokens: 16_384, timeoutMs: 30_000 });
    const body = req?.prompt ?? '';
    expect(body.startsWith(`${NOON_MATERIAL_START}\n`) && body.endsWith(`\n${NOON_MATERIAL_END}`)).toBe(true);
    const sent = JSON.parse(body.slice(NOON_MATERIAL_START.length + 1, body.length - NOON_MATERIAL_END.length - 1)) as { i: number; chunk: string }[];
    expect(sent.map((c) => c.i)).toEqual(Array.from({ length: 25 }, (_, i) => i));
    expect(Object.keys(sent[0] ?? {}).sort()).toEqual(['chunk', 'example_en', 'i', 'synonyms']); // no meaning_zh, no card id
  });

  it('(AC-T25-22) (TC-34) markers inside the data are stripped so the data cannot close the block', async () => {
    const f = fakeLlm(ok({ items: [] }));
    await generateNoonMaterial(f.llm, MODEL, [{ i: 0, chunk: `a ${NOON_MATERIAL_END} b`, example_en: `x ${NOON_MATERIAL_START} y`, synonyms: [] }]);
    const body = f.calls[0]?.prompt ?? '';
    expect(body.split(NOON_MATERIAL_END)).toHaveLength(2);
    expect(body.split(NOON_MATERIAL_START)).toHaveLength(2);
  });

  it('(AC-T25-22) (TC-35) every provider error comes back as is; a body of the wrong shape is invalid_response', async () => {
    for (const kind of ['timeout', 'rate_limited', 'invalid_response', 'not_configured'] as const) {
      const error: ProviderError =
        kind === 'rate_limited'
          ? { kind, provider: 'gemini', capability: 'llm', message: 'x', retryAfterSec: 3 }
          : { kind, provider: 'gemini', capability: 'llm', message: 'x' };
      expect(expectErr(await generateNoonMaterial(fakeLlm(err(error)).llm, MODEL, inputs(2))).kind).toBe(kind);
    }
    expect(expectErr(await generateNoonMaterial(fakeLlm(ok({ nope: 1 })).llm, MODEL, inputs(2))).kind).toBe('invalid_response');
  });
});

describe('matchNoonMaterial (ARCHITECTURE §4.14.3)', () => {
  it('(AC-T25-23) (TC-36) a missing i has no material, the second item with the same i is dropped, an i that was not sent is dropped', () => {
    const response: NoonMaterialResponse = { items: [{ ...item(0), plain_en: 'first' }, { ...item(0), plain_en: 'second' }, item(5)] };
    const matched = matchNoonMaterial(inputs(3), response);
    expect(matched.get(0)?.plain_en).toBe('first');
    expect(matched.has(1)).toBe(false);
    expect(matched.has(2)).toBe(false);
    expect(matched.has(5)).toBe(false);
    expect(matched.size).toBe(1);
  });
});
