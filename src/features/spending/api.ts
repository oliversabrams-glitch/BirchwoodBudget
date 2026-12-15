/**
 * CONTRACT (Wave 0). Owned by the Spending lane (C). Other lanes import this.
 * Returns spend per bucket per cycle, as positive pence, from POSTED ledger rows only (transfers and income excluded).
 * Cycles with no rows may be omitted.
 *
 * Same spend definition as the Spending screen (see spend.ts). Refunds net against their bucket, so a bucket can in
 * principle be negative. Uncategorised spend has no bucket and is NOT included here (a bucket is never guessed): the
 * Spending screen shows it as its own row.
 */
import { cycleById, cycleOf } from '@/lib/cycles';
import { getCycleStartDay } from '@/lib/data/cycle';
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import type { Bucket, CycleId } from '@/lib/types';
import { fetchSpendDays, SPEND_BUCKETS } from './spend';

export async function getBucketTotalsByCycle(
  db: Db,
  cycleIds: CycleId[],
): Promise<{ cycleId: CycleId; bucket: Bucket; spentPence: Pence }[]> {
  if (cycleIds.length === 0) return [];
  const startDay = await getCycleStartDay(db);
  const wanted = new Set(cycleIds);
  const cycles = [...wanted].map((id) => cycleById(id, startDay));
  const from = cycles.reduce((m, c) => (c.start < m ? c.start : m), cycles[0].start);
  const to = cycles.reduce((m, c) => (c.end > m ? c.end : m), cycles[0].end);
  const rows = await fetchSpendDays(db, from, to);
  const totals = new Map<string, Pence>();
  for (const r of rows) {
    if (r.bucket === null || !(SPEND_BUCKETS as readonly string[]).includes(r.bucket)) continue;
    const id = cycleOf(r.postedOn, startDay).id;
    if (!wanted.has(id)) continue;
    const key = `${id}|${r.bucket}`;
    totals.set(key, (totals.get(key) ?? 0) + r.spentPence);
  }
  const out: { cycleId: CycleId; bucket: Bucket; spentPence: Pence }[] = [];
  for (const id of [...wanted]) {
    for (const b of SPEND_BUCKETS) {
      const v = totals.get(`${id}|${b}`);
      if (v !== undefined) out.push({ cycleId: id, bucket: b, spentPence: v });
    }
  }
  return out;
}
