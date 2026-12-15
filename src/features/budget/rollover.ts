/**
 * ROLLOVER (spec A.4, matches the approved mock-up), pure. Single-cycle, not chained:
 *
 *   rollover into cycle N = max(0, flexible BASE budget(N-1) - flexible actual(N-1))
 *
 * The base budget excludes any rollover received, so underspend older than one cycle is not carried. Overspend
 * floors at 0 (never a negative rollover). When rollover is disabled the result is 0.
 * `actualPence` is net flexible spend (refunds net down); uncategorised spend is in no bucket.
 */
import type { Pence } from '@/lib/money';

export function rolloverFromPrevious(prevBudgetPence: Pence, prevActualPence: Pence, enabled: boolean): Pence {
  if (!enabled) return 0;
  return Math.max(0, prevBudgetPence - prevActualPence);
}
