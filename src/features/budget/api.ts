/**
 * CONTRACT (Wave 0). Owned by the Budget lane (D), which replaces the bodies. Other lanes import this.
 * `null` = unknown / no budget set for that cycle (never a guessed figure).
 */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import type { CycleId } from '@/lib/types';

export type CycleBudgetSummary = {
  cycleId: CycleId;
  budgetPence: Pence;
  spentPence: Pence;
  byBucket: Record<'fixed' | 'non_monthly' | 'flexible', { budgetPence: Pence; spentPence: Pence }>;
};

export type SafeToSpend = {
  cycleId: CycleId;
  flexibleBudgetPence: Pence;
  rolloverPence: Pence;
  uncoveredOneOffsPence: Pence;
  /** flexibleBudgetPence + rolloverPence - uncoveredOneOffsPence */
  safeToSpendPence: Pence;
};

export async function getCycleBudgetSummary(db: Db, cycleId: CycleId): Promise<CycleBudgetSummary | null> {
  void db;
  void cycleId;
  return null; // STUB until lane D
}

export async function getSafeToSpend(db: Db, cycleId: CycleId): Promise<SafeToSpend | null> {
  void db;
  void cycleId;
  return null; // STUB until lane D
}
