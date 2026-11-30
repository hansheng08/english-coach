// 本月付費用量（ARCHITECTURE §4.15.6、ADR-019 決定 4）：台北日曆月內 tier = 'paid' 的 provider_call.cost_ntd 加總。
import { err, NtdSchema, ok, type AppError, type Ntd, type Result, type UserId } from '@english-coach/contracts';
import { z } from 'zod';
import { runDb, type PlanDbClient } from './client.ts';

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 台北日曆月的起算點（該月 1 日 00:00 台北時間對應的瞬間）。 */
export function taipeiMonthStart(now: Date): Date {
  const t = new Date(now.getTime() + TAIPEI_OFFSET_MS);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1) - TAIPEI_OFFSET_MS);
}

const RowsSchema = z.array(z.object({ cost_ntd: z.number().int().nonnegative() }));

export async function sumPaidUsageThisMonthNtd(
  client: PlanDbClient,
  userId: UserId,
  now: Date,
): Promise<Result<Ntd, AppError>> {
  const res = await runDb('select provider_call usage', () =>
    client
      .from('provider_call')
      .select('cost_ntd')
      .eq('user_id', userId)
      .eq('tier', 'paid')
      .gte('created_at', taipeiMonthStart(now).toISOString()),
  );
  if (!res.ok) return err(res.error);
  const rows = RowsSchema.safeParse(res.value ?? []);
  if (!rows.success) return err({ kind: 'db_failed', message: 'select provider_call returned an unexpected shape' });
  const total = NtdSchema.safeParse(rows.data.reduce((sum, r) => sum + r.cost_ntd, 0));
  return total.success ? ok(total.data) : err({ kind: 'db_failed', message: 'provider_call usage out of range' });
}
