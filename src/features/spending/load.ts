import { listCategories } from '@/lib/data/categories';
import { getCycleStartDay, lastClosedCycle } from '@/lib/data/cycle';
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import {
  buildSpendHistory, fetchBudgets, fetchSpendDays, fetchUncategorisedInflow, historyCycles, type SpendHistory,
} from './spend';

export interface SpendingData {
  history: SpendHistory;
  /** category id -> effective budget per cycle (aligned with history.cycles); null = no budget set. */
  budgets: Record<string, (Pence | null)[]>;
  /** Uncategorised money in, over the 12 cycles: not counted as spend. */
  uncategorisedInflow: { pence: Pence; count: number };
  lastClosedId: string;
}

/** Everything the Spending screen needs, for the 12 cycles ending at the last closed cycle. */
export async function loadSpendingData(db: Db): Promise<SpendingData> {
  const [startDay, last, categories] = await Promise.all([
    getCycleStartDay(db), lastClosedCycle(db), listCategories(db, { includeArchived: true }),
  ]);
  const cycles = historyCycles(last.id, startDay);
  const from = cycles[0].start;
  const to = cycles[cycles.length - 1].end;
  const [rows, budgets, uncategorisedInflow] = await Promise.all([
    fetchSpendDays(db, from, to),
    fetchBudgets(db, cycles.map((c) => c.id)),
    fetchUncategorisedInflow(db, from, to),
  ]);
  return {
    history: buildSpendHistory(rows, cycles, categories),
    budgets: Object.fromEntries(budgets),
    uncategorisedInflow,
    lastClosedId: last.id,
  };
}
