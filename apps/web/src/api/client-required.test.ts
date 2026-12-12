import { CardIdSchema, PlanDateSchema, StoragePathSchema, UserIdSchema, err, ok } from '@english-coach/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ApiClient } from './client';
import { makeTestApiClient } from './test/fakes';
import { ttsResolver } from './tts-resolve';

describe('ApiClient required methods (AC-T20-16)', () => {
  it('(AC-T20-16) (TC-23) tts and ttsSignedUrl are required, not optional', () => {
    expectTypeOf<ApiClient['tts']>().toBeFunction();
    expectTypeOf<ApiClient['ttsSignedUrl']>().toBeFunction();
    expectTypeOf<ApiClient['getSettings']>().toBeFunction();
    expectTypeOf<ApiClient['saveSettings']>().toBeFunction();
  });

  it('(AC-T20-16) (TC-23) the factory still answers not stubbed: for them', async () => {
    const client = makeTestApiClient();
    const tts = await client.tts('hi');
    expect(!tts.ok && tts.error.message).toMatch(/^not stubbed:/u);
    const settings = await client.getSettings();
    expect(!settings.ok && settings.error.message).toMatch(/^not stubbed:/u);
  });

  it('(AC-T34-14) (TC-16) the two new add-card methods are required, and the factory answers not stubbed: for the six T-033 methods', async () => {
    expectTypeOf<ApiClient['generateCard']>().toBeFunction();
    expectTypeOf<ApiClient['listRecentManualCards']>().toBeFunction();
    const client = makeTestApiClient();
    const answers = await Promise.all([
      client.planToday?.(),
      client.listCards?.([]),
      client.listReviewedCardIds?.(PlanDateSchema.parse('2026-12-01')),
      client.getSrsSettings?.(),
      client.review?.({ cardId: CardIdSchema.parse('00000000-0000-4000-8000-000000000001'), mode: 'A', rating: 'fast' }),
      client.checkin?.({ planDate: PlanDateSchema.parse('2026-12-01'), slot: 'noon', step: 'slot', status: 'opened' }),
    ]);
    for (const a of answers) expect(a !== undefined && !a.ok && a.error.message).toMatch(/^not stubbed:/u);
  });

  it('(AC-T20-16) (TC-23) ttsResolver turns the client answers into URLs', async () => {
    const path = StoragePathSchema.parse(`${UserIdSchema.parse('8c1f3b52-4d6e-4a7b-9c10-2e5d7f9a0b31')}/${'a'.repeat(64)}.mp3`);
    const resolve = ttsResolver(
      makeTestApiClient({
        tts: () => Promise.resolve(ok({ audioUrl: 'https://x.test/a.mp3', path, durationMs: 1200, cached: false, meta: { ttsProvider: 'azure-speech', voice: 'azure:en-US-AvaNeural' } })),
        ttsSignedUrl: () => Promise.resolve(err({ kind: 'storage_failed', op: 'sign', message: 'no' })),
      }),
    );
    expect(await resolve({ kind: 'text', text: 'hi' })).toEqual(ok({ url: 'https://x.test/a.mp3', durationMs: 1200 }));
    expect((await resolve({ kind: 'path', path })).ok).toBe(false);
  });
});
