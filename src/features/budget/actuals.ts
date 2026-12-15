/**
 * ACTUALS DEFINITION (Budget lane D). Lane C (Spending) computes the same thing independently; the coordinator
 * reconciles the two against this wording.
 *
 *   A transaction counts toward a cycle's actual when ALL hold:
 *     - status = 'posted' (staged rows never count);
 *     - is_transfer = false (transfers are never spend);
 *     - posted_on falls inside the cycle (start..end inclusive, using the CURRENT cycle start day).
 *   Its category is resolved to the TOP-LEVEL category (a sub-category rolls up into its parent).
 *     - Top-level category in a budgeted bucket (fixed / non_monthly / flexible):
 *         actual = -(sum of amount_pence)   money out is negative, so spend is positive and a refund
 *         (positive amount) nets the spend down. A category can therefore net below zero.
 *     - Top-level category in bucket 'income' or 'transfer': excluded.
 *     - No category: "uncategorised". Only MONEY OUT (amount < 0) counts, as its own line, in no bucket, and
 *       it is flagged. Uncategorised money IN is not counted anywhere (it could be income or a refund; unknown).
 *
 * `actualsOfTransactions` is the readable reference definition. `fetchActuals` is the SQL implementation; a test
 * asserts the two agree on a mixed dataset.
 */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import type { Bucket, BudgetBucket, IsoDate } from '@/lib/types';

export const BUDGET_BUCKETS: readonly BudgetBucket[] = ['fixed', 'non_monthly', 'flexible'];
export const isBudgetBucket = (b: Bucket | null): b is BudgetBucket => b === 'fixed' || b === 'non_monthly' || b === 'flexible';

export interface ActualTxn {
  status: 'staged' | 'posted';
  isTransfer: boolean;
  amountPence: Pence;
  /** Top-level category id (already rolled up), or null when uncategorised. */
  categoryId: string | null;
}

export interface Actuals {
  /** Net spend per top-level budgeted category (positive = money out). */
  byCategory: Map<string, Pence>;
  uncategorisedPence: Pence;
  uncategorisedCount: number;
}

/** Reference definition. `bucketOf` gives a top-level category's bucket (null if unknown). */
export function actualsOfTransactions(txns: readonly ActualTxn[], bucketOf: (categoryId: string) => Bucket | null): Actuals {
  const byCategory = new Map<string, Pence>();
  let uncategorisedPence = 0;
  let uncategorisedCount = 0;
  for (const t of txns) {
    if (t.status !== 'posted' || t.isTransfer) continue;
    if (t.categoryId === null) {
      if (t.amountPence < 0) {
        uncategorisedPence += -t.amountPence;
        uncategorisedCount += 1;
      }
      continue;
    }
    if (!isBudgetBucket(bucketOf(t.categoryId))) continue;
    byCategory.set(t.categoryId, (byCategory.get(t.categoryId) ?? 0) - t.amountPence);
  }
  return { byCategory, uncategorisedPence, uncategorisedCount };
}

/** SQL implementation of the same definition over [from, to] (inclusive ISO dates). */
export async function fetchActuals(db: Db, from: IsoDate, to: IsoDate): Promise<Actuals> {
  const rows = await db.query<{ top_id: string | null; bucket: Bucket | null; net_out: number; outflow: number; outflow_count: number }>(
    `select coalesce(p.id, c.id) as top_id,
            coalesce(p.bucket, c.bucket) as bucket,
            (-sum(t.amount_pence))::bigint as net_out,
            (-coalesce(sum(t.amount_pence) filter (where t.amount_pence < 0), 0))::bigint as outflow,
            (count(*) filter (where t.amount_pence < 0))::int as outflow_count
       from transactions t
       left join categories c on c.id = t.category_id
       left join categories p on p.id = c.parent_id
      where t.status = 'posted' and not t.is_transfer and t.posted_on between $1::date and $2::date
      group by coalesce(p.id, c.id), coalesce(p.bucket, c.bucket)`,
    [from, to],
  );
  const byCategory = new Map<string, Pence>();
  let uncategorisedPence = 0;
  let uncategorisedCount = 0;
  for (const r of rows) {
    if (r.top_id === null) {
      uncategorisedPence += Number(r.outflow);
      uncategorisedCount += Number(r.outflow_count);
    } else if (isBudgetBucket(r.bucket)) {
      byCategory.set(r.top_id, Number(r.net_out));
    }
  }
  return { byCategory, uncategorisedPence, uncategorisedCount };
}

/** The first cycle-relevant date: earliest posted, non-transfer transaction (null when there is none). */
export async function firstPostedDate(db: Db): Promise<IsoDate | null> {
  const r = await db.maybeOne<{ d: string | null }>(
    `select min(posted_on)::text as d from transactions where status = 'posted' and not is_transfer`,
  );
  return r?.d ?? null;
}
