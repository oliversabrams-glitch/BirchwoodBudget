/**
 * Old repayment tracker JSON (browser localStorage key `birchwood_repayments`) -> `loans` + `loan_payments`.
 *
 * Shape learned from the old board's code:
 *   { loans:    [{ id, direction: 'owe' | 'owed', name, total, monthly, startDate, notes }],
 *     payments: [{ id, loanId, date, amount, notes }] }
 * Validation is strict. Unknown fields are reported (counts), never guessed. Only direction 'owe' maps to a loan:
 * the new schema has no "owed to me" concept, so 'owed' entries are skipped and flagged.
 *
 * Mapping (nothing invented): opening balance = total; balance = total minus logged payments (the old board's own
 * arithmetic, exact in pence); `balanceAsOf` is supplied by the caller; payment = monthly (0 = no fixed repayment);
 * rate unknown (NULL). startDate and notes have no column and are not imported.
 */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import { emptyReport, reject, skip, type ImportReport } from './report';
import { moneyCell, normaliseName, parseOldDate } from './values';

const LOAN_FIELDS = new Set(['id', 'direction', 'name', 'total', 'monthly', 'startDate', 'notes']);
const PAYMENT_FIELDS = new Set(['id', 'loanId', 'date', 'amount', 'notes']);

export interface LoanWrite {
  oldId: string;
  name: string;
  openingPence: Pence;
  balancePence: Pence;
  paymentPence: Pence;
  payments: Array<{ paidOn: string; amountPence: Pence; index: number }>;
  index: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : typeof v === 'number' ? String(v) : null);

export async function planLoans(db: Db, jsonText: string, o: { balanceAsOf: string }): Promise<{ report: ImportReport; loans: LoanWrite[] }> {
  const fail = (m: string) => ({ report: reject(m), loans: [] as LoanWrite[] });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.balanceAsOf) || parseOldDate(o.balanceAsOf) === null) {
    return fail('--as-of must be the date the balances are correct to, as YYYY-MM-DD');
  }
  let data: unknown;
  try {
    data = JSON.parse(jsonText);
  } catch {
    return fail('the file is not valid JSON (paste the localStorage value exactly, without extra text)');
  }
  if (!isObj(data)) return fail('expected a JSON object with "loans" and "payments" lists');
  const topUnknown = Object.keys(data).filter((k) => k !== 'loans' && k !== 'payments');
  if (!Array.isArray(data.loans)) return fail('"loans" must be a list');
  if (data.payments !== undefined && !Array.isArray(data.payments)) return fail('"payments" must be a list');
  const rawLoans = data.loans as unknown[];
  const rawPayments = (data.payments ?? []) as unknown[];

  const report = emptyReport();
  if (topUnknown.length) report.notes.push(`${topUnknown.length} unknown top-level field(s) ignored`);
  let unknownFields = 0;

  const byOldId = new Map<string, LoanWrite>();
  const loans: LoanWrite[] = [];
  const seenOldIds = new Set<string>();
  rawLoans.forEach((raw, idx) => {
    const n = idx + 1;
    if (!isObj(raw)) { skip(report, 'loan_not_an_object', n); return; }
    unknownFields += Object.keys(raw).filter((k) => !LOAN_FIELDS.has(k)).length;
    const oldId = text(raw.id);
    const name = text(raw.name);
    if (oldId) seenOldIds.add(oldId);
    if (raw.direction === 'owed') { skip(report, 'owed_to_you_has_no_equivalent', n); return; }
    if (raw.direction !== 'owe') { skip(report, 'direction_missing_or_unknown', n); return; }
    if (!oldId || !name) { skip(report, 'missing_id_or_name', n); return; }
    if (byOldId.has(oldId)) { skip(report, 'duplicate_id', n); return; }
    const total = moneyCell(raw.total as string | number);
    if (total === 'blank' || total === null || total <= 0) { skip(report, 'total_missing_or_unreadable', n); return; }
    const monthly = raw.monthly === undefined || raw.monthly === null || raw.monthly === '' ? 0 : moneyCell(raw.monthly as string | number);
    if (monthly === 'blank' || monthly === null || monthly < 0) { skip(report, 'monthly_unreadable', n); return; }
    const w: LoanWrite = { oldId, name, openingPence: total, balancePence: total, paymentPence: monthly, payments: [], index: n };
    byOldId.set(oldId, w);
    loans.push(w);
  });

  rawPayments.forEach((raw, idx) => {
    const n = idx + 1;
    if (!isObj(raw)) { skip(report, 'payment_not_an_object', n); return; }
    unknownFields += Object.keys(raw).filter((k) => !PAYMENT_FIELDS.has(k)).length;
    const loanId = text(raw.loanId);
    if (loanId && seenOldIds.has(loanId) && !byOldId.has(loanId)) { skip(report, 'payment_for_a_skipped_loan', n); return; }
    const loan = loanId ? byOldId.get(loanId) : undefined;
    if (!loan) { skip(report, 'payment_for_unknown_loan', n); return; }
    const amount = moneyCell(raw.amount as string | number);
    const paidOn = typeof raw.date === 'string' ? parseOldDate(raw.date) : null;
    if (amount === 'blank' || amount === null || amount <= 0) { skip(report, 'payment_amount_unreadable', n); return; }
    if (!paidOn) { skip(report, 'payment_date_unreadable', n); return; }
    loan.payments.push({ paidOn, amountPence: amount, index: n });
  });

  const final: LoanWrite[] = [];
  for (const l of loans) {
    const paid = l.payments.reduce((s, p) => s + p.amountPence, 0);
    if (paid > l.openingPence) { skip(report, 'payments_exceed_total', l.index); continue; }
    l.balancePence = l.openingPence - paid;
    final.push(l);
  }
  if (unknownFields) report.notes.push(`${unknownFields} unknown field(s) on loans/payments were NOT imported`);

  const existing = new Set((await db.query<{ name: string }>('select name from loans')).map((r) => normaliseName(r.name)));
  const fresh = final.filter((l) => {
    if (!existing.has(normaliseName(l.name))) return true;
    skip(report, 'loan_already_present', l.index);
    return false;
  });
  report.writes.loans = fresh.length;
  report.writes.loan_payments = fresh.reduce((s, l) => s + l.payments.length, 0);
  report.notes.push(`balances will be recorded as at ${o.balanceAsOf}; rate unknown (not set)`);
  return { report, loans: fresh };
}

export async function applyLoans(db: Db, loans: LoanWrite[], balanceAsOf: string): Promise<void> {
  await db.tx(async (tx) => {
    for (const l of loans) {
      const row = await tx.one<{ id: string }>(
        `insert into loans (name, opening_balance_pence, balance_pence, balance_as_of, payment_pence)
         values ($1, $2, $3, $4, $5) returning id`,
        [l.name, l.openingPence, l.balancePence, balanceAsOf, l.paymentPence],
      );
      for (const p of l.payments) {
        await tx.query('insert into loan_payments (loan_id, paid_on, amount_pence) values ($1, $2, $3)', [row.id, p.paidOn, p.amountPence]);
      }
    }
  });
}
