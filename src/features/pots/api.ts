/**
 * CONTRACT (Wave 0). Owned by the One-offs + Loans lane (E), which replaces the bodies. Other lanes import this.
 */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import type { CycleId, IsoDate } from '@/lib/types';
import { NotImplemented } from '@/lib/types';

export type PotView = {
  id: string;
  name: string;
  targetPence: Pence;
  dueOn: IsoDate;
  savedPence: Pence;
  remainingPence: Pence;
  /** Cycles left to save in (before the cycle containing the due date). */
  cyclesLeft: number;
  /** remainingPence / cyclesLeft, as whole pence (see lane E for the rounding rule). */
  perCyclePence: Pence;
  /** Display only, 0-100. */
  percentSaved: number;
  coveredNote: string | null;
};

export type OneOffWarning = {
  /** The pot that covers it, if any. */
  potId: string | null;
  name: string;
  amountPence: Pence;
  dueOn: IsoDate;
  cycleId: CycleId;
  /** True when the pot will hold the full amount by the due date. */
  covered: boolean;
  /** 0 when covered. */
  shortfallPence: Pence;
  /** That cycle's flexible budget before and after the shortfall; null when unknown. */
  flexibleBeforePence: Pence | null;
  flexibleAfterPence: Pence | null;
  /** True once the user has chosen "plan the cycle around it". */
  planned: boolean;
};

export type ComingUpItem = {
  label: string;
  date: IsoDate;
  /** null = amount unknown. */
  amountPence: Pence | null;
  kind: 'bill' | 'transfer' | 'loan' | 'one_off' | 'subscription';
  /** Transfers (e.g. the Amex payment) are shown but are not spend. */
  isTransfer: boolean;
};

export async function getPotsSummary(db: Db, asOf: IsoDate): Promise<{ intoPotsPerCyclePence: Pence; pots: PotView[] }> {
  void db;
  void asOf;
  return { intoPotsPerCyclePence: 0, pots: [] }; // STUB until lane E
}

export async function getOneOffWarnings(db: Db, asOf: IsoDate): Promise<OneOffWarning[]> {
  void db;
  void asOf;
  return []; // STUB until lane E
}

export async function getComingUp(db: Db, asOf: IsoDate, cycles: number): Promise<ComingUpItem[]> {
  void db;
  void asOf;
  void cycles;
  return []; // STUB until lane E
}

/**
 * "Plan the cycle around it" (spec A.7): records that the given cycle's flexible budget absorbs this pot's
 * shortfall, for that cycle only. Idempotent. Lane E implements.
 */
export async function planCycleAroundWarning(db: Db, potId: string, cycleId: CycleId): Promise<void> {
  void db; void potId; void cycleId;
  throw new NotImplemented('planCycleAroundWarning (lane E)');
}
