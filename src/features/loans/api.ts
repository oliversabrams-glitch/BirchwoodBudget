/** CONTRACT (Wave 0). Owned by the One-offs + Loans lane (E), which replaces the body. Other lanes import this. */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import type { IsoDate } from '@/lib/types';
import { listLoans, listPayments, type LoanRow } from './repo';
import { firstPaymentDate, nthPaymentDate, projectSchedule, type Schedule } from './schedule';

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
  lender: string | null;
  balanceAsOf: IsoDate;
  paymentDay: number | null;
  /** Why paymentsLeft/payoffDate may be null. */
  payoffStatus: Schedule['status'];
  /** Total projected interest to payoff; null when the payoff is unknown. */
  totalInterestPence: Pence | null;
  /** Human-readable flag for an unknown or impossible payoff; null when the payoff is known. */
  payoffNote: string | null;
};

export function loanView(l: LoanRow): LoanView {
  const s = projectSchedule({ balancePence: l.balancePence, paymentPence: l.paymentPence, annualRateBp: l.annualRateBp, balanceAsOf: l.balanceAsOf, paymentDay: l.paymentDay });
  const base = {
    id: l.id, name: l.name, lender: l.lender, balancePence: l.balancePence, paymentPence: l.paymentPence,
    annualRateBp: l.annualRateBp, balanceAsOf: l.balanceAsOf, paymentDay: l.paymentDay, payoffStatus: s.status,
  };
  switch (s.status) {
    case 'ok':
      return { ...base, paymentsLeft: s.paymentsLeft, payoffDate: s.payoffDate, totalInterestPence: s.totalInterestPence,
        payoffNote: s.payoffDate === null ? 'Payment day not set, so no payoff date' : null };
    case 'paid_off':
      return { ...base, paymentsLeft: 0, payoffDate: null, totalInterestPence: 0, payoffNote: null };
    case 'rate_unknown':
      return { ...base, paymentsLeft: null, payoffDate: null, totalInterestPence: null, payoffNote: 'Unknown: rate not set' };
    case 'never_pays_off':
      return { ...base, paymentsLeft: null, payoffDate: null, totalInterestPence: null, payoffNote: 'Never pays off: the payment does not cover the monthly interest' };
    case 'beyond_horizon':
      return { ...base, paymentsLeft: null, payoffDate: null, totalInterestPence: null, payoffNote: 'Payoff is more than 100 years away' };
  }
}

export async function getLoansSummary(db: Db, asOf: IsoDate): Promise<{ totalBalancePence: Pence; loans: LoanView[] }> {
  void asOf;
  const loans = (await listLoans(db)).map(loanView);
  return { totalBalancePence: loans.reduce((a, l) => a + l.balancePence, 0), loans };
}

/**
 * Scheduled loan payments (payment day each month, after the balance date) from `from` to `to` inclusive, skipping
 * a month in which a payment is already recorded. Used by pots/api getComingUp.
 */
export async function listActiveLoanSchedules(db: Db, from: IsoDate, to: IsoDate): Promise<{ name: string; date: IsoDate; amountPence: Pence }[]> {
  const [loans, payments] = await Promise.all([listLoans(db), listPayments(db)]);
  const out: { name: string; date: IsoDate; amountPence: Pence }[] = [];
  for (const l of loans) {
    if (l.paymentDay === null || l.balancePence <= 0) continue;
    const s = projectSchedule({ balancePence: l.balancePence, paymentPence: l.paymentPence, annualRateBp: l.annualRateBp, balanceAsOf: l.balanceAsOf, paymentDay: l.paymentDay });
    const count = s.status === 'ok' ? s.paymentsLeft : 120; // payoff unknown: still show payments in the window
    const first = firstPaymentDate(l.balanceAsOf, l.paymentDay);
    for (let n = 0; n < count; n++) {
      const date = nthPaymentDate(first, l.paymentDay, n);
      if (date > to) break;
      if (date < from) continue;
      const paidThisMonth = payments.some((p) => p.loanId === l.id && p.paidOn.slice(0, 7) === date.slice(0, 7));
      if (!paidThisMonth) out.push({ name: l.name, date, amountPence: s.status === 'ok' && n === s.paymentsLeft - 1 ? s.finalPaymentPence : l.paymentPence });
    }
  }
  return out;
}

