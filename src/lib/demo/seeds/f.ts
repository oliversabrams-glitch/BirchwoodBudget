import { computePointers, storePointers } from '@/features/insights/repo';
import { normaliseMerchant } from '@/features/subscriptions/normalise';
import { detectCandidates } from '@/features/subscriptions/repo';
import type { Db } from '@/lib/db/types';

/**
 * Demo seed extension for Subscriptions and Insights (sample data). The core seed writes the seven sample
 * subscriptions. Detection also finds other recurring sample charges (mortgage, council tax, insurance, ...), which are
 * not subscriptions: they are stored as 'ignored' so the screen shows the mock-up's seven. Then insight pointers are stored.
 */
export async function seed(db: Db, userId: string): Promise<void> {
  const existing = await db.query<{ merchant: string; account_id: string | null }>('select merchant, account_id from subscriptions');
  const have = new Set(existing.map((s) => `${normaliseMerchant(s.merchant)}|${s.account_id}`));
  for (const c of await detectCandidates(db)) {
    if (have.has(`${c.key}|${c.accountId}`)) continue;
    await db.query(
      `insert into subscriptions (owner_id, merchant, account_id, cadence, last_amount_pence, first_seen_on, last_seen_on, status)
       values ($1, $2, $3, $4, $5, $6, $7, 'ignored')`,
      [userId, c.merchant, c.accountId, c.det.cadence, c.det.lastAmountPence, c.det.firstSeenOn, c.det.lastSeenOn],
    );
  }
  await storePointers(db, await computePointers(db), userId);
}
