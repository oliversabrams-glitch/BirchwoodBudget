'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { parseIso } from '@/lib/cycles';
import { getDb } from '@/lib/db';
import { MoneyParseError, parsePence } from '@/lib/money';
import { parseRateBp } from './rate';
import { archiveLoan, createLoan, recordPayment, updateLoan, listLoans, type LoanInput } from './repo';

class FormError extends Error {}

function rate(fd: FormData): number | null {
  try { return parseRateBp(str(fd, 'rate')); } catch (e) { throw new FormError((e as Error).message); }
}

function str(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === 'string' ? v.trim() : '';
}
function required(fd: FormData, key: string, label: string): string {
  const t = str(fd, key);
  if (!t) throw new FormError(`${label} is required`);
  if (t.length > 80) throw new FormError(`${label} is too long`);
  return t;
}
function money(fd: FormData, key: string, label: string, allowZero = false): number {
  try {
    const p = parsePence(str(fd, key));
    if (p < 0 || (p === 0 && !allowZero)) throw new FormError(`${label} must be more than £0`);
    return p;
  } catch (e) {
    if (e instanceof MoneyParseError) throw new FormError(`${label}: enter an amount like 150 or 150.00`);
    throw e;
  }
}
function date(fd: FormData, key: string, label: string): string {
  try { const s = str(fd, key); parseIso(s); return s; } catch { throw new FormError(`${label}: choose a valid date`); }
}
function paymentDay(fd: FormData): number | null {
  const t = str(fd, 'paymentDay');
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isInteger(n) || n < 1 || n > 31) throw new FormError('Payment day: enter a day of the month from 1 to 31');
  return n;
}

async function run(fn: () => Promise<void>): Promise<void> {
  let failure: string | null = null;
  try { await fn(); } catch (e) {
    if (e instanceof FormError) failure = e.message; else throw e;
  }
  revalidatePath('/loans');
  revalidatePath('/');
  if (failure) redirect(`/loans?error=${encodeURIComponent(failure)}`);
}

export async function addLoanAction(fd: FormData): Promise<void> {
  await run(async () => {
    const input: LoanInput = {
      name: required(fd, 'name', 'Name'), lender: str(fd, 'lender') || null, balancePence: money(fd, 'balance', 'Balance', true),
      balanceAsOf: date(fd, 'asOf', 'Balance date'), paymentPence: money(fd, 'payment', 'Monthly payment'),
      paymentDay: paymentDay(fd), annualRateBp: rate(fd),
    };
    await createLoan(await getDb(), input);
  });
}

export async function updateBalanceAction(fd: FormData): Promise<void> {
  await run(async () => {
    const db = await getDb();
    const id = required(fd, 'id', 'Loan');
    const loan = (await listLoans(db)).find((l) => l.id === id);
    if (!loan) throw new FormError('Loan not found');
    await updateLoan(db, id, { ...loan, balancePence: money(fd, 'balance', 'Balance', true), balanceAsOf: date(fd, 'asOf', 'Balance date') });
  });
}

export async function updateRateAction(fd: FormData): Promise<void> {
  await run(async () => {
    const db = await getDb();
    const id = required(fd, 'id', 'Loan');
    const loan = (await listLoans(db)).find((l) => l.id === id);
    if (!loan) throw new FormError('Loan not found');
    await updateLoan(db, id, { ...loan, annualRateBp: rate(fd) });
  });
}

export async function recordPaymentAction(fd: FormData): Promise<void> {
  await run(async () => {
    const tx = str(fd, 'transactionId');
    await recordPayment(await getDb(), {
      loanId: required(fd, 'id', 'Loan'), paidOn: date(fd, 'paidOn', 'Payment date'), amountPence: money(fd, 'amount', 'Amount'),
      transactionId: tx || null,
    });
  });
}

export async function archiveLoanAction(fd: FormData): Promise<void> {
  await run(async () => { await archiveLoan(await getDb(), required(fd, 'id', 'Loan')); });
}
