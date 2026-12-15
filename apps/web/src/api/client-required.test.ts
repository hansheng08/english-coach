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
      client.planToday(),
      client.listCards([]),
      client.listReviewedCardIds(PlanDateSchema.parse('2026-12-01')),
      client.getSrsSettings(),
      client.review({ cardId: CardIdSchema.parse('00000000-0000-4000-8000-000000000001'), mode: 'A', rating: 'fast' }),
      client.checkin({ planDate: PlanDateSchema.parse('2026-12-01'), slot: 'noon', step: 'slot', status: 'opened' }),
    ]);
    for (const a of answers) expect(!a.ok && a.error.message).toMatch(/^not stubbed:/u);
  });

  it('(AC-T34-14) (TC-16) an ApiClient missing any of the six methods does not type-check', () => {
    const full = makeTestApiClient();
    const { planToday, ...noPlan } = full;
    const { listCards, ...noListCards } = full;
    const { listReviewedCardIds, ...noReviewed } = full;
    const { getSrsSettings, ...noSrs } = full;
    const { review, ...noReview } = full;
    const { checkin, ...noCheckin } = full;
    expectTypeOf(noPlan).not.toExtend<ApiClient>();
    expectTypeOf(noListCards).not.toExtend<ApiClient>();
    expectTypeOf(noReviewed).not.toExtend<ApiClient>();
    expectTypeOf(noSrs).not.toExtend<ApiClient>();
    expectTypeOf(noReview).not.toExtend<ApiClient>();
    expectTypeOf(noCheckin).not.toExtend<ApiClient>();
    expect([planToday, listCards, listReviewedCardIds, getSrsSettings, review, checkin].every((m) => typeof m === 'function')).toBe(true);
  });

  it('(AC-T34-14) (TC-17) no leftover optional-call guards for the six methods in the client and feature sources', () => {
    const names = '\\b(?:planToday|listCards|listReviewedCardIds|getSrsSettings|review|checkin)\\b';
    const bad = new RegExp(`${names}\\s*(?:\\?\\.|\\?\\?|===\\s*undefined)|(?:\\?\\.|===\\s*undefined\\s*\\|\\|)\\s*${names}`, 'u');
    const scanned = {
      ...import.meta.glob<string>('./**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }),
      ...import.meta.glob<string>(['../features/noon/**/*.{ts,tsx}', '../features/home/**/*.{ts,tsx}', '../features/morning/**/*.{ts,tsx}', '../ui/noon-list/flow.ts'], { query: '?raw', import: 'default', eager: true }),
    };
    expect(Object.keys(scanned).length).toBeGreaterThan(40);
    expect(Object.keys(scanned)).toEqual(expect.arrayContaining(['./client.ts', './mock/mock.test.ts', './supabase/supabase.test.ts', './shadow-client.test.ts', '../ui/noon-list/flow.ts']));
    // 唯一豁免：測試輔助函式用自己的選項物件（本來就是選填）提供預設值。
    const helperOptionDefault = /\b(?:s|o|opts|options|overrides)\.(?:client\??\.)?(?:planToday|listCards|listReviewedCardIds|getSrsSettings|review|checkin)\s*\?\?/u;
    for (const [path, source] of Object.entries(scanned)) {
      const hits = source.split('\n').filter((l) => bad.test(l) && !helperOptionDefault.test(l));
      expect({ path, hits }).toEqual({ path, hits: [] });
    }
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
