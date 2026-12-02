// 讀使用者自己的供應商、模型與付費同意（ARCHITECTURE §4.15、§4.12.5；T-055）。
// 只驗證用得到的六個鍵；其他鍵（srs、news…）壞了不影響 /plan/today 與 /tts。讀不到或不合格都回錯誤，不退回預設值（ADR-003）。
import {
  err,
  MonthlyPaidCapNtdSchema,
  ok,
  ProviderSettingsSchema,
  type AppError,
  type Result,
  type Settings,
} from '@english-coach/contracts';
import { z } from 'zod';
import type { SettingsStore } from '../db/settings-store.ts';

export type ProviderPick = Pick<Settings, 'llm' | 'stt' | 'pronunciation' | 'tts' | 'paid_consent_at' | 'monthly_paid_cap_ntd'>;

const ProviderPickSchema = ProviderSettingsSchema.extend({
  paid_consent_at: z.iso.datetime({ offset: true }).nullable().default(null),
  monthly_paid_cap_ntd: MonthlyPaidCapNtdSchema.nullable().default(null),
});

/** 六個鍵以外一律忽略；任何一個不合格回 `internal`，訊息不含設定內容。 */
export const parseProviderPick = (raw: unknown): Result<ProviderPick, AppError> => {
  const parsed = ProviderPickSchema.safeParse(raw);
  if (!parsed.success) return err({ kind: 'internal', message: 'stored provider settings are invalid' });
  return ok(parsed.data);
};

export const loadProviderPick = async (store: SettingsStore): Promise<Result<ProviderPick, AppError>> => {
  const read = await store.read();
  if (!read.ok) return err(read.error);
  return parseProviderPick(read.value.settings);
};
