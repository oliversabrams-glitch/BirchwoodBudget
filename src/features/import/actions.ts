'use server';
import { revalidatePath } from 'next/cache';
import { registerCloseRecapHook } from '@/features/agent/recap-hook';
import { createAccount } from '@/lib/data/accounts';
import { getDb } from '@/lib/db';
import { CSV_DATE_FORMATS, type AmexCsvMapping, type CsvDateFormat, type CsvDelimiter } from '@/lib/import/amex-csv';
import { MoneyParseError, parsePence } from '@/lib/money';
import {
  approveStatement, confirmCsvImport, dismissReviewItem, ImportError, rejectStatement, resolveReviewItem,
} from './pipeline';

export interface ActionResult { ok: boolean; message: string | null; id?: string }

function fromError(e: unknown): ActionResult {
  if (e instanceof ImportError) return { ok: false, message: e.message };
  throw e;
}

export async function createAccountAction(input: { name: string; institution: 'investec' | 'amex'; maskLast4: string }): Promise<ActionResult> {
  try {
    const db = await getDb();
    const mask = input.maskLast4.trim();
    if (!/^\d{4}$/.test(mask)) return { ok: false, message: 'Enter exactly the last 4 digits (never the full number).' };
    if (!input.name.trim()) return { ok: false, message: 'Give the account a name.' };
    const a = await createAccount(db, {
      name: input.name, institution: input.institution, kind: input.institution === 'investec' ? 'current' : 'credit_card', maskLast4: mask,
    });
    revalidatePath('/import');
    return { ok: true, message: null, id: a.id };
  } catch (e) {
    return fromError(e);
  }
}

/** "123.45" typed as the amount OWED on the card (as printed on the Amex statement); stored in ledger convention (owed = negative). */
function owedToLedger(text: string): number | null {
  try {
    const p = parsePence(text.trim());
    return p === 0 ? 0 : -p;
  } catch (e) {
    if (e instanceof MoneyParseError) return null;
    throw e;
  }
}

export interface CsvForm {
  delimiter: string;
  headers: string[];
  date: string; description: string; amount: string; reference: string; cardMember: string; cardLast4: string;
  dateFormat: string;
  chargesAre: string;
  opening: string; closing: string;
  periodStart: string; periodEnd: string;
}

export async function confirmCsvAction(statementId: string, f: CsvForm): Promise<ActionResult> {
  try {
    const db = await getDb();
    const opening = owedToLedger(f.opening);
    const closing = owedToLedger(f.closing);
    if (opening === null || closing === null) return { ok: false, message: 'Enter both statement balances as amounts like 1234.56 (use a minus sign for a credit balance).' };
    if (f.chargesAre !== 'positive' && f.chargesAre !== 'negative') return { ok: false, message: 'Confirm whether charges are positive or negative in the file.' };
    if (!CSV_DATE_FORMATS.includes(f.dateFormat as CsvDateFormat)) return { ok: false, message: 'Choose the date format.' };
    const mapping: AmexCsvMapping = {
      version: 1, delimiter: f.delimiter as CsvDelimiter, headers: f.headers,
      columns: {
        date: f.date, description: f.description, amount: f.amount,
        reference: f.reference || null, cardMember: f.cardMember || null, cardLast4: f.cardLast4 || null,
      },
      dateFormat: f.dateFormat as CsvDateFormat, chargesAre: f.chargesAre,
    };
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    await confirmCsvImport(db, statementId, {
      mapping, openingBalancePence: opening, closingBalancePence: closing,
      periodStart: iso.test(f.periodStart) ? f.periodStart : null, periodEnd: iso.test(f.periodEnd) ? f.periodEnd : null,
    });
    revalidatePath('/import');
    return { ok: true, message: null };
  } catch (e) {
    return fromError(e);
  }
}

export async function approveAction(statementId: string, acknowledgeOverlap: boolean): Promise<ActionResult> {
  try {
    registerCloseRecapHook();
    await approveStatement(await getDb(), statementId, { acknowledgeOverlap });
    revalidatePath('/', 'layout');
    return { ok: true, message: null };
  } catch (e) {
    return fromError(e);
  }
}

export async function rejectAction(statementId: string): Promise<ActionResult> {
  try {
    await rejectStatement(await getDb(), statementId);
    revalidatePath('/import');
    return { ok: true, message: null };
  } catch (e) {
    return fromError(e);
  }
}

export async function resolveReviewAction(queueId: string, categoryId: string, subcategoryId: string | null): Promise<ActionResult> {
  try {
    await resolveReviewItem(await getDb(), queueId, categoryId, subcategoryId || null);
    revalidatePath('/import');
    return { ok: true, message: null };
  } catch (e) {
    return fromError(e);
  }
}

export async function dismissReviewAction(queueId: string): Promise<ActionResult> {
  try {
    await dismissReviewItem(await getDb(), queueId);
    revalidatePath('/import');
    return { ok: true, message: null };
  } catch (e) {
    return fromError(e);
  }
}
