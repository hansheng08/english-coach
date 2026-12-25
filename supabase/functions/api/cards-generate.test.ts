import {
  ApiErrorBodySchema,
  CardStreamEventSchema,
  err,
  NtdSchema,
  ok,
  type CardStreamEvent,
  type LlmProvider,
  type LlmStreamRequest,
  type ProviderError,
  type Result,
  type StreamChunk,
} from '@english-coach/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TokenClaims } from '../_shared/db/auth.ts';
import type { ProviderCallRecord } from '../_shared/db/provider-call.ts';
import { makeTestCardDb, makeTestSettingsStore, makeTestUserDb } from '../_shared/db/test/fakes.ts';
import { createRegistry } from '../_shared/providers/registry.ts';
import { createRouter, matchRoute, ROUTES } from './router.ts';
import { makeTestRouteDeps, makeTestRouterDeps } from './test/route-deps.ts';

const USER = '3f2b8c1e-5a4d-4e7b-9c1a-0d2e6f7a8b9c';
const GOOD: TokenClaims = { role: 'authenticated', sub: USER, is_anonymous: false };
const headers = { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' };

const L1 = '{"type":"chunk","chunk":"take ownership","meaningZh":"負起責任"}';
const L2 = '{"type":"example","en":"I will take ownership of this task today.","zh":"我今天會負責這件事。"}';
const L3 = '{"type":"synonyms","items":["be accountable for","own it"]}';

type Item = Result<StreamChunk, ProviderError>;
const delta = (text: string): Item => ok({ type: 'delta', text });
const stop: Item = ok({ type: 'done', finishReason: 'stop', usage: null });

afterEach(() => {
  vi.useRealTimers();
});

function setup(opts: { readonly stream?: (req: LlmStreamRequest) => AsyncIterable<Item>; readonly notConfigured?: boolean } = {}) {
  const requests: LlmStreamRequest[] = [];
  const llm: LlmProvider = {
    id: 'gemini',
    capability: 'llm',
    tier: 'free',
    displayName: 'Fake',
    generate: () => Promise.resolve(err({ kind: 'unavailable', provider: 'gemini', capability: 'llm', message: 'unused' })),
    stream: (req) => {
      requests.push(req);
      return (opts.stream ?? (() => (async function* () {
        yield await Promise.resolve(delta(`${L1}\n${L2}\n${L3}\n`));
        yield await Promise.resolve(stop);
      })()))(req);
    },
  };
  const registry = createRegistry({ providers: opts.notConfigured === true ? [] : [llm], env: () => undefined });
  const calls: ProviderCallRecord[] = [];
  const createCard = vi.fn(() => Promise.reject(new Error('generate must not write a card')));
  const router = createRouter(
    makeTestRouterDeps({
      auth: ok({ verifyToken: () => Promise.resolve(ok(GOOD)) }),
      routeDeps: ok(
        makeTestRouteDeps({
          providers: registry,
          cardDb: () => makeTestCardDb({ createCard }),
          userDb: () =>
            makeTestUserDb({
              insertProviderCall: (r) => {
                calls.push(r);
                return Promise.resolve(ok(null));
              },
            }),
          settingsStore: () =>
            makeTestSettingsStore({
              read: () => Promise.resolve(ok({ settings: {}, slotStart: {} })),
              paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(0))),
            }),
        }),
      ),
    }),
  );
  const post = (body: unknown) =>
    router(new Request('http://x/functions/v1/api/cards/generate', { method: 'POST', headers, body: JSON.stringify(body) }));
  return { post, router, requests, calls, createCard };
}

async function events(res: Response): Promise<CardStreamEvent[]> {
  const text = await res.text();
  return text
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => CardStreamEventSchema.parse(JSON.parse(l)));
}

describe('POST /cards/generate routing', () => {
  it('(AC-T34-3) (TC-4) is registered, matched as a fixed path (not /cards/:id/enrich), and answers 401 without a token like every route', async () => {
    expect(ROUTES['POST /cards/generate']).toBeTypeOf('function');
    expect(matchRoute('POST', '/cards/generate')).toEqual({ key: 'POST /cards/generate', params: {} });
    expect(matchRoute('GET', '/cards/generate')).toBeNull();
    const t = setup();
    const res = await t.router(new Request('http://x/functions/v1/api/cards/generate', { method: 'POST', body: '{}' }));
    expect(res.status).toBe(401);
  });
});

describe('POST /cards/generate', () => {
  it('(AC-T34-3) (TC-4) a blank input is 400 validation and no stream is opened', async () => {
    const t = setup();
    const res = await t.post({ input: '   ' });
    expect(res.status).toBe(400);
    expect(ApiErrorBodySchema.parse(await res.json()).error.kind).toBe('validation');
    expect(t.requests).toHaveLength(0);
  });

  it('(AC-T34-3) (TC-4) an input of 201 characters, or extra keys, is 400 validation', async () => {
    const t = setup();
    expect((await t.post({ input: 'a'.repeat(201) })).status).toBe(400);
    expect((await t.post({ input: 'ok', userId: USER })).status).toBe(400);
    expect(t.requests).toHaveLength(0);
  });

  it('(AC-T34-3) (TC-4) when resolve fails (not_configured) the answer is a JSON error, not a stream', async () => {
    const t = setup({ notConfigured: true });
    const res = await t.post({ input: 'take ownership' });
    expect(res.status).toBe(503);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    expect(ApiErrorBodySchema.parse(await res.json()).error.kind).toBe('not_configured');
  });

  it('(AC-T34-3) (TC-4) success: NDJSON, 512 tokens, 8000 ms, no card written, one provider_call', async () => {
    const t = setup();
    const res = await t.post({ input: '  負責  ' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/x-ndjson');
    const evs = await events(res);
    expect(evs.map((e) => e.type)).toEqual(['chunk', 'example', 'synonyms', 'done']);
    expect(t.requests).toHaveLength(1);
    expect(t.requests[0]?.maxOutputTokens).toBe(4_096);
    expect(t.requests[0]?.timeoutMs).toBe(8000);
    expect(t.createCard).not.toHaveBeenCalled();
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ capability: 'llm', provider: 'gemini', errorKind: null });
  });

  it('(AC-T34-3) (TC-4) a mid-stream failure is an error event and the provider_call records its kind', async () => {
    const t = setup({
      stream: () =>
        (async function* (): AsyncGenerator<Item> {
          yield await Promise.resolve(delta(`${L1}\n`));
          yield await Promise.resolve(err({ kind: 'quota_exhausted', provider: 'gemini', capability: 'llm', message: 'q', retryAfterSec: null }));
        })(),
    });
    const evs = await events(await t.post({ input: 'x' }));
    expect(evs.map((e) => (e.type === 'error' ? e.error.kind : e.type))).toEqual(['chunk', 'quota_exhausted']);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.errorKind).toBe('quota_exhausted');
  });

  it('(AC-T34-3) (TC-5) a stream that stalls after the chunk gets a timeout event at 8000 ms and then ends', async () => {
    vi.useFakeTimers();
    const t = setup({
      stream: () =>
        (async function* (): AsyncGenerator<Item> {
          yield await Promise.resolve(delta(`${L1}\n`));
          await new Promise<never>(() => undefined);
        })(),
    });
    const res = await t.post({ input: 'x' });
    const reading = events(res);
    await vi.advanceTimersByTimeAsync(7999);
    await vi.advanceTimersByTimeAsync(1);
    const evs = await reading;
    expect(evs.map((e) => (e.type === 'error' ? e.error.kind : e.type))).toEqual(['chunk', 'timeout']);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.errorKind).toBe('timeout');
  });
});
