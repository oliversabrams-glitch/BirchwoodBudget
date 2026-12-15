/**
 * One-off pot maths (pure). All money is integer pence.
 *
 * Per-cycle amount = remaining / cyclesLeft, ROUNDED UP to the whole penny so the target is met
 * (a derived display figure; nothing stored). `cyclesLeft` counts the cycles in which money can still be put
 * aside: from the current cycle (inclusive) up to, but not including, the cycle that contains the due date.
 * A due date in the current cycle or earlier means 0 cycles left: "due now", showing the whole remaining amount.
 */
import { cycleCount, cycleOf } from '@/lib/cycles';
import type { Pence } from '@/lib/money';
import type { CycleId, IsoDate } from '@/lib/types';

export function cyclesLeft(currentCycle: CycleId, dueCycle: CycleId): number {
  return Math.max(0, cycleCount(currentCycle, dueCycle) - 1);
}

export function perCyclePence(remainingPence: Pence, cycles: number): Pence {
  if (remainingPence <= 0) return 0;
  if (cycles <= 0) return remainingPence;
  return Math.floor((remainingPence + cycles - 1) / cycles);
}

export function dueCycleOf(dueOn: IsoDate, startDay: number): CycleId {
  return cycleOf(dueOn, startDay).id;
}

export interface Contribution { cycleId: CycleId; amountPence: Pence }

/**
 * What the pot will hold by the due date IF it keeps receiving what it last received. A projection from
 * recorded contributions only: with none recorded, nothing more is assumed. If the current cycle's contribution
 * is already recorded it is already in `savedPence`, so projection starts next cycle.
 */
export function projectedSaved(
  savedPence: Pence, contributions: readonly Contribution[], currentCycle: CycleId, dueCycle: CycleId,
): Pence {
  if (contributions.length === 0) return savedPence;
  const latest = [...contributions].sort((a, b) => (a.cycleId < b.cycleId ? -1 : a.cycleId > b.cycleId ? 1 : 0)).at(-1)!;
  const currentDone = contributions.some((c) => c.cycleId === currentCycle);
  const firstFuture = currentDone ? cycleCount(currentCycle, currentCycle) : 0; // 1 if done else 0
  const future = Math.max(0, cyclesLeft(currentCycle, dueCycle) - firstFuture);
  return savedPence + Math.max(0, latest.amountPence) * future;
}
