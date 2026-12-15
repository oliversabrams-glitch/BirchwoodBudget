import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getLoansSummary } from './api';
import { archiveLoan, createLoan, listPayments, recordPayment, updateLoan } from './repo';
import { firstPaymentDate, monthlyInterest, nthPaymentDate, projectSchedule, whatIfPayment, type ScheduleInput } from './schedule';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';

const base: ScheduleInput = { balancePence: 0, paymentPence: 0, annualRateBp: 0, balanceAsOf: '2026-11-23', paymentDay: 15 };

describe('monthly interest', () => {
  it('is balance x bp / 120000 rounded half-up to the penny', () => {
    expect(monthlyInterest(120000, 1200)).toBe(1200); // £1,200 at 12% -> £12.00 a month
    expect(monthlyInterest(100, 1200)).toBe(1); // exactly 1.00p
    expect(monthlyInterest(150, 100)).toBe(0); // 0.125p -> 0
  });
  it('rounds exact halves up', () => {
    expect(monthlyInterest(1, 60000)).toBe(1); // 0.5 -> 1
    expect(monthlyInterest(1, 59999)).toBe(0); // just under half
    expect(monthlyInterest(3, 20000)).toBe(1); // 0.5 -> 1
  });
});

describe('payment dates', () => {
  it('starts on the next payment day strictly after the balance date', () => {
    expect(firstPaymentDate('2026-11-23', 15)).toBe('2026-12-15');
    expect(firstPaymentDate('2026-12-15', 15)).toBe('2027-01-15'); // same day is not "after"
    expect(firstPaymentDate('2026-12-10', 15)).toBe('2026-12-15');
    expect(firstPaymentDate('2026-12-20', 15)).toBe('2027-01-15'); // across the year end
  });
  it('clamps to the last day of short months', () => {
    expect(firstPaymentDate('2027-01-31', 31)).toBe('2027-02-28');
    expect(nthPaymentDate('2027-01-31', 31, 1)).toBe('2027-02-28');
    expect(nthPaymentDate('2027-01-31', 31, 2)).toBe('2027-03-31');
    expect(nthPaymentDate('2028-01-31', 31, 1)).toBe('2028-02-29');
  });
});

describe('amortisation', () => {
  it('interest-free: hand-computed 350 at 100 a month is 4 payments, last 50', () => {
    const s = projectSchedule({ ...base, balancePence: 35000, paymentPence: 10000 });
    expect(s).toEqual({ status: 'ok', paymentsLeft: 4, payoffDate: '2027-03-15', totalInterestPence: 0, finalPaymentPence: 5000 });
  });

  it('exact multiple has no short final payment', () => {
    const s = projectSchedule({ ...base, balancePence: 360000, paymentPence: 20000 });
    expect(s).toMatchObject({ status: 'ok', paymentsLeft: 18, payoffDate: '2028-05-15', finalPaymentPence: 20000 });
  });

  it('with interest: hand-computed 1000.00 at 12% (1200bp), 600.00 a month', () => {
    // m1: interest 10.00 -> owed 1010.00 -> pay 600 -> 410.00
    // m2: interest 4.10  -> owed 414.10  <= 600 -> final payment 414.10
    const s = projectSchedule({ ...base, balancePence: 100000, paymentPence: 60000, annualRateBp: 1200 });
    expect(s).toEqual({ status: 'ok', paymentsLeft: 2, payoffDate: '2027-01-15', totalInterestPence: 1410, finalPaymentPence: 41410 });
  });

  it('rounds each period half-up', () => {
    // 1.00 at 6% a year: 100p x 600 / 120000 = 0.5p -> 1p. owed 101, payment 101 clears it in one period.
    expect(projectSchedule({ ...base, balancePence: 100, paymentPence: 101, annualRateBp: 600 }))
      .toMatchObject({ status: 'ok', paymentsLeft: 1, totalInterestPence: 1, finalPaymentPence: 101 });
  });

  it('an unknown rate makes the payoff unknown, never a guess', () => {
    expect(projectSchedule({ ...base, balancePence: 180000, paymentPence: 15000, annualRateBp: null })).toEqual({ status: 'rate_unknown' });
  });

  it('a payment that does not exceed the monthly interest never pays off', () => {
    // 10,000.00 at 12% = 100.00 a month interest
    expect(projectSchedule({ ...base, balancePence: 1000000, paymentPence: 10000, annualRateBp: 1200 }))
      .toEqual({ status: 'never_pays_off', monthlyInterestPence: 10000 });
    expect(projectSchedule({ ...base, balancePence: 1000000, paymentPence: 9999, annualRateBp: 1200 }).status).toBe('never_pays_off');
    expect(projectSchedule({ ...base, balancePence: 1000000, paymentPence: 10001, annualRateBp: 1200 }).status).toBe('ok');
    expect(projectSchedule({ ...base, balancePence: 1000, paymentPence: 0, annualRateBp: 0 }).status).toBe('never_pays_off');
  });

  it('a zero balance is paid off; an unknown payment day gives the count but no date', () => {
    expect(projectSchedule({ ...base, balancePence: 0, paymentPence: 100 })).toEqual({ status: 'paid_off' });
    expect(projectSchedule({ ...base, balancePence: 20000, paymentPence: 10000, paymentDay: null }))
      .toMatchObject({ status: 'ok', paymentsLeft: 2, payoffDate: null });
  });
});

describe('what-if', () => {
  it('interest-free: more per month brings the date forward, no interest saved', () => {
    const w = whatIfPayment({ ...base, balancePence: 360000, paymentPence: 20000 }, 30000);
    expect(w.current).toMatchObject({ paymentsLeft: 18, payoffDate: '2028-05-15' });
    expect(w.alternative).toMatchObject({ paymentsLeft: 12, payoffDate: '2027-11-15' });
    expect(w.paymentsSooner).toBe(6);
    expect(w.interestSavedPence).toBe(0);
    expect(w.extraPerMonthPence).toBe(10000);
  });

  it('with interest the difference includes interest saved', () => {
    const w = whatIfPayment({ ...base, balancePence: 100000, paymentPence: 30000, annualRateBp: 1200 }, 60000);
    // current: 1000 -> +10.00 -> 710 -> +7.10 -> 417.10 -> +4.17 -> 221.27 -> +2.21 -> 123.48... computed by the same rules below
    expect(w.alternative).toMatchObject({ paymentsLeft: 2, totalInterestPence: 1410 });
    expect(w.current.status).toBe('ok');
    if (w.current.status !== 'ok') return;
    expect(w.paymentsSooner).toBe(w.current.paymentsLeft - 2);
    expect(w.interestSavedPence).toBe(w.current.totalInterestPence - 1410);
    expect(w.interestSavedPence).toBeGreaterThan(0);
  });

  it('unknown rate: no comparison', () => {
    const w = whatIfPayment({ ...base, balancePence: 180000, paymentPence: 15000, annualRateBp: null }, 20000);
    expect(w.paymentsSooner).toBeNull();
    expect(w.interestSavedPence).toBeNull();
  });

  it('a lower payment can turn a payoff into never', () => {
    const w = whatIfPayment({ ...base, balancePence: 1000000, paymentPence: 20000, annualRateBp: 1200 }, 5000);
    expect(w.alternative.status).toBe('never_pays_off');
    expect(w.paymentsSooner).toBeNull();
  });
});

let admin: TestDb;
beforeAll(async () => { admin = await createTestDb(); });
afterAll(async () => { await admin.pg.close(); });
const fresh = async (): Promise<Db> => asUser(admin, await createUser(admin));

describe('loans repository and summary', () => {
  it('summarises balance, count and payoff; flags the unknown rate', async () => {
    const db = await fresh();
    await createLoan(db, { name: 'Car repair', lender: 'Sample Finance Ltd', balancePence: 180000, balanceAsOf: '2026-11-23', paymentPence: 15000, paymentDay: 15, annualRateBp: null });
    await createLoan(db, { name: 'Family', lender: 'Family', balancePence: 360000, balanceAsOf: '2026-11-23', paymentPence: 20000, paymentDay: 15, annualRateBp: 0 });
    const s = await getLoansSummary(db, '2026-12-10');
    expect(s.totalBalancePence).toBe(540000);
    const car = s.loans.find((l) => l.name === 'Car repair')!;
    expect(car).toMatchObject({ paymentsLeft: null, payoffDate: null, annualRateBp: null, payoffStatus: 'rate_unknown', payoffNote: 'Unknown: rate not set' });
    const fam = s.loans.find((l) => l.name === 'Family')!;
    expect(fam).toMatchObject({ paymentsLeft: 18, payoffDate: '2028-05-15', annualRateBp: 0, payoffNote: null });
  });

  it('records manual and ledger-linked payments, edits and archives', async () => {
    const db = await fresh();
    const id = await createLoan(db, { name: 'L', lender: null, balancePence: 10000, balanceAsOf: '2026-11-23', paymentPence: 5000, paymentDay: null, annualRateBp: 0 });
    await recordPayment(db, { loanId: id, paidOn: '2026-12-15', amountPence: 5000 });
    expect(await listPayments(db, id)).toMatchObject([{ paidOn: '2026-12-15', amountPence: 5000, transactionId: null }]);
    await updateLoan(db, id, { name: 'L2', lender: null, balancePence: 5000, balanceAsOf: '2026-12-15', paymentPence: 5000, paymentDay: 15, annualRateBp: 0 });
    expect((await getLoansSummary(db, '2026-12-16')).loans[0]).toMatchObject({ name: 'L2', balancePence: 5000, paymentsLeft: 1, payoffDate: '2027-01-15' });
    await archiveLoan(db, id);
    expect((await getLoansSummary(db, '2026-12-16')).loans).toEqual([]);
  });

  it('is isolated per user', async () => {
    const a = await fresh();
    const b = await fresh();
    const id = await createLoan(a, { name: 'Mine', lender: null, balancePence: 1, balanceAsOf: '2026-11-23', paymentPence: 1, paymentDay: 1, annualRateBp: 0 });
    expect((await getLoansSummary(b, '2026-12-10')).loans).toEqual([]);
    await recordPayment(a, { loanId: id, paidOn: '2026-12-15', amountPence: 1 });
    expect(await listPayments(b)).toEqual([]);
    expect(await listPayments(a)).toHaveLength(1);
    // b cannot change or archive a's loan: RLS makes the row invisible to the update
    await archiveLoan(b, id);
    expect((await getLoansSummary(a, '2026-12-10')).loans).toHaveLength(1);
  });
});

describe('parseRateBp', () => {
  it('converts percent text to basis points; blank is unknown, 0 is a real rate', async () => {
    const { parseRateBp } = await import('./rate');
    expect(parseRateBp('7.9')).toBe(790);
    expect(parseRateBp('7.95%')).toBe(795);
    expect(parseRateBp('12')).toBe(1200);
    expect(parseRateBp('0')).toBe(0);
    expect(parseRateBp('')).toBeNull();
    expect(parseRateBp('  ')).toBeNull();
    expect(() => parseRateBp('7.999')).toThrow();
    expect(() => parseRateBp('abc')).toThrow();
    expect(() => parseRateBp('-1')).toThrow();
  });
});
