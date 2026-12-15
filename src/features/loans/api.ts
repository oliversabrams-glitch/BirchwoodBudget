/** CONTRACT (Wave 0). Owned by the One-offs + Loans lane (E), which replaces the body. Other lanes import this. */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import type { IsoDate } from '@/lib/types';

export type LoanView = {
  id: string;
  name: string;
  balancePence: Pence;
  paymentPence: Pence;
  /** null = unknown (e.g. rate unknown and not a fixed schedule). */
  paymentsLeft: number | null;
  payoffDate: IsoDate | null;
  /** Basis points; null = unknown. */
  annualRateBp: number | null;
};

export async function getLoansSummary(db: Db, asOf: IsoDate): Promise<{ totalBalancePence: Pence; loans: LoanView[] }> {
  void db;
  void asOf;
  return { totalBalancePence: 0, loans: [] }; // STUB until lane E
}
