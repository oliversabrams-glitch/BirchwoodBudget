/**
 * Loan amortisation (pure; safe to import from client components).
 *
 * This is a PROJECTION, not a lender's statement. Each monthly period:
 *   interest = round-half-up(balance * annualRateBp / 120000)   (annualRateBp / 10000 / 12), whole pence
 *   balance  = balance + interest - payment                     (the last payment is whatever is left)
 * The first payment falls on the next occurrence of `paymentDay` strictly after `balanceAsOf` (clamped to the
 * month's last day). A null rate is UNKNOWN, never guessed (binding rule 2): the payoff is then unknown.
 * Rate 0 is valid (interest-free). If a payment never exceeds the monthly interest the loan never pays off.
 */
import { daysInMonth, parseIso, toIso } from '@/lib/cycles';
import type { Pence } from '@/lib/money';
import type { IsoDate } from '@/lib/types';

export interface ScheduleInput {
  balancePence: Pence;
  paymentPence: Pence;
  /** Basis points; null = unknown. */
  annualRateBp: number | null;
  balanceAsOf: IsoDate;
  /** 1-31; null = unknown, in which case no payoff DATE is produced (the count still is). */
  paymentDay: number | null;
}

export type Schedule =
  | { status: 'paid_off' }
  | { status: 'rate_unknown' }
  | { status: 'never_pays_off'; monthlyInterestPence: Pence }
  | { status: 'beyond_horizon' }
  | {
      status: 'ok';
      paymentsLeft: number;
      /** null when the payment day is unknown. */
      payoffDate: IsoDate | null;
      totalInterestPence: Pence;
      finalPaymentPence: Pence;
    };

export const MAX_PERIODS = 1200;

/** Monthly interest in whole pence, rounded half-up. */
export function monthlyInterest(balancePence: Pence, annualRateBp: number): Pence {
  return Math.floor((balancePence * annualRateBp + 60000) / 120000);
}

function paymentDate(y: number, m: number, day: number): IsoDate {
  return toIso(y, m, Math.min(day, daysInMonth(y, m)));
}

/** The first payment date strictly after `after`. */
export function firstPaymentDate(after: IsoDate, day: number): IsoDate {
  const { y, m } = parseIso(after);
  const same = paymentDate(y, m, day);
  if (same > after) return same;
  return m === 12 ? paymentDate(y + 1, 1, day) : paymentDate(y, m + 1, day);
}

/** The n-th (0-based) payment date at or after `first`, one per month. */
export function nthPaymentDate(first: IsoDate, day: number, n: number): IsoDate {
  const { y, m } = parseIso(first);
  const idx = y * 12 + (m - 1) + n;
  return paymentDate(Math.floor(idx / 12), (idx % 12) + 1, day);
}

export function projectSchedule(input: ScheduleInput): Schedule {
  const { balancePence, paymentPence, annualRateBp, balanceAsOf, paymentDay } = input;
  if (balancePence <= 0) return { status: 'paid_off' };
  if (annualRateBp === null) return { status: 'rate_unknown' };
  const firstInterest = monthlyInterest(balancePence, annualRateBp);
  if (paymentPence <= 0 || (annualRateBp > 0 && paymentPence <= firstInterest)) {
    return { status: 'never_pays_off', monthlyInterestPence: firstInterest };
  }
  let balance = balancePence;
  let totalInterest = 0;
  for (let n = 1; n <= MAX_PERIODS; n++) {
    const interest = monthlyInterest(balance, annualRateBp);
    totalInterest += interest;
    const owed = balance + interest;
    if (owed <= paymentPence) {
      const first = paymentDay === null ? null : firstPaymentDate(balanceAsOf, paymentDay);
      return {
        status: 'ok',
        paymentsLeft: n,
        payoffDate: first === null || paymentDay === null ? null : nthPaymentDate(first, paymentDay, n - 1),
        totalInterestPence: totalInterest,
        finalPaymentPence: owed,
      };
    }
    balance = owed - paymentPence;
  }
  return { status: 'beyond_horizon' };
}

export interface WhatIf {
  current: Schedule;
  alternative: Schedule;
  /** Both known: positive = sooner. null when either side is unknown. */
  paymentsSooner: number | null;
  /** Both known: positive = interest saved. */
  interestSavedPence: Pence | null;
  /** Extra taken from the flexible budget each month (can be negative). */
  extraPerMonthPence: Pence;
}

export function whatIfPayment(input: ScheduleInput, newPaymentPence: Pence): WhatIf {
  const current = projectSchedule(input);
  const alternative = projectSchedule({ ...input, paymentPence: newPaymentPence });
  const both = current.status === 'ok' && alternative.status === 'ok';
  return {
    current,
    alternative,
    paymentsSooner: both ? current.paymentsLeft - alternative.paymentsLeft : null,
    interestSavedPence: both ? current.totalInterestPence - alternative.totalInterestPence : null,
    extraPerMonthPence: newPaymentPence - input.paymentPence,
  };
}
