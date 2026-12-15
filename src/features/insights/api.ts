/** CONTRACT. Owned by the Subscriptions + Insights lane (F). Other lanes import this. */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import { computeInsights, listStoredPointers } from './repo';

export type Pointer = {
  id: string;
  title: string;
  annualSavingPence: Pence;
  /** Where the evidence lives, e.g. '/insights#<id>' or a filtered '/query?...' URL. */
  evidenceHref: string;
};

export { computeInsights, listStoredPointers } from './repo';
export type { StoredPointer } from './repo';

/** The top `n` pointers by annual saving, largest first. Recomputes first so it never shows stale figures. */
export async function getTopPointers(db: Db, n: number): Promise<Pointer[]> {
  if (!Number.isInteger(n) || n <= 0) return [];
  await computeInsights(db);
  const all = await listStoredPointers(db);
  return all.slice(0, n).map((p) => ({ id: p.id, title: p.title, annualSavingPence: p.annualSavingPence, evidenceHref: p.href }));
}
