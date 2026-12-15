/** Repository for loans and loan payments. Parameterised SQL only. */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import type { IsoDate } from '@/lib/types';

export interface LoanRow {
  id: string; name: string; lender: string | null; balancePence: Pence; balanceAsOf: IsoDate; paymentPence: Pence;
  paymentDay: number | null; annualRateBp: number | null;
}
export interface LoanPaymentRow { id: string; loanId: string; paidOn: IsoDate; amountPence: Pence; transactionId: string | null }

const LOAN_COLS = `id, name, lender, balance_pence as "balancePence", balance_as_of as "balanceAsOf", payment_pence as "paymentPence",
  payment_day as "paymentDay", annual_rate_bp as "annualRateBp"`;

export async function listLoans(db: Db): Promise<LoanRow[]> {
  return db.query<LoanRow>(`select ${LOAN_COLS} from loans where not archived order by created_at, name`);
}

export async function listPayments(db: Db, loanId?: string): Promise<LoanPaymentRow[]> {
  return db.query<LoanPaymentRow>(
    `select id, loan_id as "loanId", paid_on as "paidOn", amount_pence as "amountPence", transaction_id as "transactionId"
       from loan_payments where ($1::uuid is null or loan_id = $1) order by paid_on desc, created_at desc`,
    [loanId ?? null],
  );
}

export interface LoanInput {
  name: string; lender: string | null; balancePence: Pence; balanceAsOf: IsoDate; paymentPence: Pence;
  paymentDay: number | null; annualRateBp: number | null;
}

export async function createLoan(db: Db, l: LoanInput): Promise<string> {
  const r = await db.one<{ id: string }>(
    `insert into loans (name, lender, opening_balance_pence, balance_pence, balance_as_of, payment_pence, payment_day, annual_rate_bp)
     values ($1, $2, $3, $3, $4, $5, $6, $7) returning id`,
    [l.name, l.lender, l.balancePence, l.balanceAsOf, l.paymentPence, l.paymentDay, l.annualRateBp],
  );
  return r.id;
}

export async function updateLoan(db: Db, id: string, l: LoanInput): Promise<void> {
  await db.query(
    `update loans set name = $2, lender = $3, balance_pence = $4, balance_as_of = $5, payment_pence = $6, payment_day = $7, annual_rate_bp = $8 where id = $1`,
    [id, l.name, l.lender, l.balancePence, l.balanceAsOf, l.paymentPence, l.paymentDay, l.annualRateBp],
  );
}

export async function archiveLoan(db: Db, id: string): Promise<void> {
  await db.query(`update loans set archived = true where id = $1`, [id]);
}

/** Record a payment (manual, or linked to a ledger transaction). Does not change the stored balance. */
export async function recordPayment(db: Db, p: { loanId: string; paidOn: IsoDate; amountPence: Pence; transactionId?: string | null }): Promise<string> {
  const r = await db.one<{ id: string }>(
    `insert into loan_payments (loan_id, paid_on, amount_pence, transaction_id) values ($1, $2, $3, $4) returning id`,
    [p.loanId, p.paidOn, p.amountPence, p.transactionId ?? null],
  );
  return r.id;
}
