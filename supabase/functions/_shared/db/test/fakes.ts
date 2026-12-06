import { err, NtdSchema, ok, type AppError, type Result } from '@english-coach/contracts';
import type { DbClient, DbResponse } from '../client.ts';
import type { PlanStore } from '../plan-store.ts';
import type { ResumeDbClient } from '../resume-store.ts';
import type { SettingsStore } from '../settings-store.ts';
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
    upload: () => notStubbed('upload'),
    signedUrl: () => notStubbed('signedUrl'),
    recordCall: () => notStubbed('recordCall'),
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

/** 測試用 UserDb：沒覆寫的方法回 `err({ kind: 'internal', message: 'not stubbed: <名稱>' })`；覆寫的值取代預設值。 */
export function makeTestUserDb(overrides?: Partial<UserDb>): UserDb {
  return {
    insertProviderCall: () => notStubbed('insertProviderCall'),
    insertCheckin: () => notStubbed('insertCheckin'),
    ...overrides,
  };
}
