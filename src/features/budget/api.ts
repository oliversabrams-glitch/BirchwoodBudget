/**
 * CONTRACT (Wave 0). Owned by the Budget lane (D), which replaces the bodies. Other lanes import this.
 * `null` = unknown / no budget set for that cycle (never a guessed figure).
 */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import type { CycleId } from '@/lib/types';
import { getCycleSummary, getSafeToSpendDetail } from './service';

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

/** Budget vs net spend per bucket for a cycle. null when no budget is set for it. */
export async function getCycleBudgetSummary(db: Db, cycleId: CycleId): Promise<CycleBudgetSummary | null> {
  return getCycleSummary(db, cycleId);
}

/**
 * Safe-to-spend for a cycle (spec A.9). null = unknown (never a guess); use `getSafeToSpendDetail`
 * from './service' to get the reason, the planned-around one-offs and whether the rollover is provisional.
 * `flexibleBudgetPence` is net of any one-off the user has planned the cycle around.
 */
export async function getSafeToSpend(db: Db, cycleId: CycleId): Promise<SafeToSpend | null> {
  const d = await getSafeToSpendDetail(db, cycleId);
  return d.known ? d.value : null;
}

export { getSafeToSpendDetail } from './service';
export type { SafeToSpendDetail } from './service';
