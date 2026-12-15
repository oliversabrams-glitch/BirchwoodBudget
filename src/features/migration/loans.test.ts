import { describe, expect, it } from 'vitest';
import { asUser, createUser } from '@/test/db';
import { applyLoans, planLoans } from './loans';
import { count, setup } from './testkit';

const AS_OF = '2027-01-31';
const sample = {
  loans: [
    { id: 'a1', direction: 'owe', name: 'Sample loan', total: 1200, monthly: 100.5, startDate: 'Jan 2026', notes: 'n' },
    { id: 'b2', direction: 'owed', name: 'Owed to us', total: 50, monthly: 0, startDate: '', notes: '' },
  ],
  payments: [
    { id: 'p1', loanId: 'a1', date: '01.02.2026', amount: 100.5, notes: '' },
    { id: 'p2', loanId: 'a1', date: '2026-03-01', amount: '200', notes: '' },
    { id: 'p3', loanId: 'b2', date: '01.02.2026', amount: 5, notes: '' },
    { id: 'p4', loanId: 'zz', date: '01.02.2026', amount: 5, notes: '' },
  ],
};
const plan = (db: Parameters<typeof planLoans>[0], v: unknown) => planLoans(db, typeof v === 'string' ? v : JSON.stringify(v), { balanceAsOf: AS_OF });

describe('planLoans', () => {
  it('rejects invalid JSON, wrong shapes and a bad --as-of', async () => {
    const { db } = await setup();
    expect((await plan(db, 'not json')).report.rejected).toMatch(/not valid JSON/);
    expect((await plan(db, [])).report.rejected).toMatch(/JSON object/);
    expect((await plan(db, { loans: 'x' })).report.rejected).toMatch(/"loans" must be a list/);
    expect((await plan(db, { loans: [], payments: {} })).report.rejected).toMatch(/"payments" must be a list/);
    expect((await planLoans(db, '{"loans":[]}', { balanceAsOf: '31/01/2027' })).report.rejected).toMatch(/--as-of/);
  });

  it('maps an owed loan exactly in pence and flags owed-to-you, orphan payments and unknown fields', async () => {
    const { db } = await setup();
    const withUnknown = { ...sample, extra: 1, loans: [{ ...sample.loans[0], rate: 5 }, sample.loans[1]] };
    const { report, loans } = await plan(db, withUnknown);
    expect(report.rejected).toBeNull();
    expect(loans).toHaveLength(1);
    expect(loans[0]).toMatchObject({ name: 'Sample loan', openingPence: 120000, paymentPence: 10050, balancePence: 120000 - 10050 - 20000 });
    expect(loans[0].payments.map((p) => [p.paidOn, p.amountPence])).toEqual([['2026-02-01', 10050], ['2026-03-01', 20000]]);
    expect(report.skips.owed_to_you_has_no_equivalent).toEqual([2]);
    expect(report.skips.payment_for_a_skipped_loan).toEqual([3]);
    expect(report.skips.payment_for_unknown_loan).toEqual([4]);
    expect(report.notes.join(' ')).toMatch(/1 unknown top-level field/);
    expect(report.notes.join(' ')).toMatch(/1 unknown field\(s\) on loans\/payments were NOT imported/);
  });

  it('skips loans with unreadable money, duplicate ids, or payments exceeding the total (no rounding, no guessing)', async () => {
    const { db } = await setup();
    const { report, loans } = await plan(db, {
      loans: [
        { id: '1', direction: 'owe', name: 'Bad total', total: 'lots', monthly: 0 },
        { id: '2', direction: 'owe', name: 'Third decimal', total: 100, monthly: 1.005 },
        { id: '3', direction: 'owe', name: 'Over paid', total: 10, monthly: 0 },
        { id: '3', direction: 'owe', name: 'Dup id', total: 10, monthly: 0 },
        { id: '4', direction: 'sideways', name: 'Odd direction', total: 10 },
        { id: '5', direction: 'owe', name: 'Irregular', total: 75.25 },
      ],
      payments: [{ id: 'p', loanId: '3', date: '01.01.2026', amount: 10.01 }],
    });
    expect(loans.map((l) => [l.name, l.paymentPence])).toEqual([['Irregular', 0]]);
    expect(Object.keys(report.skips).sort()).toEqual([
      'direction_missing_or_unknown', 'duplicate_id', 'monthly_unreadable', 'payments_exceed_total', 'total_missing_or_unreadable',
    ]);
  });

  it('flags payments with unreadable dates/amounts without importing them', async () => {
    const { db } = await setup();
    const { report, loans } = await plan(db, {
      loans: [{ id: '1', direction: 'owe', name: 'L', total: 100, monthly: 10 }],
      payments: [
        { loanId: '1', date: 'last Tuesday', amount: 5 },
        { loanId: '1', date: '01.01.2026', amount: 0 },
        { loanId: '1', date: '01.01.2026', amount: 5 },
      ],
    });
    expect(loans[0].payments).toHaveLength(1);
    expect(report.skips.payment_date_unreadable).toEqual([1]);
    expect(report.skips.payment_amount_unreadable).toEqual([2]);
  });

  it('dry run writes nothing; apply writes loans and payments under the user; re-run skips; other users see nothing', async () => {
    const { root, db } = await setup();
    const p = await plan(db, sample);
    expect(await count(db, 'loans')).toBe(0);
    await applyLoans(db, p.loans, AS_OF);
    const loan = await db.one<{ opening_balance_pence: number; balance_pence: number; payment_pence: number; balance_as_of: string; annual_rate_bp: number | null }>(
      'select opening_balance_pence, balance_pence, payment_pence, balance_as_of, annual_rate_bp from loans',
    );
    expect(loan).toEqual({ opening_balance_pence: 120000, balance_pence: 89950, payment_pence: 10050, balance_as_of: AS_OF, annual_rate_bp: null });
    expect(await count(db, 'loan_payments')).toBe(2);
    expect((await plan(db, sample)).loans).toEqual([]);
    const other = asUser(root, await createUser(root));
    expect(await count(other, 'loans')).toBe(0);
    expect(await count(other, 'loan_payments')).toBe(0);
  });
});
