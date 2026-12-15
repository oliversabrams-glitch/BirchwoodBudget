/** CONTRACT (Wave 0). Owned by the Subscriptions + Insights lane (F), which replaces the body. Other lanes import this. */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';

export type Pointer = {
  id: string;
  title: string;
  annualSavingPence: Pence;
  /** Where the evidence lives, e.g. '/insights#<id>' or a filtered '/query?...' URL. */
  evidenceHref: string;
};

/** The top `n` pointers by annual saving, largest first. */
export async function getTopPointers(db: Db, n: number): Promise<Pointer[]> {
  void db;
  void n;
  return []; // STUB until lane F
}
