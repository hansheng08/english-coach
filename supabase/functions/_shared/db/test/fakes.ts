import { CardIdSchema, err, NtdSchema, ok, UserIdSchema, type AppError, type Card, type CardId, type Result, type UserId } from '@english-coach/contracts';
import { chunkKey } from '@english-coach/domain';
import type { CardDb } from '../cards.ts';
import type { DbClient, DbResponse } from '../client.ts';
import type { PlanStore } from '../plan-store.ts';
import type { ResumeDbClient } from '../resume-store.ts';
import type { SettingsStore } from '../settings-store.ts';
import type { ShadowStore } from '../shadow-store.ts';
import type { TtsStore } from '../tts-store.ts';
import type { UserDb } from '../user-db.ts';

type FromResult = ReturnType<DbClient['from']>;

/** 測試用 DbClient：沒覆寫的方法回 `{ data: null, error: { code: 'TEST', message: 'not stubbed: <表>.<方法>' } }`（ARCHITECTURE §5.1.1）。 */
export function makeTestDbClient(overrides?: { readonly from?: (table: string) => Partial<FromResult> }): DbClient {
  return {
    from: (table) => {
      const given = overrides?.from?.(table) ?? {};
      return {
        insert:
          given.insert ??
          (() =>
            Promise.resolve<DbResponse<unknown>>({
              data: null,
              error: { code: 'TEST', message: `not stubbed: ${table}.insert` },
            })),
      };
    },
  };
}

const notStubbed = (name: string): Promise<Result<never, AppError>> =>
  Promise.resolve(err({ kind: 'internal', message: `not stubbed: ${name}` }));

/** 測試用 PlanStore：沒覆寫的方法回 `err({ kind: 'internal', message: 'not stubbed: <名稱>' })`（ARCHITECTURE §5.1.1）。 */
export function makeTestPlanStore(overrides?: Partial<PlanStore>): PlanStore {
  return {
    insertPending: () => notStubbed('insertPending'),
    readPlan: () => notStubbed('readPlan'),
    reclaim: () => notStubbed('reclaim'),
    complete: () => notStubbed('complete'),
    claimNoonLease: () => notStubbed('claimNoonLease'),
    freezeNoon: () => notStubbed('freezeNoon'),
    failNoon: () => notStubbed('failNoon'),
    fail: () => notStubbed('fail'),
    readNewsSettings: () => notStubbed('readNewsSettings'),
    readProviderSettings: () => notStubbed('readProviderSettings'),
    listNewsSources: () => notStubbed('listNewsSources'),
    isArticleUsed: () => notStubbed('isArticleUsed'),
    insertArticle: () => notStubbed('insertArticle'),
    readFallbackArticle: () => notStubbed('readFallbackArticle'),
    listCardCandidates: () => notStubbed('listCardCandidates'),
    topUpSeedCards: () => notStubbed('topUpSeedCards'),
    countUnusedSeeds: () => notStubbed('countUnusedSeeds'),
    enrichCards: () => notStubbed('enrichCards'),
    listQuestionCandidates: () => notStubbed('listQuestionCandidates'),
    readRewriteSource: () => notStubbed('readRewriteSource'),
    ...overrides,
  };
}

/** 測試用 TtsStore：沒覆寫的方法回 `err({ kind: 'internal', message: 'not stubbed: <名稱>' })`（ARCHITECTURE §5.1.1）。 */
export function makeTestTtsStore(overrides?: Partial<TtsStore>): TtsStore {
  return {
    readVoice: () => notStubbed('readVoice'),
    find: () => notStubbed('find'),
    download: () => notStubbed('download'),
    upload: () => notStubbed('upload'),
    signedUrl: () => notStubbed('signedUrl'),
    recordCall: () => notStubbed('recordCall'),
    ...overrides,
  };
}

/** 測試用 ShadowStore：沒覆寫的方法回 `err({ kind: 'internal', message: 'not stubbed: <名稱>' })`（ARCHITECTURE §5.1.1）。 */
export function makeTestShadowStore(overrides?: Partial<ShadowStore>): ShadowStore {
  return {
    readShadowItem: () => notStubbed('readShadowItem'),
    uploadAudio: () => notStubbed('uploadAudio'),
    insertAttempt: () => notStubbed('insertAttempt'),
    ...overrides,
  };
}

/**
 * 測試用 SettingsStore：沒覆寫的方法回 `err({ kind: 'internal', message: 'not stubbed: <名稱>' })`（ARCHITECTURE §5.1.1）；
 * 例外：`paidUsageThisMonthNtd` 預設回 NT$0（免費供應商不看用量，plan／tts 等既有路由的測試不必為此覆寫）。
 */
export function makeTestSettingsStore(overrides?: Partial<SettingsStore>): SettingsStore {
  return {
    // 例外（ARCHITECTURE §5.1.1、T-055）：空物件只表示「沒有自訂」，預設由 contracts schema 補上。
    read: () => Promise.resolve(ok({ settings: {}, slotStart: {} })),
    write: () => notStubbed('write'),
    setPaidConsent: () => notStubbed('setPaidConsent'),
    paidUsageThisMonthNtd: () => Promise.resolve(ok(NtdSchema.parse(0))),
    ...overrides,
  };
}

const dbNotStubbed = (name: string): Promise<DbResponse<unknown>> =>
  Promise.resolve({ data: null, error: { code: 'TEST', message: `not stubbed: ${name}` } });

/** 測試用 ResumeDbClient：沒覆寫的方法回 `{ data: null, error: { code: 'TEST', message: 'not stubbed: <名稱>' } }`（ARCHITECTURE §5.1.1）。 */
export function makeTestResumeDbClient(overrides?: Partial<ResumeDbClient>): ResumeDbClient {
  return {
    db: makeTestDbClient(),
    selectPath: () => dbNotStubbed('selectPath'),
    retire: () => dbNotStubbed('retire'),
    deleteRow: () => dbNotStubbed('deleteRow'),
    rpc: () => dbNotStubbed('rpc'),
    removeFile: () => Promise.resolve({ error: { message: 'not stubbed: removeFile' } }),
    ...overrides,
  };
}

export type MemCardRow = { readonly userId: UserId; card: Card };
/** `makeTestCardDb` 共用的記憶體卡片表；不同使用者共用同一個 store 才測得到「各自建卡」。 */
export type MemCardStore = { readonly rows: MemCardRow[] };
export const makeMemCardStore = (): MemCardStore => ({ rows: [] });

const TEST_CARD_USER = UserIdSchema.parse('00000000-0000-4000-8000-0000000000aa');

/**
 * 測試用 CardDb（記憶體版，照 `create_card`／`apply_card_enrichment` 的規則；ARCHITECTURE §4.22.6、§4.17）：
 * 用 `chunkKey` 判斷同一使用者的重複（只給測試用，正式程式不自己算 key）。
 * `news` 且原句為 null 或 `''` 回 `db_failed`、不新增列；重複時只有 `priorityNew = true` 且原卡仍是新卡（collected 且 `dueDate` null）才把 `priorityNew` 設為 true。
 * 覆寫的方法取代預設值；`opts.userId` 是呼叫者，`opts.store` 可在多個使用者之間共用。
 */
export function makeTestCardDb(
  overrides?: Partial<CardDb>,
  opts?: { readonly userId?: UserId; readonly store?: MemCardStore },
): CardDb {
  const userId = opts?.userId ?? TEST_CARD_USER;
  const store = opts?.store ?? makeMemCardStore();
  const keyOf = (chunk: string): string => chunkKey(chunk);
  const find = (id: CardId): MemCardRow | undefined => store.rows.find((r) => r.userId === userId && r.card.id === id);
  return {
    readCard: (id) => Promise.resolve(ok(find(id)?.card ?? null)),
    createCard: (req, priorityNew) => {
      if (req.sourceType === 'news' && (req.sourceSentence === undefined || req.sourceSentence === null || req.sourceSentence === '')) {
        return Promise.resolve(err({ kind: 'db_failed', message: 'create_card failed (22023)' }));
      }
      const key = keyOf(req.chunk);
      const existing = store.rows.find((r) => r.userId === userId && keyOf(r.card.chunk) === key);
      if (existing !== undefined) {
        const s = existing.card.schedule;
        if (priorityNew && s.state === 'collected' && s.dueDate === null) existing.card = { ...existing.card, priorityNew: true };
        return Promise.resolve(ok({ card: existing.card, alreadyCollected: true }));
      }
      const id = CardIdSchema.parse(`00000000-0000-4000-8000-${String(store.rows.length + 1).padStart(12, '0')}`);
      const card: Card = {
        id,
        chunk: req.chunk,
        meaningZh: req.meaningZh ?? null,
        exampleEn: req.exampleEn ?? null,
        synonyms: [...(req.synonyms ?? [])],
        sourceSentence: req.sourceSentence ?? null,
        sourceType: req.sourceType,
        schedule: { state: 'collected', correctCount: 0, intervalStep: 0, dueDate: null },
        priorityNew,
        ttsPath: null,
        generatedBy: null,
        createdAt: '2026-11-27T00:00:00.000Z',
        masteredAt: null,
      };
      store.rows.push({ userId, card });
      return Promise.resolve(ok({ card, alreadyCollected: false }));
    },
    applyCardEnrichment: (id, e) => {
      const row = find(id);
      if (row === undefined) return Promise.resolve(err({ kind: 'not_found', entity: 'card', message: 'card not found' }));
      const c = row.card;
      row.card = {
        ...c,
        exampleEn: c.exampleEn ?? e.exampleEn,
        meaningZh: c.meaningZh ?? e.meaningZh,
        synonyms: c.synonyms.length === 0 ? [...(e.synonyms ?? [])] : c.synonyms,
        generatedBy: c.generatedBy ?? e.generatedBy,
      };
      return Promise.resolve(ok(row.card));
    },
    ...overrides,
  };
}

/** 測試用 UserDb：沒覆寫的方法回 `err({ kind: 'internal', message: 'not stubbed: <名稱>' })`；覆寫的值取代預設值。 */
export function makeTestUserDb(overrides?: Partial<UserDb>): UserDb {
  return {
    insertProviderCall: () => notStubbed('insertProviderCall'),
    insertCheckin: () => notStubbed('insertCheckin'),
    ...overrides,
  };
}
