/**
 * CONTRACT (Wave 0). Owned by the Spending lane (C), which replaces the body. Other lanes import this.
 * Returns spend per bucket per cycle, as positive pence, from POSTED ledger rows only (transfers and income excluded).
 * Cycles with no rows may be omitted.
 */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import type { Bucket, CycleId } from '@/lib/types';

export async function getBucketTotalsByCycle(
  db: Db,
  cycleIds: CycleId[],
): Promise<{ cycleId: CycleId; bucket: Bucket; spentPence: Pence }[]> {
  void db;
  void cycleIds;
  return []; // STUB until lane C: empty, never invented numbers
}
